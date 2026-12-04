"""Loads the scraper output (SQLite or Parquet) once into typed, in-memory frames.

The source files are opened read-only and never written to.
"""
from __future__ import annotations

import json
import logging
import sqlite3
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from . import config, roles
from .normalize import clean_display, norm_key

log = logging.getLogger("riftbound.data")

TABLES = ["tournaments", "decks", "deck_cards", "cards", "matchup_aggregates", "matches"]


def _connect_ro(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(f"file:{path}?mode=ro&immutable=1", uri=True, check_same_thread=False)


def _read_sqlite(path: Path) -> tuple[dict[str, pd.DataFrame], pd.DataFrame | None]:
    con = _connect_ro(path)
    try:
        present = {r[0] for r in con.execute("select name from sqlite_master where type='table'")}
        out = {t: pd.read_sql(f'select * from "{t}"', con) if t in present else pd.DataFrame() for t in TABLES}
        catalog_raw = _catalog_from_snapshots(con) if "raw_snapshots" in present else None
    finally:
        con.close()
    return out, catalog_raw


def _read_parquet(folder: Path, db_path: Path | None) -> tuple[dict[str, pd.DataFrame], pd.DataFrame | None]:
    out = {}
    for t in TABLES:
        f = folder / f"{t}.parquet"
        out[t] = pd.read_parquet(f) if f.exists() else pd.DataFrame()
    catalog_raw = None
    if db_path and db_path.exists():  # the rich card catalog only lives in the DB's raw snapshots
        con = _connect_ro(db_path)
        try:
            catalog_raw = _catalog_from_snapshots(con)
        finally:
            con.close()
    return out, catalog_raw


def _catalog_from_snapshots(con: sqlite3.Connection) -> pd.DataFrame | None:
    """The `cards` table types every card as 'Unit'; the raw dotgg card dump has real
    types, domains and costs, so prefer it when it is present."""
    row = con.execute(
        "select raw_payload from raw_snapshots where endpoint_url like '%getcards%part=cards%' "
        "order by scraped_at desc, snapshot_id desc limit 1"
    ).fetchone()
    if not row:
        return None
    try:
        p = json.loads(row[0])
        df = pd.DataFrame(p["data"], columns=p["names"])
    except Exception:  # noqa: BLE001
        log.warning("Could not parse card catalog snapshot; falling back to cards table")
        return None
    first = lambda v: (v[0] if isinstance(v, (list, np.ndarray)) and len(v) else (v or None))  # noqa: E731
    return pd.DataFrame(
        {
            "card_code": df["id"],
            "raw_name": df["name"],
            "card_type": df["type"].map(first),
            "supertype": df.get("supertype"),
            "domains": df["color"].map(lambda v: list(v) if isinstance(v, (list, np.ndarray)) else []),
            "energy_cost": pd.to_numeric(df["cost"], errors="coerce"),
            "set_name": df.get("set_name"),
            "might": pd.to_numeric(df["might"], errors="coerce") if "might" in df else np.nan,
            "effect": df["effect"] if "effect" in df else None,
        }
    )


def _catalog_from_cards_table(cards: pd.DataFrame) -> pd.DataFrame:
    return pd.DataFrame(
        {
            "card_code": cards["card_code"],
            "raw_name": cards["card_name"],
            "card_type": cards["card_type"],
            "supertype": None,
            "domains": cards["domains"].fillna("").map(lambda s: [d for d in str(s).split("/") if d]),
            "energy_cost": pd.to_numeric(cards["energy_cost"], errors="coerce"),
            "set_name": None,
            "might": np.nan,
            "effect": None,
        }
    )


@dataclass
class DataStore:
    tournaments: pd.DataFrame
    decks: pd.DataFrame
    deck_cards: pd.DataFrame
    catalog: pd.DataFrame  # one row per canonical card key
    name_map: pd.DataFrame  # raw deck_cards name -> canonical, with match method
    matchup_aggregates: pd.DataFrame
    matches: pd.DataFrame
    banned_keys: set[str]
    catalog_source: str
    source_desc: str

    # ------------------------------------------------------------------ helpers
    def legend_domains(self, legend: str) -> list[str]:
        r = self.catalog_by_key.get(norm_key(legend))
        return list(r["domains"]) if r is not None else []

    @property
    def catalog_by_key(self) -> dict[str, pd.Series]:
        if not hasattr(self, "_cbk"):
            self._cbk = {k: r for k, r in self.catalog.set_index("key").iterrows()}
        return self._cbk


def _era_for(row_tag, d) -> str:
    if isinstance(row_tag, str) and row_tag.startswith("Set 5"):
        return row_tag
    if pd.isna(d):
        return "Unknown date"
    d = d.date()
    if d >= config.BAN_DATE:
        return config.ERA_POST
    if d >= config.SET5_START:
        return config.ERA_PRE
    return "Pre-Set 5"


def _build_catalog(raw: pd.DataFrame) -> pd.DataFrame:
    raw = raw.copy()
    raw["key"] = raw["raw_name"].map(norm_key)
    raw["name"] = raw["raw_name"].map(clean_display)
    raw["is_variant"] = raw["raw_name"].str.contains(r"\(", regex=True)
    # One row per card: prefer the base printing over promos / alt-arts.
    raw = raw.sort_values(["key", "is_variant", "card_code"]).drop_duplicates("key")
    raw["domain_label"] = raw["domains"].map(lambda ds: "/".join(ds) if ds else "Colorless")
    text = raw["effect"].map(roles.clean_text)
    raw["roles"] = [roles.card_roles(t, ct) for t, ct in zip(text, raw["card_type"])]
    raw["flags"] = text.map(roles.card_flags)
    raw["bf_rules"] = [roles.bf_rules(t) if ct == "Battlefield" else [] for t, ct in zip(text, raw["card_type"])]
    raw["champion"] = raw["supertype"].fillna("").astype(str).str.contains("Champion")
    return raw[["key", "name", "card_code", "card_type", "supertype", "domains", "domain_label", "energy_cost", "set_name",
                "might", "champion", "roles", "flags", "bf_rules"]]


def _build_name_map(names: pd.Series, catalog: pd.DataFrame) -> pd.DataFrame:
    keys = set(catalog["key"])
    disp = dict(zip(catalog["key"], catalog["name"]))
    alias = {norm_key(k): norm_key(v) for k, v in config.CARD_ALIASES.items()}
    rows = []
    for raw in pd.Series(names).dropna().unique():
        k = norm_key(raw)
        method, target = "unmatched", None
        if k in keys:
            method, target = ("exact" if clean_display(raw) == disp[k] else "normalized"), k
        elif k in alias and alias[k] in keys:
            method, target = "alias", alias[k]
        else:  # unique suffix match, e.g. "Yi, Honed" -> "Master Yi, Honed"
            cands = [c for c in keys if c.endswith(" " + k)]
            if len(cands) == 1:
                method, target = "suffix", cands[0]
        rows.append(
            {
                "raw_name": raw,
                "key": target or k,
                "canonical": disp.get(target, clean_display(raw)) if target else clean_display(raw),
                "method": method,
                "matched": target is not None,
            }
        )
    return pd.DataFrame(rows)


def load(settings: config.Settings | None = None) -> DataStore:
    settings = settings or config.load_settings()
    if settings.source == "parquet":
        tables, catalog_raw = _read_parquet(settings.parquet_dir, settings.db_path)
        source_desc = f"parquet: {settings.parquet_dir}"
    else:
        if not settings.db_path or not settings.db_path.exists():
            raise FileNotFoundError(
                f"SQLite database not found at {settings.db_path}. Set RIFTBOUND_DB=/path/to/riftbound_meta.db"
            )
        tables, catalog_raw = _read_sqlite(settings.db_path)
        source_desc = f"sqlite: {settings.db_path}"

    catalog_source = "raw_snapshots (dotgg card dump)" if catalog_raw is not None else "cards table"
    if catalog_raw is None:
        catalog_raw = _catalog_from_cards_table(tables["cards"])
    catalog = _build_catalog(catalog_raw)

    # --- tournaments
    t = tables["tournaments"].copy()
    t["date"] = pd.to_datetime(t["event_date"], errors="coerce")
    t["era"] = [_era_for(tag, d) for tag, d in zip(t["format_tag"], t["date"])]

    # --- decks
    d = tables["decks"].copy()
    d = d.merge(t[["tournament_id", "event_name", "date", "era", "format_tag", "region", "player_count"]], on="tournament_id", how="left")
    for c in ("wins", "losses", "draws", "made_top_cut"):
        d[c] = pd.to_numeric(d[c], errors="coerce").fillna(0).astype(int)
    # Some events (the China City Challenges) publish wins but never losses or draws.
    # Their records would push every win rate up, so win-rate maths uses wr_* columns,
    # which are zero for decks from wins-only events. The raw record stays for display.
    ev = d.groupby("tournament_id")[["wins", "losses", "draws"]].transform("sum")
    d["record_ok"] = ~((ev["wins"] > 0) & (ev["losses"] + ev["draws"] == 0))
    for c in ("wins", "losses", "draws"):
        d[f"wr_{c}"] = d[c].where(d["record_ok"], 0)
    d["final_rank"] = pd.to_numeric(d["final_rank"], errors="coerce")
    d["top8_cut"] = d["made_top_cut"] == 1
    d["top8_rank"] = d["top8_cut"] | (d["final_rank"] <= 8)
    d["legend_key"] = d["legend_name"].map(norm_key)

    # --- deck cards with canonical names
    dc = tables["deck_cards"].copy()
    name_map = _build_name_map(dc["card_name"], catalog)
    dc = dc.rename(columns={"card_name": "card_raw"}).merge(
        name_map[["raw_name", "key", "canonical"]].rename(columns={"raw_name": "card_raw"}), on="card_raw", how="left"
    )
    dc["quantity"] = dc["quantity"].astype(int)

    banned_keys = {norm_key(n) for n in config.BANNED_CARDS + config.BANNED_BATTLEFIELDS}
    has_list = set(dc["deck_id"].unique())
    banned_in_deck = dc[dc["key"].isin(banned_keys)].groupby("deck_id")["canonical"].agg(lambda s: sorted(set(s)))
    d["has_list"] = d["deck_id"].isin(has_list)
    d["banned_cards"] = d["deck_id"].map(banned_in_deck).map(lambda v: v if isinstance(v, list) else [])
    d["legality"] = np.where(~d["has_list"], "unknown", np.where(d["banned_cards"].map(len) > 0, "banned", "legal"))
    dom_by_key = dict(zip(catalog["key"], catalog["domains"]))
    d["legend_domains"] = d["legend_key"].map(lambda k: list(dom_by_key.get(k, [])))

    # --- matchup aggregates: keep only the latest scrape per (site, format) so cumulative
    #     snapshots are never double counted.
    ma = tables["matchup_aggregates"].copy()
    if len(ma):
        latest = ma.groupby(["source_site", "format_tag"])["scraped_date"].transform("max")
        ma = ma[ma["scraped_date"] == latest]

    store = DataStore(
        tournaments=t,
        decks=d,
        deck_cards=dc,
        catalog=catalog,
        name_map=name_map,
        matchup_aggregates=ma,
        matches=tables["matches"],
        banned_keys=banned_keys,
        catalog_source=catalog_source,
        source_desc=source_desc,
    )
    log.info("Loaded %s decks, %s deck-card rows, %s catalog cards from %s", len(d), len(dc), len(catalog), source_desc)
    return store


@lru_cache(maxsize=1)
def get_store() -> DataStore:
    return load()
