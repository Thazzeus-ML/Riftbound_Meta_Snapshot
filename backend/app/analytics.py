"""All aggregate computations. Each function takes the store + global filters and
returns plain JSON-able python structures."""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import config, roles
from .data import DataStore
from .filters import Filters, filter_deck_cards, filter_decks
from .nash import bootstrap, build_matrix, solve_nash, strength_prior
from .normalize import norm_key
from .stats import clean, tier, wilson

COST_BUCKETS = ["0", "1", "2", "3", "4", "5", "6", "7+"]


def _records(df: pd.DataFrame) -> list[dict]:
    out = df.replace({np.inf: None, -np.inf: None}).astype(object).where(pd.notna(df), None).to_dict("records")
    return [{k: clean(v) if isinstance(v, (float, np.floating)) else (v.item() if hasattr(v, "item") else v) for k, v in r.items()} for r in out]


# ---------------------------------------------------------------------------- legends
def legend_stats(decks: pd.DataFrame, top8_col: str) -> pd.DataFrame:
    if decks.empty:
        return pd.DataFrame(columns=["legend", "decks", "share", "top8", "top8_rate", "conv_x", "wins", "losses", "draws", "match_wr"])
    field_rate = decks[top8_col].mean()
    g = decks.groupby("legend_name").agg(
        decks=("deck_id", "size"), top8=(top8_col, "sum"), wins=("wr_wins", "sum"), losses=("wr_losses", "sum"), draws=("wr_draws", "sum"),
        with_list=("has_list", "sum"), record_decks=("record_ok", "sum"),
    )
    g["share"] = g["decks"] / len(decks)
    g["top8_rate"] = g["top8"] / g["decks"]
    g["conv_x"] = g["top8_rate"] / field_rate if field_rate else np.nan
    games = g["wins"] + g["losses"] + g["draws"]
    p, lo, hi = wilson(g["wins"] + 0.5 * g["draws"], games)
    g["match_wr"], g["wr_lo"], g["wr_hi"] = p, lo, hi
    g["tier"] = g["conv_x"].map(tier)
    return g.reset_index().rename(columns={"legend_name": "legend"}).sort_values("decks", ascending=False)


def legends_overview(store: DataStore, f: Filters) -> dict:
    d = filter_decks(store, f)
    g = legend_stats(d, f.top8_col)
    g["domains"] = g["legend"].map(store.legend_domains)
    g["below_min"] = g["decks"] < f.min_decks
    return {
        "total_decks": int(len(d)),
        "decks_with_lists": int(d["has_list"].sum()),
        "tournaments": int(d["tournament_id"].nunique()),
        "field_top8_rate": clean(d[f.top8_col].mean()) if len(d) else None,
        "legends": _records(g),
    }


# ---------------------------------------------------------------------------- matchups
def _matchup_cells(store: DataStore, f: Filters) -> tuple[dict, list[str]]:
    """cells[(a, b)] = [wins, losses, draws] from a's perspective, merged from the
    scraped aggregates and (when populated) the per-match table."""
    eras = f.eras() or (f.formats or [config.ERA_PRE, config.ERA_POST])
    cells: dict[tuple[str, str], list[float]] = {}
    sources = []
    ma = store.matchup_aggregates
    if len(ma):
        ma = ma[ma["format_tag"].isin(eras)]
        if len(ma):
            sources.append(f"matchup_aggregates ({', '.join(sorted(ma['format_tag'].unique()))}, scraped {', '.join(sorted(ma['scraped_date'].unique()))})")
        for r in ma.itertuples(index=False):
            if r.legend_a == r.legend_b:
                continue
            key = (r.legend_a, r.legend_b)
            if key in cells:
                continue
            cells[key] = [r.wins, r.losses, r.draws or 0]
            cells.setdefault((r.legend_b, r.legend_a), [r.losses, r.wins, r.draws or 0])
    m = store.matches
    if len(m):  # per-match rows (empty in the current export, used automatically once filled)
        d = filter_decks(store, f).set_index("deck_id")["legend_name"]
        m = m[m["p1_deck_id"].isin(d.index) & m["p2_deck_id"].isin(d.index)]
        if len(m):
            sources.append(f"matches ({len(m)} rows)")
        for r in m.itertuples(index=False):
            a, b = d[r.p1_deck_id], d[r.p2_deck_id]
            if a == b:
                continue
            res = (0, 0, 1) if r.is_draw else ((1, 0, 0) if r.winner_deck_id == r.p1_deck_id else (0, 1, 0))
            for k, v in (((a, b), res), ((b, a), (res[1], res[0], res[2]))):
                c = cells.setdefault(k, [0, 0, 0])
                c[0] += v[0]; c[1] += v[1]; c[2] += v[2]
    return cells, sources


def matchups(store: DataStore, f: Filters, top_n: int = 20, min_legend_games: int = 30) -> dict:
    cells, sources = _matchup_cells(store, f)
    totals: dict[str, float] = {}
    for (a, _), (w, l, dr) in cells.items():
        totals[a] = totals.get(a, 0) + w + l + dr
    legends = [a for a, n in sorted(totals.items(), key=lambda kv: -kv[1]) if n >= min_legend_games][:top_n]
    rows = []
    for a in legends:
        for b in legends:
            if a == b:
                continue
            w, l, dr = cells.get((a, b), (0, 0, 0))
            n = w + l + dr
            p, lo, hi = wilson(w + 0.5 * dr, n)
            rows.append({"a": a, "b": b, "wins": int(w), "losses": int(l), "draws": int(dr), "n": int(n),
                         "wr": clean(p), "lo": clean(lo), "hi": clean(hi), "low_sample": bool(n < f.min_games)})
    summary = []
    for a in legends:
        w = sum(cells.get((a, b), (0, 0, 0))[0] for b in totals if b != a)
        l = sum(cells.get((a, b), (0, 0, 0))[1] for b in totals if b != a)
        dr = sum(cells.get((a, b), (0, 0, 0))[2] for b in totals if b != a)
        p, lo, hi = wilson(w + 0.5 * dr, w + l + dr)
        summary.append({"legend": a, "games": int(w + l + dr), "wr": clean(p), "lo": clean(lo), "hi": clean(hi)})
    return {"legends": legends, "cells": rows, "summary": summary, "sources": sources,
            "available_legends": [{"legend": a, "games": int(n)} for a, n in sorted(totals.items(), key=lambda kv: -kv[1])]}


def nash(store: DataStore, f: Filters, legends: list[str] | None, min_legend_games: int, top_n: int,
         iterations: int, seed: int, thin_cells: str = "strength") -> dict:
    cells, sources = _matchup_cells(store, f)
    mt = matchups(store, f, top_n=top_n, min_legend_games=min_legend_games)
    chosen = [l for l in (legends or mt["legends"]) if any(k[0] == l for k in cells)]
    if len(chosen) < 2:
        return {"legends": [], "value": None, "sources": sources, "error": "Need at least two legends with matchup data."}
    score = {k: (v[0] + 0.5 * v[2], v[0] + v[1] + v[2]) for k, v in cells.items()}
    prior = strength_prior(chosen, score) if thin_cells == "strength" else None
    P = build_matrix(chosen, score, f.min_games, prior)
    x, value = solve_nash(P)
    boots = (bootstrap(chosen, score, f.min_games, iterations=iterations, seed=seed, base=P if prior is not None else None)
             if iterations > 0 else np.zeros((0, len(chosen))))

    d = filter_decks(store, f)
    meta = d[d["legend_name"].isin(chosen)]["legend_name"].value_counts(normalize=True)
    out = []
    for i, leg in enumerate(chosen):
        b = boots[:, i] if len(boots) else np.array([x[i]])
        ms = float(meta.get(leg, 0.0))
        mean, p5, p95, incl = float(b.mean()), float(np.percentile(b, 5)), float(np.percentile(b, 95)), float((b > 0).mean())
        std = float(b.std())
        if ms > p95 and ms - mean > 0.02:
            status = "Overplayed"
        elif ms < p5 and mean - ms > 0.02:
            status = "Underplayed"
        elif incl >= 0.8 and mean > 0 and std / mean <= 0.6:
            status = "High stability"
        elif incl < 0.2:
            status = "Rarely in equilibrium"
        else:
            status = "Unstable"
        out.append({"legend": leg, "nash_share": clean(x[i]), "boot_mean": clean(mean), "boot_std": clean(std),
                    "p5": clean(p5), "p95": clean(p95), "inclusion": clean(incl), "meta_share": clean(ms),
                    "delta_vs_meta": clean(ms - mean), "status": status})
    out.sort(key=lambda r: -(r["boot_mean"] or 0))
    return {"legends": out, "value": clean(value), "iterations": iterations, "sources": sources,
            "candidates": mt["available_legends"], "matrix_legends": chosen, "thin_cells": thin_cells,
            "low_sample_cells": int(sum(1 for i, a in enumerate(chosen) for j, b in enumerate(chosen) if i != j and score.get((a, b), (0, 0))[1] < max(f.min_games, 1)))}


# ---------------------------------------------------------------------------- shift
def shift(store: DataStore, f: Filters) -> dict:
    res = {}
    for era in ("pre", "post"):
        ff = f.model_copy(update={"era": era})
        d = filter_decks(store, ff)
        res[era] = (legend_stats(d, f.top8_col).set_index("legend"), len(d), d[f.top8_col].mean() if len(d) else np.nan)
    pre, post = res["pre"][0], res["post"][0]
    legends = sorted(set(pre.index) | set(post.index))
    rows = []
    for leg in legends:
        a = pre.loc[leg] if leg in pre.index else None
        b = post.loc[leg] if leg in post.index else None
        pre_n = int(a["decks"]) if a is not None else 0
        post_n = int(b["decks"]) if b is not None else 0
        if max(pre_n, post_n) < f.min_decks:
            continue
        def g(s, c):
            return float(s[c]) if s is not None else np.nan
        reliable = pre_n >= f.min_decks and post_n >= f.min_decks
        rows.append({
            "legend": leg, "domains": store.legend_domains(leg),
            "pre_decks": pre_n, "post_decks": post_n,
            "pre_share": clean(g(a, "share") if a is not None else 0.0), "post_share": clean(g(b, "share") if b is not None else 0.0),
            "share_delta_pp": clean(((g(b, "share") if b is not None else 0) - (g(a, "share") if a is not None else 0)) * 100),
            "pre_conv_x": clean(g(a, "conv_x")), "post_conv_x": clean(g(b, "conv_x")),
            "conv_x_delta": clean(g(b, "conv_x") - g(a, "conv_x")) if reliable else None,
            "pre_top8": int(g(a, "top8")) if a is not None else 0, "post_top8": int(g(b, "top8")) if b is not None else 0,
            "pre_wr": clean(g(a, "match_wr")), "post_wr": clean(g(b, "match_wr")),
            "reliable": reliable,
        })
    rows.sort(key=lambda r: -(r["share_delta_pp"] or 0))
    return {"pre": {"decks": res["pre"][1], "field_top8_rate": clean(res["pre"][2])},
            "post": {"decks": res["post"][1], "field_top8_rate": clean(res["post"][2])},
            "legends": rows}


# ---------------------------------------------------------------------------- cards
def _card_meta(store: DataStore) -> pd.DataFrame:
    c = store.catalog[["key", "card_type", "domain_label", "domains", "energy_cost"]]
    return c


def _with_meta(store: DataStore, dc: pd.DataFrame) -> pd.DataFrame:
    return dc.merge(_card_meta(store), on="key", how="left")


def _domain_mask(df: pd.DataFrame, domain: str | None) -> pd.Series:
    if not domain:
        return pd.Series(True, index=df.index)
    # astype(bool): on an empty frame .map returns object dtype, which pandas would treat as column labels
    if domain == "Colorless":
        return df["domains"].map(lambda ds: not isinstance(ds, list) or len(ds) == 0 or ds == ["Colorless"]).astype(bool)
    return df["domains"].map(lambda ds: isinstance(ds, list) and domain in ds).astype(bool)


def card_conversion(store: DataStore, f: Filters, decks: pd.DataFrame, dc: pd.DataFrame, baseline_rate: float,
                    group_zone: bool = True) -> pd.DataFrame:
    """Per-card inclusion / conversion relative to a baseline Top-8 rate."""
    if dc.empty:
        return pd.DataFrame()
    keys = ["card", "zone"] if group_zone else ["card"]
    dd = decks.set_index("deck_id")[[f.top8_col, "wr_wins", "wr_losses", "wr_draws", "legend_name"]].rename(
        columns={"wr_wins": "wins", "wr_losses": "losses", "wr_draws": "draws"})
    per = dc.groupby(keys + ["deck_id"], as_index=False).agg(qty=("quantity", "sum"), key=("key", "first"), is_banned=("is_banned", "max"))
    per = per.join(dd, on="deck_id")
    g = per.groupby(keys).agg(
        decks_playing=("deck_id", "nunique"), top8_decks=(f.top8_col, "sum"), avg_qty=("qty", "mean"),
        wins=("wins", "sum"), losses=("losses", "sum"), draws=("draws", "sum"),
        legends=("legend_name", "nunique"), key=("key", "first"), is_banned=("is_banned", "max"),
    ).reset_index()
    n = len(decks)
    g["inclusion_pct"] = g["decks_playing"] / n * 100
    g["top8_rate"] = g["top8_decks"] / g["decks_playing"]
    g["conv_x"] = g["top8_rate"] / baseline_rate if baseline_rate else np.nan
    games = g["wins"] + g["losses"] + g["draws"]
    g["match_wr_pct"] = (g["wins"] + 0.5 * g["draws"]) / games.replace(0, np.nan) * 100
    g["tier"] = g["conv_x"].map(tier)
    g = g.merge(_card_meta(store), on="key", how="left")
    return g


def legend_explorer(store: DataStore, f: Filters, legend: str | None, domain: str | None, curve_zones: list[str]) -> dict:
    decks = filter_decks(store, f)
    decks = decks[decks["has_list"]]
    field_rate = decks[f.top8_col].mean() if len(decks) else np.nan
    scope = decks[decks["legend_name"] == legend] if legend else decks
    base_rate = scope[f.top8_col].mean() if len(scope) else np.nan
    dc = _with_meta(store, filter_deck_cards(store, scope, f))
    if f.banned == "exclude":
        dc = dc[~dc["is_banned"]]
    t8 = scope.set_index("deck_id")[f.top8_col]
    dc["is_top8"] = dc["deck_id"].map(t8).astype(bool)
    n_top, n_rest = int(t8.sum()), int((~t8.astype(bool)).sum())

    def avg_by(col: str, sub: pd.DataFrame, order: list[str] | None = None):
        out = []
        tot = sub.groupby(["is_top8", col])["quantity"].sum()
        cats = order or sorted(sub[col].dropna().unique().tolist())
        for c in cats:
            out.append({"bucket": c,
                        "top8": clean(tot.get((True, c), 0) / n_top) if n_top else None,
                        "non_top8": clean(tot.get((False, c), 0) / n_rest) if n_rest else None})
        return out

    curve = dc[dc["zone"].isin(curve_zones) & dc["energy_cost"].notna() & dc["card_type"].isin(["Unit", "Spell", "Gear"])].copy()
    curve = curve[_domain_mask(curve, domain)]
    curve["bucket"] = curve["energy_cost"].clip(upper=7).astype(int).astype(str).replace({"7": "7+"})
    zones = avg_by("zone", dc, ["main", "sideboard", "battlefield", "rune", "chosen_champion"])
    types_src = dc[dc["zone"].isin(curve_zones)]
    types_src = types_src[_domain_mask(types_src, domain)]
    types = avg_by("card_type", types_src.assign(card_type=types_src["card_type"].fillna("Unknown")),
                   ["Unit", "Spell", "Gear", "Battlefield", "Unknown"])
    types = [t for t in types if (t["top8"] or 0) + (t["non_top8"] or 0) > 0 or t["bucket"] in ("Unit", "Spell", "Gear")]

    conv = card_conversion(store, f, scope, dc, base_rate)
    if len(conv):
        conv = conv[_domain_mask(conv, domain) & (conv["decks_playing"] >= f.min_decks)]
        conv = conv[~conv["zone"].isin(["rune"])]
        conv = conv.sort_values(["decks_playing"], ascending=False)
    cols = ["card", "zone", "card_type", "domain_label", "energy_cost", "decks_playing", "inclusion_pct", "top8_decks",
            "top8_rate", "conv_x", "tier", "match_wr_pct", "avg_qty", "legends", "is_banned"]
    return {
        "legend": legend, "domain": domain,
        "baseline": {"label": f"{legend} Top-8 rate" if legend else "Field Top-8 rate", "decks": int(len(scope)),
                     "top8": n_top, "rate": clean(base_rate), "field_rate": clean(field_rate),
                     "legend_conv_x": clean(base_rate / field_rate) if legend and field_rate else None},
        "energy_curve": avg_by("bucket", curve, COST_BUCKETS),
        "zones": zones, "types": types,
        "cards": _records(conv[cols]) if len(conv) else [],
    }


def domain_leaders(store: DataStore, f: Filters, per_domain: int = 5) -> list[dict]:
    """Reproduces top_domain_cards_set5_postban.csv for the active filters."""
    decks = filter_decks(store, f)
    decks = decks[decks["has_list"]]
    if decks.empty:
        return []
    dc = filter_deck_cards(store, decks, f)
    conv = card_conversion(store, f, decks, dc, decks[f.top8_col].mean())
    conv = conv[~conv["zone"].isin(["rune", "chosen_champion"]) & (conv["decks_playing"] >= f.min_decks)]
    conv = conv.sort_values(["domain_label", "inclusion_pct"], ascending=[True, False])
    conv["rank_in_domain"] = conv.groupby("domain_label").cumcount() + 1
    conv = conv[conv["rank_in_domain"] <= per_domain]
    return _records(conv[["domain_label", "rank_in_domain", "card", "zone", "inclusion_pct", "decks_playing", "conv_x", "tier", "match_wr_pct", "avg_qty", "card_type"]])


def audit(store: DataStore, f: Filters) -> dict:
    nm = store.name_map
    dc = store.deck_cards.merge(nm[["raw_name", "method", "matched"]], left_on="card_raw", right_on="raw_name", how="left")
    by_method = nm["method"].value_counts().to_dict()
    unmatched = (dc[~dc["matched"].astype(bool)].groupby(["card_raw", "zone"]).agg(rows=("deck_id", "size"), copies=("quantity", "sum"))
                 .reset_index().sort_values("rows", ascending=False))
    renamed = nm[nm["method"] != "exact"][["raw_name", "canonical", "method"]]
    no_cost = store.catalog[store.catalog["card_type"].isin(["Unit", "Spell", "Gear"]) & store.catalog["energy_cost"].isna()]
    used_keys = set(store.deck_cards["key"])
    legend_keys = store.decks["legend_key"].unique()
    legends_unmatched = sorted(store.decks.loc[~store.decks["legend_key"].isin(set(store.catalog["key"])), "legend_name"].unique())
    wins_only = (store.decks[~store.decks["record_ok"]].groupby(["event_name", "era", "region"], dropna=False)
                 .agg(decks=("deck_id", "size"), wins=("wins", "sum")).reset_index())
    eras = store.decks.groupby("era").agg(decks=("deck_id", "size"), with_lists=("has_list", "sum"), tournaments=("tournament_id", "nunique"),
                                         banned_decks=("legality", lambda s: int((s == "banned").sum()))).reset_index()
    return {
        "source": store.source_desc, "catalog_source": store.catalog_source, "catalog_cards": int(len(store.catalog)),
        "unique_names": int(len(nm)), "unique_matched": int(nm["matched"].sum()),
        "unique_match_rate": clean(nm["matched"].mean()) if len(nm) else None,
        "row_match_rate": clean(dc["matched"].astype(bool).mean()) if len(dc) else None,
        "copy_match_rate": clean((dc["quantity"] * dc["matched"].astype(bool)).sum() / dc["quantity"].sum()) if len(dc) else None,
        "by_method": {k: int(v) for k, v in by_method.items()},
        "unmatched": _records(unmatched.head(200)),
        "renamed": _records(renamed),
        "legends_total": int(len(legend_keys)), "legends_unmatched": legends_unmatched,
        "cards_missing_cost_in_use": sorted(no_cost[no_cost["key"].isin(used_keys)]["name"].tolist()),
        "eras": _records(eras),
        "matchup_rows": int(len(store.matchup_aggregates)), "match_rows": int(len(store.matches)),
        "wins_only_events": _records(wins_only.sort_values(["era", "decks"], ascending=[True, False])),
    }


def sideboard_tech(store: DataStore, f: Filters) -> dict:
    decks = filter_decks(store, f)
    decks = decks[decks["has_list"]]
    top = decks[decks[f.top8_col]]
    dc_all = filter_deck_cards(store, decks, f)
    conv = card_conversion(store, f, decks, dc_all[dc_all["zone"] == "sideboard"], decks[f.top8_col].mean() if len(decks) else np.nan)
    sb = dc_all[(dc_all["zone"] == "sideboard") & dc_all["deck_id"].isin(top["deck_id"])]
    if sb.empty or conv.empty:
        return {"top8_decks": int(len(top)), "cards": []}
    leg = top.set_index("deck_id")["legend_name"]
    sb = sb.assign(legend=sb["deck_id"].map(leg))
    g = sb.groupby("card").agg(top8_decks=("deck_id", "nunique"), avg_copies=("quantity", "mean"), legends=("legend", "nunique")).reset_index()
    g["top8_inclusion_pct"] = g["top8_decks"] / len(top) * 100
    br = sb.groupby(["card", "legend"])["deck_id"].nunique().reset_index().sort_values(["card", "deck_id"], ascending=[True, False])
    breakdown = {c: [{"legend": r.legend, "decks": int(r.deck_id)} for r in grp.itertuples()] for c, grp in br.groupby("card")}
    g = g.merge(conv[["card", "decks_playing", "inclusion_pct", "conv_x", "tier", "match_wr_pct", "card_type", "domain_label", "energy_cost", "is_banned"]], on="card", how="left")
    g = g[g["decks_playing"] >= f.min_decks].sort_values("top8_inclusion_pct", ascending=False)
    rows = _records(g)
    for r in rows:
        r["top_legends"] = breakdown.get(r["card"], [])[:5]
    return {"top8_decks": int(len(top)), "cards": rows}


def staples(store: DataStore, f: Filters, min_legends: int, min_conv: float, min_inclusion: float) -> dict:
    decks = filter_decks(store, f)
    decks = decks[decks["has_list"]]
    if decks.empty:
        return {"cards": []}
    dc = filter_deck_cards(store, decks, f)
    dc = dc[dc["zone"].isin(["main", "sideboard"])]
    conv = card_conversion(store, f, decks, dc, decks[f.top8_col].mean(), group_zone=False)
    dd = decks.set_index("deck_id")
    per = dc[["card", "deck_id"]].drop_duplicates()
    per["legend"] = per["deck_id"].map(dd["legend_name"])
    per["ldoms"] = per["deck_id"].map(dd["legend_domains"])
    leg_lists = per.groupby("card")["legend"].agg(lambda s: s.value_counts().head(6).to_dict())
    dom_count = per.explode("ldoms").groupby("card")["ldoms"].nunique()
    conv["legend_domains"] = conv["card"].map(dom_count).fillna(0).astype(int)
    conv = conv[(conv["decks_playing"] >= f.min_decks) & (conv["legends"] >= min_legends)].copy()
    conv["high_conv"] = conv["conv_x"] >= min_conv
    conv["high_inclusion"] = conv["inclusion_pct"] >= min_inclusion
    conv["is_staple"] = conv["high_conv"] | conv["high_inclusion"]
    conv = conv.sort_values(["is_staple", "legends", "inclusion_pct"], ascending=False)
    rows = _records(conv[["card", "card_type", "domain_label", "energy_cost", "decks_playing", "inclusion_pct", "conv_x", "tier",
                          "match_wr_pct", "avg_qty", "legends", "legend_domains", "high_conv", "high_inclusion", "is_staple", "is_banned"]])
    for r in rows:
        r["top_legends"] = [{"legend": k, "decks": int(v)} for k, v in leg_lists.get(r["card"], {}).items()]
    return {"cards": rows}


# ---------------------------------------------------------------------------- decks
def deck_search(store: DataStore, f: Filters, legend: str | None, card: str | None, top8_only: bool, legality: str | None,
                q: str | None, sort: str, limit: int, offset: int) -> dict:
    d = filter_decks(store, f)
    if legend:
        d = d[d["legend_name"] == legend]
    if card:
        nm = store.name_map
        k = norm_key(card)
        hit = nm[(nm["raw_name"].map(norm_key) == k) | (nm["canonical"].map(norm_key) == k)]
        if f.normalize:
            keys = set(hit["key"]) or {k}
            ids = store.deck_cards.loc[store.deck_cards["key"].isin(keys), "deck_id"].unique()
        else:
            ids = store.deck_cards.loc[store.deck_cards["card_raw"] == card, "deck_id"].unique()
        d = d[d["deck_id"].isin(ids)]
    if top8_only:
        d = d[d[f.top8_col]]
    if legality:
        d = d[d["legality"] == legality]
    if q:
        ql = q.lower()
        d = d[d["player_name"].fillna("").str.lower().str.contains(ql, regex=False) | d["event_name"].fillna("").str.lower().str.contains(ql, regex=False)]
    total = len(d)
    games = d["wr_wins"] + d["wr_losses"] + d["wr_draws"]
    summary = {"decks": int(total), "top8": int(d[f.top8_col].sum()), "wins": int(d["wins"].sum()), "losses": int(d["losses"].sum()),
               "draws": int(d["draws"].sum()), "match_wr": clean((d["wr_wins"].sum() + 0.5 * d["wr_draws"].sum()) / games.sum()) if games.sum() else None,
               "wins_only_decks": int((~d["record_ok"]).sum()),
               "with_lists": int(d["has_list"].sum())}
    key, asc = {"date": ("date", False), "rank": ("final_rank", True), "wins": ("wins", False), "event": ("event_name", True)}.get(sort, ("date", False))
    d = d.sort_values([key, "final_rank"], ascending=[asc, True]).iloc[offset: offset + limit]
    out = d[["deck_id", "event_name", "date", "era", "region", "player_name", "legend_name", "final_rank", "wins", "losses", "draws",
             "made_top_cut", f.top8_col, "has_list", "legality", "banned_cards", "player_count", "public_path"]].rename(columns={f.top8_col: "is_top8"})
    out["date"] = out["date"].dt.strftime("%Y-%m-%d")
    recs = _records(out.drop(columns=["banned_cards"]))
    for r, b in zip(recs, out["banned_cards"]):
        r["banned_cards"] = list(b)
    return {"total": total, "summary": summary, "decks": recs}


def deck_detail(store: DataStore, deck_id: int, f: Filters) -> dict | None:
    d = store.decks[store.decks["deck_id"] == deck_id]
    if d.empty:
        return None
    r = d.iloc[0]
    dc = _with_meta(store, store.deck_cards[store.deck_cards["deck_id"] == deck_id])
    dc["card"] = dc[f.card_col]
    dc["is_banned"] = dc["key"].isin(store.banned_keys)
    dc = dc.sort_values(["zone", "energy_cost", "card"])
    zones = {}
    for z, grp in dc.groupby("zone"):
        zones[z] = _records(grp[["card", "card_raw", "quantity", "card_type", "domain_label", "energy_cost", "is_banned"]])
    return {"deck_id": int(deck_id), "player_name": r["player_name"], "legend_name": r["legend_name"], "event_name": r["event_name"],
            "date": r["date"].strftime("%Y-%m-%d") if pd.notna(r["date"]) else None, "final_rank": clean(r["final_rank"]),
            "wins": int(r["wins"]), "losses": int(r["losses"]), "draws": int(r["draws"]), "is_top8": bool(r[f.top8_col]),
            "legality": r["legality"], "banned_cards": list(r["banned_cards"]), "public_path": r["public_path"],
            "domains": list(r["legend_domains"]), "zones": zones}


# ---------------------------------------------------------------------------- matchup guide
def _short(legend: str) -> str:
    return legend.split(",")[0].strip()


def _pct(v: float) -> str:
    return f"{int(np.floor(v * 100 + 0.5))}%"


def _fmt_feat(feat: str, v: float) -> str:
    return f"{np.floor(v * 10 + 0.5) / 10:.1f}" if feat == "avg_cost" else _pct(v)


def _clamp(v: float, lo: float, hi: float) -> float:
    return float(min(hi, max(lo, v)))


def _profile(rows: pd.DataFrame) -> dict:
    """Deck-shape features pooled over a legend's main decks (copies weighted)."""
    r = rows[rows["zone"].isin(["main", "chosen_champion"]) & rows["card_type"].isin(["Unit", "Spell", "Gear"])]
    q = r["quantity"].astype(float)
    tot = q.sum()
    units = r["card_type"] == "Unit"
    uq = q[units].sum()
    known = units & r["might"].notna()
    kq = q[known].sum()
    costed = r["energy_cost"].notna()
    flag = lambda name: q[r["flags"].map(lambda fl: name in fl)].sum()  # noqa: E731
    share = lambda num, den: float(num / den) if den else 0.0  # noqa: E731
    return {
        "unit_share": share(uq, tot), "spell_share": share(q[r["card_type"] == "Spell"].sum(), tot),
        "gear_share": share(q[r["card_type"] == "Gear"].sum(), tot),
        "permanent_share": share(q[r["card_type"] != "Spell"].sum(), tot),
        "small_unit_share": share(q[known & (r["might"] <= 2)].sum(), kq),
        "mighty_share": share(q[known & (r["might"] >= 5)].sum(), kq),
        "champion_share": share(q[units & r["champion"]].sum(), uq),
        "ambush_share": share(flag("ambush"), tot), "hidden_share": share(flag("hidden"), tot),
        "avg_cost": share((r["energy_cost"][costed] * q[costed]).sum(), q[costed].sum()),
    }


def _record_lift(records: pd.DataFrame, with_ids: set) -> tuple[float | None, float]:
    """Match-win-rate difference between decks with and without a card, shrunk toward 0."""
    has = records.index.isin(with_ids)
    def wr(sub):
        g = sub["wr_wins"].sum() + sub["wr_losses"].sum() + sub["wr_draws"].sum()
        return ((sub["wr_wins"].sum() + 0.5 * sub["wr_draws"].sum()) / g, g) if g else (None, 0)
    a, ga = wr(records[has])
    b, _ = wr(records[~has])
    if a is None or b is None:
        return None, 0.5
    lift = a - b
    shrunk = lift * ga / (ga + 100)
    return float(lift), 0.5 + _clamp(shrunk / 0.08, -0.5, 0.5)


def matchup_guide(store: DataStore, f: Filters, legend: str | None, opponent: str | None) -> dict:
    decks = filter_decks(store, f)
    lists = decks[decks["has_list"]]
    counts = lists["legend_name"].value_counts()
    counts = counts.sort_index().sort_values(ascending=False, kind="stable")
    legends = [{"legend": l, "lists": int(n)} for l, n in counts.items()]
    cells, sources = _matchup_cells(store, f)
    if not legend or legend not in counts.index:
        legend = counts.index[0] if len(counts) else None
    if legend is None:
        return {"legend": None, "opponent": None, "legends": [], "opponents": [], "error": "No decklists match the current filters."}

    share = decks["legend_name"].value_counts(normalize=True)
    opps = []
    for (a, b), (w, l, dr) in cells.items():
        if a != legend:
            continue
        n = w + l + dr
        p, lo, hi = wilson(w + 0.5 * dr, n)
        opps.append({"legend": b, "wins": int(w), "losses": int(l), "draws": int(dr), "n": int(n), "wr": clean(p), "lo": clean(lo),
                     "hi": clean(hi), "low_sample": bool(n < f.min_games), "share": clean(float(share.get(b, 0.0))),
                     "lists": int(counts.get(b, 0)), "domains": store.legend_domains(b)})
    opps.sort(key=lambda r: (-r["n"], r["legend"]))
    if not opponent or opponent == legend or opponent not in counts.index:
        with_lists = [o["legend"] for o in opps if o["lists"] > 0]
        opponent = with_lists[0] if with_lists else next((l for l in counts.index if l != legend), None)
    if opponent is None:
        return {"legend": legend, "opponent": None, "legends": legends, "opponents": opps, "error": "Need a second legend with decklists."}

    meta = store.catalog[["key", "card_type", "domain_label", "domains", "energy_cost", "might", "champion", "roles", "flags", "bf_rules"]]
    dc = filter_deck_cards(store, lists, f).merge(meta, on="key", how="left")
    dc["flags"] = dc["flags"].map(lambda v: v if isinstance(v, list) else [])
    dc["roles"] = dc["roles"].map(lambda v: v if isinstance(v, list) else [])
    dc["bf_rules"] = dc["bf_rules"].map(lambda v: v if isinstance(v, list) else [])
    dc["champion"] = dc["champion"].fillna(False).astype(bool)
    dc["legend"] = dc["deck_id"].map(lists.set_index("deck_id")["legend_name"])
    if f.banned == "exclude":
        dc = dc[~dc["is_banned"]]

    eligible = [l for l, n in counts.items() if n >= f.min_decks]
    profiles = {l: _profile(dc[dc["legend"] == l]) for l in sorted(set(eligible) | {legend, opponent})}
    feats = roles.PROFILE_FEATURES
    pool = [profiles[l] for l in sorted(eligible)] or [profiles[legend], profiles[opponent]]
    fmean = {k: float(np.mean([p[k] for p in pool])) for k in feats}
    fsd = {k: float(np.std([p[k] for p in pool])) for k in feats}
    z = lambda k, v: (v / fsd[k]) if fsd[k] > 1e-9 else 0.0  # noqa: E731
    A, B = profiles[legend], profiles[opponent]
    b_doms = store.legend_domains(opponent)
    ob = _short(opponent)

    a_lists = lists[lists["legend_name"] == legend].set_index("deck_id")
    n_a = len(a_lists)
    min_dk = max(2, int(np.ceil(0.05 * n_a)))
    a_dc = dc[dc["legend"] == legend]

    def card_rows(zone: str) -> pd.DataFrame:
        z_ = a_dc[a_dc["zone"] == zone]
        if z_.empty:
            return pd.DataFrame()
        g = z_.groupby("card").agg(decks=("deck_id", "nunique"), avg_qty=("quantity", "mean"), key=("key", "first"),
                                   is_banned=("is_banned", "max"), card_type=("card_type", "first"), domain_label=("domain_label", "first"),
                                   energy_cost=("energy_cost", "first"), roles=("roles", "first"), bf_rules=("bf_rules", "first")).reset_index()
        g = g[g["decks"] >= min_dk]
        ids = z_.groupby("card")["deck_id"].agg(set)
        lifts = [_record_lift(a_lists, ids[c]) for c in g["card"]]
        g["lift"] = [x[0] for x in lifts]
        g["perf"] = [x[1] for x in lifts]
        g["usage"] = g["decks"] / n_a
        return g

    def role_fit(r: str) -> tuple[float, str]:
        if r.startswith("dom:"):
            d = r[4:]
            return (1.0, f"Only hits {d} cards, and {ob} is {d}") if d in b_doms else (0.0, f"Only hits {d} cards, and {ob} has no {d}")
        m = roles.ROLE_META[r]
        k = m["feature"]
        if not k:
            return 0.5, m["why"].format(opp=ob)
        fit = _clamp(0.5 + 0.2 * z(k, B[k] - fmean[k]), 0.05, 0.95)
        return fit, m["why"].format(opp=ob, pct=_fmt_feat(k, B[k]), avg=_fmt_feat(k, fmean[k]))

    def role_label(r: str) -> str:
        return f"{r[4:]} hate" if r.startswith("dom:") else roles.ROLE_META[r]["label"]

    sb_rows = []
    g = card_rows("sideboard")
    if len(g):
        top_usage = g["usage"].max()
        for r in g.itertuples(index=False):
            rl = list(r.roles)
            dom = [x for x in rl if x.startswith("dom:")]
            scored = [role_fit(x) for x in (dom or rl)]
            if scored:
                fit, why = max(scored, key=lambda t: t[0])
            else:
                fit, why = 0.5, f"No matchup-specific text; ranked on how often {_short(legend)} players run it"
            score = 0.55 * fit + 0.30 * (r.usage / top_usage) + 0.15 * r.perf
            sb_rows.append({"card": r.card, "card_type": r.card_type, "domain_label": r.domain_label, "energy_cost": clean(r.energy_cost),
                            "decks": int(r.decks), "usage_pct": clean(r.usage * 100), "avg_qty": clean(r.avg_qty),
                            "lift_pp": clean(r.lift * 100) if r.lift is not None else None, "fit": clean(fit), "score": clean(score),
                            "roles": [role_label(x) for x in rl], "why": why, "is_banned": bool(r.is_banned),
                            "verdict": "Bring in" if fit >= 0.6 else ("Leave out" if fit <= 0.2 else "Flex")})
    sb_rows.sort(key=lambda r: (-r["score"], r["card"]))

    cuts = []
    g = card_rows("main")
    if len(g):
        for r in g.itertuples(index=False):
            dom = [x[4:] for x in r.roles if x.startswith("dom:")]
            if dom and not any(d in b_doms for d in dom):
                cuts.append({"card": r.card, "card_type": r.card_type, "decks": int(r.decks), "usage_pct": clean(r.usage * 100), "avg_qty": clean(r.avg_qty),
                             "why": f"Only hits {'/'.join(dom)} cards, and {ob} has none", "is_banned": bool(r.is_banned)})
    cuts.sort(key=lambda r: (-r["decks"], r["card"]))

    bf_rows = []
    g = card_rows("battlefield")
    if len(g):
        top_usage = g["usage"].max()
        for r in g.itertuples(index=False):
            parts = [(w * z(feat, A[feat] - B[feat]), feat, why) for feat, w, why in r.bf_rules]
            total = sum(p[0] for p in parts)
            fit = _clamp(0.5 + 0.15 * total, 0.05, 0.95)
            if parts:
                _, feat, why = max(parts, key=lambda p: abs(p[0]))
                why = f"{why} ({roles.FEATURE_LABELS[feat]}: you {_fmt_feat(feat, A[feat])}, {ob} {_fmt_feat(feat, B[feat])})"
            else:
                why = "No matchup-dependent text; ranked on pick rate and results"
            score = 0.5 * fit + 0.3 * (r.usage / top_usage) + 0.2 * r.perf
            bf_rows.append({"card": r.card, "decks": int(r.decks), "pick_pct": clean(r.usage * 100),
                            "lift_pp": clean(r.lift * 100) if r.lift is not None else None, "fit": clean(fit), "score": clean(score),
                            "why": why, "is_banned": bool(r.is_banned),
                            "verdict": "Favors you" if fit >= 0.6 else ("Favors them" if fit <= 0.4 else "Neutral")})
    bf_rows.sort(key=lambda r: (-r["score"], r["card"]))

    b_lists = lists[lists["legend_name"] == opponent]
    b_bf = dc[(dc["legend"] == opponent) & (dc["zone"] == "battlefield")].groupby("card")["deck_id"].nunique()
    b_bf = b_bf.sort_index().sort_values(ascending=False, kind="stable").head(5)
    opp_bf = [{"card": c, "pick_pct": clean(n / len(b_lists) * 100) if len(b_lists) else None, "decks": int(n)} for c, n in b_bf.items()]

    w, l, dr = cells.get((legend, opponent), (0, 0, 0))
    n = w + l + dr
    p, lo, hi = wilson(w + 0.5 * dr, n)
    level = "High" if n >= 100 and n_a >= 40 and len(b_lists) >= 40 else ("Medium" if n >= 30 and n_a >= 15 and len(b_lists) >= 15 else "Low")
    return {
        "legend": legend, "opponent": opponent, "legends": legends, "opponents": opps, "sources": sources,
        "matchup": {"wins": int(w), "losses": int(l), "draws": int(dr), "n": int(n), "wr": clean(p), "lo": clean(lo), "hi": clean(hi),
                    "low_sample": bool(n < f.min_games)},
        "domains": {"legend": store.legend_domains(legend), "opponent": b_doms},
        "lists": {"legend": int(n_a), "opponent": int(len(b_lists)), "min_card_decks": int(min_dk)},
        "profile": [{"feature": k, "label": roles.FEATURE_LABELS[k], "legend": clean(A[k]), "opponent": clean(B[k]),
                     "field": clean(fmean[k])} for k in feats],
        "sideboard": sb_rows, "cuts": cuts, "battlefields": bf_rows, "opponent_battlefields": opp_bf,
        "confidence": level,
    }


# ---------------------------------------------------------------------------- legend snapshot
SNAP_MIN_LISTS = 20  # a legend needs this many decklists for a snapshot card
SNAP_MIN_GAMES = 20  # games needed on each side of a with/without comparison
THREAT_K = 10.0  # pseudo-games pulling a thin matchup toward the legend's own average
THREAT_TYPES = ("Unit", "Spell", "Gear")


def _confidence(z: float) -> str:
    a = abs(z)
    return "Strong" if a >= 3 else ("Moderate" if a >= 2 else "Weak")


def legend_snapshot(store: DataStore, f: Filters) -> dict:
    """Per-legend highlights: hidden gems, pitfall cards, best / worst matchups and the
    opposing Units, Spells and Gear that line up with the legend's easiest and scariest
    matchups. Win rates only use events that publish full records."""
    decks = filter_decks(store, f)
    lists = decks[decks["has_list"]]
    top8 = f.top8_col
    n_field = len(decks)
    floor = max(f.min_decks, SNAP_MIN_LISTS)
    min_side = max(f.min_decks, 8)
    min_support = max(f.min_decks, 15)
    cells, sources = _matchup_cells(store, f)

    share = {k: v / n_field for k, v in decks["legend_name"].value_counts().items()} if n_field else {}
    stats = {r["legend"]: r for r in legend_stats(decks, top8).to_dict("records")}
    field_rate = float(decks[top8].mean()) if n_field else float("nan")
    list_counts = lists["legend_name"].value_counts()
    qualifying = sorted([l for l, n in list_counts.items() if n >= floor], key=lambda l: (-stats[l]["decks"], l))

    ctype = dict(zip(store.catalog["key"], store.catalog["card_type"]))
    dc = filter_deck_cards(store, lists, f)
    dc = dc[dc["zone"].isin(["main", "sideboard", "battlefield", "chosen_champion"])]
    if f.banned == "exclude":
        dc = dc[~dc["is_banned"]]
    rec = lists.set_index("deck_id")[["legend_name", "wr_wins", "wr_losses", "wr_draws", top8]]
    deck_leg = rec["legend_name"].to_dict()
    deck_s = (rec["wr_wins"] + 0.5 * rec["wr_draws"]).to_dict()
    deck_g = (rec["wr_wins"] + rec["wr_losses"] + rec["wr_draws"]).to_dict()
    deck_t8 = rec[top8].astype(bool).to_dict()

    # slot = (card, zone) for gems/pitfalls; threats pool main + sideboard + champion by card
    slot_decks: dict[tuple[str, str, str], set] = {}
    card_type: dict[str, str | None] = {}
    opp_cards: dict[str, dict[str, set]] = {}  # legend -> card -> deck ids
    for r in dc[["deck_id", "card", "zone", "key"]].itertuples(index=False):
        leg = deck_leg[r.deck_id]
        zone = "main" if r.zone == "chosen_champion" else r.zone
        slot_decks.setdefault((leg, r.card, zone), set()).add(r.deck_id)
        card_type.setdefault(r.card, ctype.get(r.key))
        if r.zone != "battlefield":
            opp_cards.setdefault(leg, {}).setdefault(r.card, set()).add(r.deck_id)
    ids_by_leg = {l: list(g) for l, g in lists.groupby("legend_name")["deck_id"]}

    def card_effects(leg: str) -> list[dict]:
        ids = ids_by_leg.get(leg, [])
        n_l = len(ids)
        S = sum(deck_s[i] for i in ids); G = sum(deck_g[i] for i in ids); T = sum(deck_t8[i] for i in ids)
        out = []
        for (l2, card, zone), with_ids in slot_decks.items():
            if l2 != leg or zone not in ("main", "sideboard", "battlefield"):
                continue
            n1 = len(with_ids); n0 = n_l - n1
            if n1 < min_side or n0 < min_side:
                continue
            s1 = sum(deck_s[i] for i in with_ids); g1 = sum(deck_g[i] for i in with_ids); t1 = sum(deck_t8[i] for i in with_ids)
            s0, g0, t0 = S - s1, G - g1, T - t1
            if g1 < SNAP_MIN_GAMES or g0 < SNAP_MIN_GAMES:
                continue
            p1, p0 = s1 / g1, s0 / g0
            p = (s1 + s0) / (g1 + g0)
            se = float(np.sqrt(p * (1 - p) * (1 / g1 + 1 / g0)))
            z = (p1 - p0) / se if se > 0 else 0.0
            out.append({"card": card, "zone": zone, "card_type": card_type.get(card), "decks": n1, "inclusion": n1 / n_l,
                        "wr_with": p1, "wr_without": p0, "delta_pp": (p1 - p0) * 100, "games_with": int(g1), "games_without": int(g0),
                        "top8_with": t1 / n1, "top8_without": t0 / n0, "z": z, "confidence": _confidence(z)})
        return out

    def matchup_rows(leg: str) -> list[dict]:
        rows = []
        for (a, b), (w, l, dr) in cells.items():
            if a != leg or b == leg:
                continue
            n = w + l + dr
            if n < max(f.min_games, 1):
                continue
            p, lo, hi = wilson(w + 0.5 * dr, n)
            rows.append({"legend": b, "wins": int(w), "losses": int(l), "draws": int(dr), "n": int(n),
                         "wr": float(p), "lo": float(lo), "hi": float(hi), "share": share.get(b, 0.0)})
        return rows

    def threats(leg: str) -> tuple[list[dict], float | None]:
        tot_s = tot_n = 0.0
        opp = []
        for (a, b), (w, l, dr) in cells.items():
            if a != leg or b == leg:
                continue
            tot_s += w + 0.5 * dr; tot_n += w + l + dr
            if (w + l + dr) > 0 and list_counts.get(b, 0) > 0:
                opp.append((b, w + 0.5 * dr, w + l + dr))
        if not opp:
            return [], None
        base = (tot_s + 15.0) / (tot_n + 30.0)
        wr_o = {b: (s + THREAT_K * base) / (n + THREAT_K) for b, s, n in opp}
        n_o = {b: n for b, _, n in opp}
        wsum = sum(share.get(b, 0.0) for b in wr_o)
        if wsum <= 0:
            return [], None
        baseline = sum(share.get(b, 0.0) * wr_o[b] for b in wr_o) / wsum
        acc: dict[str, list] = {}
        for b in sorted(wr_o):
            lb = int(list_counts.get(b, 0))
            wb = share.get(b, 0.0)
            for card, ids in opp_cards.get(b, {}).items():
                if card_type.get(card) not in THREAT_TYPES:
                    continue
                c = len(ids); pc = c / lb
                e = acc.setdefault(card, [0.0, 0.0, 0, 0.0, None, -1.0])  # E, S, decks, games, top_from, top_w
                e[0] += wb * pc; e[1] += wb * pc * wr_o[b]; e[2] += c; e[3] += pc * n_o[b]
                if wb * pc > e[5]:
                    e[4], e[5] = b, wb * pc
        out = []
        for card, (E, Sx, nd, games, top_from, top_w) in acc.items():
            if nd < min_support or games < 10 or E <= 0:
                continue
            score = Sx / E
            out.append({"card": card, "card_type": card_type.get(card), "wr_vs": score, "delta_pp": (score - baseline) * 100,
                        "opp_decks": int(nd), "games": games, "mostly_from": top_from, "mostly_from_pct": top_w / E})
        return out, baseline

    def pick(rows: list[dict], key, n: int = 3) -> list[dict]:
        return [{k: clean(v) if isinstance(v, float) else v for k, v in r.items()} for r in sorted(rows, key=key)[:n]]

    cards_out = []
    all_gems, all_pits, feared = [], [], {}
    for leg in qualifying:
        st = stats[leg]
        eff = card_effects(leg)
        gems = [r for r in eff if r["inclusion"] <= 0.5 and r["z"] >= 1]
        pits = [r for r in eff if r["inclusion"] >= 0.4 and r["z"] <= -1]
        mrows = matchup_rows(leg)
        best = sorted(mrows, key=lambda r: (-r["lo"], -r["n"], r["legend"]))[:3]
        best_set = {r["legend"] for r in best}
        worst = sorted([r for r in mrows if r["legend"] not in best_set], key=lambda r: (r["hi"], -r["n"], r["legend"]))[:3]
        thr, baseline = threats(leg)
        by_type = {}
        for t in THREAT_TYPES:
            rows = [r for r in thr if r["card_type"] == t]
            by_type[t] = {"scariest": pick(rows, lambda r: (r["delta_pp"], r["card"])),
                          "easiest": pick(rows, lambda r: (-r["delta_pp"], r["card"]))}
        for r in thr:
            fe = feared.setdefault(r["card"], [r["card_type"], 0.0, 0.0, 0, 0])
            wl = share.get(leg, 0.0)
            fe[1] += wl * r["delta_pp"]; fe[2] += wl; fe[3] += 1; fe[4] += int(r["delta_pp"] < 0)
        g_out = pick(gems, lambda r: (-r["z"], r["card"], r["zone"]))
        p_out = pick(pits, lambda r: (r["z"], r["card"], r["zone"]))
        all_gems += [dict(r, legend=leg) for r in g_out]
        all_pits += [dict(r, legend=leg) for r in p_out]
        record_games = int(st["wins"] + st["losses"] + st["draws"])
        cards_out.append({
            "legend": leg, "domains": store.legend_domains(leg), "decks": int(st["decks"]), "lists": int(list_counts.get(leg, 0)),
            "share": clean(st["share"]), "top8": int(st["top8"]), "conv_x": clean(st["conv_x"]), "tier": st["tier"],
            "match_wr": clean(st["match_wr"]) if record_games else None, "wr_lo": clean(st["wr_lo"]) if record_games else None,
            "wr_hi": clean(st["wr_hi"]) if record_games else None, "record_games": record_games,
            "record_decks": int(st["record_decks"]),
            "gems": g_out, "pitfalls": p_out, "slots_tested": len(eff),
            "best": pick(best, lambda r: (-r["lo"], -r["n"], r["legend"])), "worst": pick(worst, lambda r: (r["hi"], -r["n"], r["legend"])),
            "matchups_counted": len(mrows), "threat_baseline": clean(baseline), "threats": by_type,
        })

    feared_rows = [{"card": c, "card_type": v[0], "delta_pp": v[1] / v[2], "legends": v[3], "pct_negative": v[4] / v[3]}
                   for c, v in feared.items() if v[3] >= 3 and v[2] > 0]
    meta_threats = {t: {"feared": pick([r for r in feared_rows if r["card_type"] == t], lambda r: (r["delta_pp"], r["card"]), 5),
                        "soft": pick([r for r in feared_rows if r["card_type"] == t], lambda r: (-r["delta_pp"], r["card"]), 5)}
                    for t in THREAT_TYPES}
    pairs = []
    for (a, b), (w, l, dr) in cells.items():
        n = w + l + dr
        if a == b or n < max(f.min_games, 1):
            continue
        p, lo, hi = wilson(w + 0.5 * dr, n)
        if p >= 0.5:
            pairs.append({"legend": a, "opponent": b, "wins": int(w), "losses": int(l), "draws": int(dr), "n": int(n),
                          "wr": float(p), "lo": float(lo), "hi": float(hi)})
    lopsided = pick(pairs, lambda r: (-r["lo"], -r["n"], r["legend"], r["opponent"]), 6)
    ns = sorted(w + l + dr for (a, b), (w, l, dr) in cells.items() if a < b)
    wins_only = decks[~decks["record_ok"]]
    return {
        "legends": cards_out,
        "meta": {"gems": pick(all_gems, lambda r: (-r["z"], r["legend"], r["card"]), 8),
                 "pitfalls": pick(all_pits, lambda r: (r["z"], r["legend"], r["card"]), 8),
                 "threats": meta_threats, "lopsided": lopsided},
        "notes": {"decks": int(n_field), "lists": int(len(lists)), "field_top8_rate": clean(field_rate),
                  "min_lists": int(floor), "min_side": int(min_side), "min_support": int(min_support), "min_games": int(max(f.min_games, 1)),
                  "wins_only_decks": int(len(wins_only)), "wins_only_events": int(wins_only["tournament_id"].nunique()),
                  "pairs": len(ns), "median_pair_games": clean(float(np.median(ns))) if ns else None, "sources": sources},
    }
