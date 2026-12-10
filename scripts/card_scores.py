"""Legend-agnostic card scores and best card pairs/trios for the Set 5 post-ban window.

Usage: python scripts/card_scores.py [db_path] [out_dir]

Outcomes
  * Win rate (WR): only events with full W/L records (Budapest + Manila). China City
    Challenges record wins only and the $10K lists only its top 16, so both are excluded.
    Draws count as half a win.
  * Placement: event-centred percentile, 1 - (rank-1)/(players-1) minus the event mean of
    the listed decks. Uses every ranked post-ban event except the $10K top-16 list.

Card score ("adjusted WR")
  Within each legend, compare decks that run the card against decks that do not, then pool
  the per-legend differences (weight = n_with * n_without / (n_with + n_without), in games).
  This removes the legend's own strength, so a card is not rewarded just for sitting in Vex.
  Standard errors are deck-clustered (overdispersion factor phi estimated from the data).
  Every estimate is then shrunk with normal-normal empirical Bayes toward 0, so tiny samples
  cannot top the list. Adjusted WR = 50 + shrunk lift.

Combos (non-legend, main-deck cards; chosen champion and battlefields excluded)
  Raw WR of decks running every card in the combo (EB-shrunk toward the field mean), plus a
  legend-adjusted lift = sum(observed - expected) / games, where expected uses each deck's
  shrunk legend WR. Synergy = combo lift minus the mean single-card lift of its members.
"""
from __future__ import annotations

import itertools
import json
import sqlite3
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.normalize import clean_display, norm_key  # noqa: E402

DB = Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/project-files/riftbound_meta.db")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "/mnt/project-files/reports/card_scores/")
OUT.mkdir(parents=True, exist_ok=True)

FULL_RECORD_EVENTS = {"Riftbound Showdown Budapest", "Riftbound Showdown Manila 2026"}
TOP_ONLY_EVENTS = {"$10K - Riftbound 1st Anniversary Tournament"}
MIN_PAIR_DECKS = 30  # full-record decks running the combo
MIN_TRIO_DECKS = 30


# ---------------------------------------------------------------- load
con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
decks = pd.read_sql(
    "select d.deck_id,d.tournament_id,d.legend_name,d.final_rank,d.wins,d.losses,d.draws,d.made_top_cut,"
    "t.event_name,t.player_count from decks d join tournaments t using(tournament_id) "
    "where t.format_tag='Set 5 Post-Ban'", con)
dc = pd.read_sql("select * from deck_cards", con)
dc = dc[dc.deck_id.isin(decks.deck_id)]
row = con.execute("select raw_payload from raw_snapshots where endpoint_url like '%getcards%part=cards%' "
                  "order by scraped_at desc, snapshot_id desc limit 1").fetchone()
cat = pd.DataFrame(json.loads(row[0])["data"], columns=json.loads(row[0])["names"])
first = lambda v: (v[0] if isinstance(v, (list, np.ndarray)) and len(v) else (v or None))  # noqa: E731
cat = pd.DataFrame({"key": cat["name"].map(norm_key), "type": cat["type"].map(first),
                    "domains": cat["color"].map(lambda v: "/".join(v) if isinstance(v, list) else ""),
                    "cost": pd.to_numeric(cat["cost"], errors="coerce")}).drop_duplicates("key")
cat = cat.set_index("key")
con.close()

decks["legend"] = decks.legend_name.map(clean_display)
decks["g"] = decks.wins + decks.losses + decks.draws
decks["s"] = decks.wins + 0.5 * decks.draws
decks["full"] = decks.event_name.isin(FULL_RECORD_EVENTS) & (decks.g > 0)
decks["ranked"] = ~decks.event_name.isin(TOP_ONLY_EVENTS) & decks.final_rank.notna() & (decks.player_count > 1)
decks["pct"] = np.where(decks.ranked, 1 - (decks.final_rank - 1) / (decks.player_count - 1), np.nan)
decks["pct"] = 100 * (decks.pct - decks.groupby("tournament_id").pct.transform("mean"))
decks = decks.set_index("deck_id")
dc["card"] = dc.card_name.map(clean_display)
dc["zone"] = dc.zone.replace({"chosen_champion": "champion"})


def eb_shrink(est, se, prior=0.0, min_n=None):
    """Normal-normal EB. tau^2 by method of moments on the estimates (optionally only well-sampled ones)."""
    est, se = np.asarray(est, float), np.asarray(se, float)
    ok = np.isfinite(est) & np.isfinite(se) & (se > 0)
    if min_n is not None:
        ok &= min_n
    tau2 = max(np.average((est[ok] - prior) ** 2) - np.average(se[ok] ** 2), 1e-6)
    w = tau2 / (tau2 + se ** 2)
    return prior + w * (est - prior), np.sqrt(w) * se, np.sqrt(tau2)


# ---------------------------------------------------------------- legend baselines (full-record)
F = decks[decks.full]
p0 = F.s.sum() / F.g.sum()
leg = F.groupby("legend").agg(G=("g", "sum"), S=("s", "sum"), n=("g", "size"))
leg["wr"] = leg.S / leg.G
# overdispersion of deck WR around its legend mean, in units of binomial variance
resid = F.s / F.g - F.legend.map(leg.wr)
phi = max(1.0, float(np.average(F.g * resid ** 2 / (p0 * (1 - p0)))))  # never assume less noise than binomial
leg_se = np.sqrt(p0 * (1 - p0) * phi / leg.G)
leg["wr_eb"], _, tau_leg = eb_shrink(leg.wr, leg_se, prior=p0)
decks["exp_wr"] = decks.legend.map(leg.wr_eb).fillna(p0)
pl_sd = float(np.nanstd(decks.pct - decks.groupby("legend").pct.transform("mean")))
print(f"full-record decks={len(F)} games={F.g.sum():.0f} field WR={p0:.4f} phi={phi:.2f} legend tau={tau_leg:.3f} "
      f"placement deck sd={pl_sd:.1f}")


# ---------------------------------------------------------------- single-card scores
def stratified(has: pd.Series, val: pd.Series, wt: pd.Series, legend: pd.Series):
    """Within-legend with-vs-without, pooled. Returns delta, n_legends_used."""
    d = pd.DataFrame({"h": has, "v": val, "w": wt, "L": legend})
    num = den = 0.0
    used = 0
    for _, grp in d.groupby("L"):
        a, b = grp[grp.h], grp[~grp.h]
        if len(a) == 0 or len(b) == 0:
            continue
        wa, wb = a.w.sum(), b.w.sum()
        if wa == 0 or wb == 0:
            continue
        diff = np.average(a.v, weights=a.w) - np.average(b.v, weights=b.w)
        hw = wa * wb / (wa + wb)
        num += hw * diff
        den += hw
        used += 1
    return (num / den if den else np.nan), den, used


rows = []
dc_s = dc[dc.zone != "rune"]
for (card, zone), grp in dc_s.groupby(["card", "zone"]):
    ids = set(grp.deck_id)
    has = decks.index.isin(ids)
    has_s = pd.Series(has, index=decks.index)
    fm = decks.full.values
    # raw pooled WR
    G = decks.g[has & fm].sum()
    S = decks.s[has & fm].sum()
    # legend-adjusted WR lift
    d_wr, hw_g, nl_wr = stratified(has_s[fm], (decks.s / decks.g.replace(0, np.nan))[fm], decks.g[fm], decks.legend[fm])
    # residual vs legend baseline (also identifies cards a legend always runs)
    res_wr = ((decks.s - decks.g * decks.exp_wr)[has & fm].sum() / G) if G else np.nan
    rk = decks.ranked.values
    d_pl, hw_n, nl_pl = stratified(has_s[rk], decks.pct[rk], pd.Series(1.0, index=decks.index)[rk], decks.legend[rk])
    sub = decks[has]
    top_leg = sub.legend.value_counts()
    k = norm_key(card)
    rows.append(dict(
        card=card, zone=zone, type=cat.type.get(k), domains=cat.domains.get(k), cost=cat.cost.get(k),
        decks=len(sub), play_rate=100 * len(sub) / len(decks), legends=sub.legend.nunique(),
        top_legend=top_leg.index[0], top_legend_share=100 * top_leg.iloc[0] / len(sub),
        avg_copies=grp.quantity.mean(), top_cut=int(sub.made_top_cut.sum()),
        wr_decks=int((has & fm).sum()), wr_games=G, raw_wr=100 * S / G if G else np.nan,
        resid_lift=100 * res_wr if G else np.nan,
        lift_raw=100 * d_wr, lift_games_eff=hw_g, lift_legends=nl_wr,
        place_raw=d_pl, place_decks_eff=hw_n, place_legends=nl_pl,
    ))
cs = pd.DataFrame(rows)

# shrink raw WR toward field mean (cluster-robust SE)
se_raw = 100 * np.sqrt(p0 * (1 - p0) * phi / cs.wr_games.replace(0, np.nan))
cs["raw_wr_eb"], _, _ = eb_shrink(cs.raw_wr, se_raw, prior=100 * p0, min_n=cs.wr_decks >= 20)
cs["raw_wr_eb"] = cs.raw_wr_eb.fillna(100 * p0)
# shrink stratified WR lift toward 0
se_l = 100 * np.sqrt(p0 * (1 - p0) * phi / cs.lift_games_eff.replace(0, np.nan))
cs["lift_eb"], cs["lift_se"], tau_card = eb_shrink(cs.lift_raw, se_l, 0.0, min_n=cs.lift_games_eff >= 30)
cs["lift_eb"] = cs.lift_eb.fillna(0.0)
cs["adj_wr"] = 50 + cs.lift_eb
cs["lift_z"] = cs.lift_raw / se_l
# shrink placement lift
se_p = pl_sd / np.sqrt(cs.place_decks_eff.replace(0, np.nan))
cs["place_eb"], cs["place_se"], tau_pl = eb_shrink(cs.place_raw, se_p, 0.0, min_n=cs.place_decks_eff >= 10)
cs["place_eb"] = cs.place_eb.fillna(0.0)
# combined score: average of the two standardised shrunk lifts, scaled back to WR points
cs["card_score"] = 50 + 0.5 * (cs.lift_eb + cs.place_eb * (tau_card / tau_pl))


def conf(r):
    if r.lift_games_eff >= 300 and r.place_decks_eff >= 60:
        return "High"
    if r.lift_games_eff >= 100 and r.place_decks_eff >= 25:
        return "Medium"
    if r.lift_games_eff >= 30 or r.place_decks_eff >= 10:
        return "Low"
    return "Not scorable (legend-locked or too rare)"


cs["confidence"] = cs.apply(conf, axis=1)
from math import erfc, sqrt  # noqa: E402
scorable = ~cs.confidence.str.startswith("Not")
pv = np.array([erfc(abs(z) / sqrt(2)) for z in cs.lift_z[scorable]])
order = np.argsort(pv)
qv = np.empty_like(pv)
qv[order] = np.minimum.accumulate((pv[order] * len(pv) / np.arange(1, len(pv) + 1))[::-1])[::-1]
cs.loc[scorable, "lift_bh_q"] = np.minimum(qv, 1)
cs["agree"] = np.sign(cs.lift_raw.fillna(0)) == np.sign(cs.place_raw.fillna(0))
cs = cs.sort_values("card_score", ascending=False)
print(f"card tau (WR pp)={tau_card:.2f}, placement tau={tau_pl:.2f}, cards scored={len(cs)}")
cols = ["card", "zone", "type", "domains", "cost", "card_score", "confidence", "adj_wr", "lift_eb", "lift_se", "lift_raw",
        "lift_z", "lift_bh_q", "place_eb", "place_raw", "agree", "raw_wr", "raw_wr_eb", "resid_lift", "decks", "play_rate", "legends",
        "top_legend", "top_legend_share", "avg_copies", "top_cut", "wr_decks", "wr_games", "lift_games_eff",
        "lift_legends", "place_decks_eff", "place_legends"]
# ---------------------------------------------------------------- joint ridge model (package-adjusted)
# Deck WR minus its legend's mean WR, regressed on every main/sideboard/battlefield card at once,
# weighted by games, ridge penalty 1/tau^2 (the EB prior). Splits credit between cards that travel together.
FJ = decks[decks.full]
J = dc_s[dc_s.deck_id.isin(FJ.index) & (dc_s.zone != "champion")]
J = J.assign(cz=J.card + " | " + J.zone)
XJ = pd.crosstab(J.deck_id, J.cz).reindex(index=FJ.index, fill_value=0).clip(upper=1)
yJ = (FJ.s / FJ.g - FJ.groupby("legend").apply(lambda d: d.s.sum() / d.g.sum()).reindex(FJ.legend).values).values
wJ = FJ.g.values / (p0 * (1 - p0) * phi)
A = XJ.values.T * wJ
beta = np.linalg.solve(A @ XJ.values + np.eye(XJ.shape[1]) / (tau_card / 100) ** 2, A @ yJ)
jl = pd.Series(100 * beta, index=XJ.columns)
cs["joint_lift"] = (cs.card + " | " + cs.zone).map(jl)
print("corr joint vs stratified:", cs[["joint_lift", "lift_eb"]].corr().iloc[0, 1].round(3))

cols.insert(cols.index("lift_raw") + 1, "joint_lift")
cs[cols].round(3).to_csv(OUT / "card_scores.csv", index=False)

# per-card single lifts (residual method, full-record) for synergy calc
main = dc[dc.zone == "main"]
single_resid = cs[cs.zone == "main"].set_index("card").resid_lift


# ---------------------------------------------------------------- combos
FD = decks[decks.full]
M = main[main.deck_id.isin(FD.index)]
counts = M.card.value_counts()
pool = counts[counts >= MIN_PAIR_DECKS].index.tolist()
X = pd.crosstab(M.deck_id, M.card).reindex(index=FD.index, columns=pool, fill_value=0).clip(upper=1).values.astype(float)
g = FD.g.values
s = FD.s.values
r = s - g * FD.exp_wr.values
pl = decks.pct.reindex(FD.index).values  # placement of the same decks (full-record events are ranked)
legends_arr = FD.legend.values


def combo_rows(idx_lists):
    out = []
    for idx in idx_lists:
        m = X[:, list(idx)].all(axis=1)
        n = int(m.sum())
        G, S, R = g[m].sum(), s[m].sum(), r[m].sum()
        lc = pd.Series(legends_arr[m]).value_counts()
        names = [pool[i] for i in idx]
        out.append(dict(cards=" + ".join(names), size=len(idx), decks=n, games=G, raw_wr=100 * S / G,
                        adj_lift=100 * R / G, place=np.nanmean(pl[m]), legends=len(lc), top_legend=lc.index[0],
                        top_legend_share=100 * lc.iloc[0] / n,
                        mean_single_lift=float(np.mean([single_resid.get(c, np.nan) for c in names]))))
    return pd.DataFrame(out)


def finish(df):
    se = 100 * np.sqrt(p0 * (1 - p0) * phi / df.games)
    df["raw_wr_eb"], df["raw_wr_se"], _ = eb_shrink(df.raw_wr, se, 100 * p0)
    # Combo lifts overlap heavily, so their own method-of-moments spread collapses to ~0. Borrow the
    # single-card spread instead: a prior that combos vary about as much as individual cards do.
    w = tau_card ** 2 / (tau_card ** 2 + se ** 2)
    df["adj_lift_eb"], df["adj_lift_se"] = w * df.adj_lift, np.sqrt(w) * se
    df["own_tau"] = eb_shrink(df.adj_lift, se, 0.0)[2]
    df["synergy"] = df.adj_lift - df.mean_single_lift
    df["z"] = df.adj_lift / se
    from math import erfc, sqrt
    pv = np.array([erfc(abs(z) / sqrt(2)) for z in df.z])
    order = np.argsort(pv)
    q = np.empty_like(pv)
    q[order] = np.minimum.accumulate((pv[order] * len(pv) / np.arange(1, len(pv) + 1))[::-1])[::-1]
    df["bh_q"] = np.minimum(q, 1)
    df["cross_legend"] = df.top_legend_share <= 60
    return df.sort_values("raw_wr_eb", ascending=False)


pair_n = X.T @ X
pairs = [(i, j) for i, j in itertools.combinations(range(len(pool)), 2) if pair_n[i, j] >= MIN_PAIR_DECKS]
P = finish(combo_rows(pairs))
print(f"pool cards={len(pool)} pairs>= {MIN_PAIR_DECKS} decks: {len(P)}")

trios = []
for i, j in pairs:
    m = X[:, i] * X[:, j]
    tn = m @ X
    for k in range(j + 1, len(pool)):
        if tn[k] >= MIN_TRIO_DECKS:
            trios.append((i, j, k))
T = finish(combo_rows(trios))
pair_lift = dict(zip(P.cards, P.adj_lift))
T["best_subpair_lift"] = [max(pair_lift.get(" + ".join(sorted_pair), np.nan)
                              for sorted_pair in itertools.combinations(c.split(" + "), 2)) for c in T.cards]
T["third_card_gain"] = T.adj_lift - T.best_subpair_lift
print(f"trios>= {MIN_TRIO_DECKS} decks: {len(T)}")

ccols = ["cards", "size", "raw_wr_eb", "raw_wr", "adj_lift_eb", "adj_lift", "synergy", "place", "decks", "games",
         "legends", "top_legend", "top_legend_share", "cross_legend", "z", "bh_q", "mean_single_lift"]
P[ccols].round(3).to_csv(OUT / "card_pairs.csv", index=False)
T[ccols + ["best_subpair_lift", "third_card_gain"]].round(3).to_csv(OUT / "card_trios.csv", index=False)
json.dump(dict(full_record_decks=int(len(F)), games=float(F.g.sum()), field_wr=p0, phi=phi, tau_card=float(tau_card),
               tau_place=float(tau_pl), tau_legend=float(tau_leg), placement_sd=pl_sd, cards=int(len(cs)),
               pool=len(pool), pairs=len(P), trios=len(T), ranked_decks=int(decks.ranked.sum())),
          open(OUT / "run_meta.json", "w"), indent=1)
