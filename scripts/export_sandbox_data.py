"""Export the card catalog and recent tournament decklists for the local sandbox pages.

Writes sandbox/data/rb-data.js (a plain <script> file, so the pages work from file://
with no server). Standard library only.

    python scripts/export_sandbox_data.py --db /path/to/riftbound_meta.db
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.normalize import clean_display, norm_key  # noqa: E402  (stdlib-only module)

# Keep in step with backend/app/config.py (that module needs pandas, so it is not imported).
BANNED = ["Riven, Broken Blade", "Zhonya's Hourglass", "Stellacorn Herder", "Nocturne, Horrifying",
          "Rhasa the Sunderer", "Brynhir Thundersong", "Dazzling Aurora", "Baited Hook",
          "Emperor's Dais", "Star Spring"]
ALIASES = {"Yi, Honed": "Master Yi, Honed"}
POSTBAN_START = "2026-11-23"

ICONS = {"rb_might": "⚔", "rb_exhaust": "↻", "rb_rune_rainbow": "◆", "rb_rune_fury": "◆Fury", "rb_rune_calm": "◆Calm",
         "rb_rune_mind": "◆Mind", "rb_rune_body": "◆Body", "rb_rune_chaos": "◆Chaos", "rb_rune_order": "◆Order"}


def clean_effect(t: str | None) -> str:
    if not t:
        return ""
    t = re.sub(r"<br\s*/?>|</li>", "\n", t)
    t = re.sub(r"<li>", "• ", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = html.unescape(t)
    t = re.sub(r":rb_energy_(\d+):", r"(\1)", t)
    t = re.sub(r":(rb_[a-z_]+):", lambda m: ICONS.get(m.group(1), ""), t)
    return re.sub(r"\n{2,}", "\n", t).strip()


def num(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def printing_rank(r: dict) -> tuple:
    code = r["id"]
    return ("(" in r["name"], r.get("promo") == "1", bool(re.search(r"-[A-Z]+$|[a-zA-Z]$", code.split("-", 1)[-1])), code)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--out", default=str(ROOT / "sandbox" / "data" / "rb-data.js"))
    ap.add_argument("--max-decks", type=int, default=600)
    a = ap.parse_args()

    con = sqlite3.connect(f"file:{Path(a.db).resolve()}?mode=ro&immutable=1", uri=True)
    raw = con.execute("select raw_payload from raw_snapshots where endpoint_url like '%getcards%part=cards%' "
                      "order by scraped_at desc, snapshot_id desc limit 1").fetchone()
    if not raw:
        sys.exit("No dotgg card dump in raw_snapshots; cannot build the catalog.")
    p = json.loads(raw[0])
    rows = [dict(zip(p["names"], r)) for r in p["data"]]

    banned_keys = {norm_key(n) for n in BANNED}
    by_key: dict[str, dict] = {}
    for r in sorted(rows, key=printing_rank):
        types = r.get("type") or []
        if not types:
            continue
        key = norm_key(r["name"])
        if r.get("supertype") == "Token":
            key = "token:" + key
        if key in by_key:
            continue
        if r.get("banned") == "1":
            banned_keys.add(key)
        by_key[key] = {
            "id": r["id"],
            "key": key,
            "name": clean_display(r["name"]),
            "type": types[0],
            "types": types,
            "super": r.get("supertype") or "",
            "dom": [d for d in (r.get("color") or []) if d != "Colorless"],
            "cost": num(r.get("cost")),
            "power": num(r.get("power")) or 0,
            "might": num(r.get("might")),
            "tags": r.get("tags") or [],
            "text": clean_effect(r.get("errata") or r.get("effect")),
            "set": r.get("set_name") or "",
            "rarity": r.get("rarity") or "",
            "img": r.get("image") or "",
            "img2": r.get("image_back") or "",
        }
    for k, c in by_key.items():
        if k in banned_keys:
            c["banned"] = True
    cards = sorted(by_key.values(), key=lambda c: (c["name"], c["id"]))

    keys = {c["key"]: c["id"] for c in cards if not c["key"].startswith("token:")}
    alias = {norm_key(k): norm_key(v) for k, v in ALIASES.items()}
    unmatched: dict[str, int] = {}

    def resolve(name: str) -> str | None:
        k = norm_key(name)
        if k in keys:
            return keys[k]
        if alias.get(k) in keys:
            return keys[alias[k]]
        cands = [c for c in keys if c.endswith(" " + k)]
        if len(cands) == 1:
            return keys[cands[0]]
        unmatched[name] = unmatched.get(name, 0) + 1
        return None

    q = """select d.deck_id, d.legend_name, d.player_name, d.final_rank, d.wins, d.losses, d.made_top_cut,
                  t.event_name, t.event_date, t.player_count
           from decks d join tournaments t using(tournament_id)
           where (t.format_tag like '%Post-Ban%' or t.event_date >= ?)
             and (d.made_top_cut = 1 or d.final_rank <= 8)
           order by t.event_date desc, t.player_count desc, d.final_rank asc"""
    decks = []
    for (did, legend, player, rank, w, l, top, ev, date, pc) in con.execute(q, (POSTBAN_START,)):
        lines = con.execute("select card_name, zone, quantity from deck_cards where deck_id = ?", (did,)).fetchall()
        if not lines:
            continue
        dk = {"id": f"meta-{did}", "legend": resolve(legend), "champion": None, "main": {}, "side": {}, "runes": {},
              "bf": [], "event": ev, "date": date, "players": pc, "player": player or "", "rank": rank, "rec": [w, l]}
        for name, zone, qty in lines:
            cid = resolve(name)
            if not cid:
                continue
            if zone == "chosen_champion":
                dk["champion"] = cid
            elif zone == "battlefield":
                dk["bf"].append(cid)
            else:
                tgt = {"main": "main", "sideboard": "side", "rune": "runes"}[zone]
                dk[tgt][cid] = dk[tgt].get(cid, 0) + qty
        if dk["legend"] and sum(dk["main"].values()) >= 20:
            decks.append(dk)
        if len(decks) >= a.max_decks:
            break

    data = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "source": "dotgg card dump in riftbound_meta.db; decklists = post-ban Top-8 finishes",
        "cards": cards,
        "metaDecks": decks,
    }
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("// Generated by scripts/export_sandbox_data.py. Do not edit by hand.\nwindow.RB_DATA = "
                   + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(f"{len(cards)} cards, {len(decks)} meta decks -> {out} ({out.stat().st_size / 1024:.0f} KB)")
    if unmatched:
        print("Unmatched decklist names:", sorted(unmatched.items(), key=lambda x: -x[1])[:15])


if __name__ == "__main__":
    main()
