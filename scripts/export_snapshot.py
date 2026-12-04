"""Export a compact, columnar JSON snapshot for the static (GitHub Pages) build.

    python scripts/export_snapshot.py --db /path/to/riftbound_meta.db --out frontend/public/data/snapshot.json

The static site runs the same analytics in the browser (frontend/src/engine) over this
file. Card-name normalization, the catalog, eras and legality are resolved here with
the exact same Python code the API uses, so both modes agree.
"""
from __future__ import annotations

import argparse
import gzip
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app import analytics, config, roles  # noqa: E402
from app.data import load  # noqa: E402
from app.filters import Filters  # noqa: E402
from app.normalize import norm_key  # noqa: E402


def _num(v):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if not np.isfinite(f):
        return None
    return int(f) if f.is_integer() else round(f, 6)


def _str(v):
    return None if v is None or (isinstance(v, float) and np.isnan(v)) or v is pd.NaT else str(v)


def build(db: Path) -> dict:
    settings = config.Settings(db_path=db, parquet_dir=db.parent, source="sqlite")
    s = load(settings)

    # --- meta: reuse the API's own function so both modes show the same header/filter data
    from app import main as api  # imported lazily: main builds the FastAPI app

    api.get_store = lambda: s  # type: ignore[assignment]  # point the route at this store
    meta = api.meta()
    meta["source"] = f"static snapshot of {db.name}"

    cat = s.catalog.reset_index(drop=True)
    cat_idx = {k: i for i, k in enumerate(cat["key"])}
    catalog = {
        "key": cat["key"].tolist(),
        "name": cat["name"].tolist(),
        "card_type": [_str(v) for v in cat["card_type"]],
        "domain_label": cat["domain_label"].tolist(),
        "domains": [list(d) for d in cat["domains"]],
        "energy_cost": [_num(v) for v in cat["energy_cost"]],
        "might": [_num(v) for v in cat["might"]],
        "champion": [int(bool(v)) for v in cat["champion"]],
        "roles": [list(v) for v in cat["roles"]],
        "flags": [list(v) for v in cat["flags"]],
        "bf_rules": [[list(x) for x in v] for v in cat["bf_rules"]],
    }

    nm = s.name_map.reset_index(drop=True)
    name_idx = {r: i for i, r in enumerate(nm["raw_name"])}
    names = {
        "raw": nm["raw_name"].tolist(),
        "canonical": nm["canonical"].tolist(),
        "card": [cat_idx.get(k, -1) for k in nm["key"]],
        "key": nm["key"].tolist(),
        "raw_key": [norm_key(r) for r in nm["raw_name"]],
        "canonical_key": [norm_key(c) for c in nm["canonical"]],
        "method": nm["method"].tolist(),
    }

    t = s.tournaments
    d = s.decks.reset_index(drop=True)
    legends = sorted(d["legend_name"].unique())
    leg_idx = {l: i for i, l in enumerate(legends)}
    eras = sorted(d["era"].dropna().unique())
    era_idx = {e: i for i, e in enumerate(eras)}
    fmts = sorted(set(d["format_tag"].dropna()))
    fmt_idx = {e: i for i, e in enumerate(fmts)}
    tids = sorted(d["tournament_id"].unique())
    t_idx = {v: i for i, v in enumerate(tids)}
    tt = t.set_index("tournament_id").loc[tids]
    legal = ["legal", "banned", "unknown"]
    decks = {
        "deck_id": d["deck_id"].astype(int).tolist(),
        "t": [t_idx[v] for v in d["tournament_id"]],
        "legend": [leg_idx[v] for v in d["legend_name"]],
        "player": [_str(v) for v in d["player_name"]],
        "final_rank": [_num(v) for v in d["final_rank"]],
        "wins": d["wins"].astype(int).tolist(),
        "losses": d["losses"].astype(int).tolist(),
        "draws": d["draws"].astype(int).tolist(),
        "made_top_cut": d["made_top_cut"].astype(int).tolist(),
        "top8_rank": d["top8_rank"].astype(int).tolist(),
        "date": [v.strftime("%Y-%m-%d") if pd.notna(v) else None for v in d["date"]],
        "era": [era_idx.get(v, -1) for v in d["era"]],
        "format_tag": [fmt_idx.get(v, -1) if isinstance(v, str) else -1 for v in d["format_tag"]],
        "has_list": d["has_list"].astype(int).tolist(),
        "legality": [legal.index(v) for v in d["legality"]],
        "public_path": [_str(v) for v in d["public_path"]],
    }
    banned_cards = {int(i): list(b) for i, b in zip(d["deck_id"], d["banned_cards"]) if len(b)}

    dc = s.deck_cards
    row_of = {v: i for i, v in enumerate(d["deck_id"])}
    zones = ["main", "chosen_champion", "sideboard", "battlefield", "rune"]
    deck_cards = {
        "deck": [row_of[v] for v in dc["deck_id"]],
        "name": [name_idx[v] for v in dc["card_raw"]],
        "zone": [zones.index(v) for v in dc["zone"]],
        "qty": dc["quantity"].astype(int).tolist(),
    }

    ma = s.matchup_aggregates
    matchups = [
        {"source_site": r.source_site, "format_tag": r.format_tag, "scraped_date": r.scraped_date, "a": r.legend_a, "b": r.legend_b,
         "wins": int(r.wins), "losses": int(r.losses), "draws": int(r.draws or 0)}
        for r in ma.itertuples(index=False)
    ]
    m = s.matches
    matches = [] if m.empty else [
        {"p1": int(r.p1_deck_id), "p2": int(r.p2_deck_id), "winner": _num(r.winner_deck_id), "is_draw": int(r.is_draw or 0)}
        for r in m.itertuples(index=False)
    ]

    audit = analytics.audit(s, Filters())
    audit["source"] = meta["source"]

    return {
        "version": 1,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "config": {"era_pre": config.ERA_PRE, "era_post": config.ERA_POST},
        "meta": meta,
        "audit": audit,
        "legends": legends,
        "legend_domains": [s.legend_domains(l) for l in legends],
        "eras": eras,
        "formats": fmts,
        "tournaments": {
            "event_name": [_str(v) for v in tt["event_name"]],
            "region": [_str(v) for v in tt["region"]],
            "player_count": [_num(v) for v in tt["player_count"]],
            "tournament_id": [int(v) for v in tids],
        },
        "zones": zones,
        "legality": legal,
        "catalog": catalog,
        "names": names,
        "banned_keys": sorted(s.banned_keys),
        "decks": decks,
        "banned_cards": banned_cards,
        "deck_cards": deck_cards,
        "matchups": matchups,
        "matches": matches,
        "guide": {"role_meta": roles.ROLE_META, "feature_labels": roles.FEATURE_LABELS, "profile_features": roles.PROFILE_FEATURES},
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True, type=Path)
    ap.add_argument("--out", type=Path, default=ROOT / "frontend" / "public" / "data" / "snapshot.json")
    a = ap.parse_args()
    snap = build(a.db.expanduser().resolve())
    a.out.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(snap, separators=(",", ":"), ensure_ascii=False)
    a.out.write_text(raw, encoding="utf-8")
    print(f"wrote {a.out} ({len(raw) / 1e6:.2f} MB, {len(gzip.compress(raw.encode())) / 1e6:.2f} MB gzipped): "
          f"{len(snap['decks']['deck_id'])} decks, {len(snap['deck_cards']['deck'])} deck-card rows")


if __name__ == "__main__":
    main()
