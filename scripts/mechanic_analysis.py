"""Mechanic impact ranking, mechanic-vs-cost model and hidden gems (Set 5 post-ban).

Usage: python scripts/mechanic_analysis.py [db_path] [card_scores_csv] [out_dir]

1. Tag every card by mechanic from its rules text (scripts/mechanic_tags.py): bracketed keywords
   plus effect families (draw, removal, bounce, ramp, tokens ...). Reminder text in brackets is
   stripped first, so a card only gets a keyword it actually has.
2. Every post-ban deck gets a mechanic profile: the share of its 40 main-deck cards (main + chosen
   champion, copies counted) that carry each mechanic. Shares, not counts, so the one-of event's
   singleton lists compare fairly with normal lists.
3. Mechanic impact, legend-adjusted. Each deck's share and outcome are centred on its own legend's
   average, so a mechanic only gets credit when decks of the same legend that run more of it do
   better. Marginal slope (one mechanic at a time) and a joint ridge (all mechanics at once, plus
   curve controls) are both reported, per +4 cards (a playset, about 10% of the deck).
   Outcomes: win rate (Budapest + Manila, the only full records) and event-centred placement
   percentile (every ranked event except the $10K top-16 list). Estimates are EB-shrunk toward 0.
4. Cost model. Over every legal unit, spell and gear in the catalog (played or not), a robust
   ridge regression prices each mechanic in resources: total cost (energy + power) ~ type +
   might (units) + magnitudes (cards drawn, damage dealt, might given) + mechanic tags. A card's
   efficiency = predicted cost - actual cost (resources saved versus a typical card with the same
   stats and mechanics).
5. Expected value. A card-level ridge predicts each card's legend-adjusted WR lift (from
   card_scores.csv) from its mechanics, type and cost, so unplayed cards get a value too.
6. Hidden gems: legal cards played by few of the decks that could run them, ranked by a blend of
   cost efficiency, mechanic EV and (where it exists) observed shrunk card score.
"""
from __future__ import annotations

import html
import json
import re
import sqlite3
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from app.normalize import clean_display, norm_key  # noqa: E402
from mechanic_tags import FAMILY, RULES, equip_cost, magnitudes, tag  # noqa: E402

DB = Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/project-files/riftbound_meta.db")
CS = Path(sys.argv[2] if len(sys.argv) > 2 else "/mnt/project-files/reports/card_scores/card_scores.csv")
OUT = Path(sys.argv[3] if len(sys.argv) > 3 else "/mnt/project-files/reports/mechanics/")
OUT.mkdir(parents=True, exist_ok=True)

FULL_RECORD_EVENTS = {"Riftbound Showdown Budapest", "Riftbound Showdown Manila 2026"}
TOP_ONLY_EVENTS = {"$10K - Riftbound 1st Anniversary Tournament"}
PLAYSET = 4 / 40  # effects are reported per +4 cards of a 40-card main deck
RNG = np.random.default_rng(7)
B = 300  # bootstrap reps for the joint model

# ---------------------------------------------------------------- catalog
con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
row = con.execute("select raw_payload from raw_snapshots where endpoint_url like '%getcards%part=cards%' "
                  "order by scraped_at desc, snapshot_id desc limit 1").fetchone()
raw = json.loads(row[0])
cat = pd.DataFrame(raw["data"], columns=raw["names"])
cat["key"] = cat.name.map(norm_key)
cat = cat.sort_values("promo").drop_duplicates("key")


def strip_text(e):
    e = html.unescape(e if isinstance(e, str) else "")
    e = re.sub(r"<li>", " ", e)
    e = re.sub(r"<[^>]+>", " | ", e)
    e = re.sub(r"\([^()]*\)", "", e)  # reminder text
    return re.sub(r"\s+", " ", e).strip()


first = lambda v: (v[0] if isinstance(v, (list, np.ndarray)) and len(v) else None)  # noqa: E731
cat["text"] = cat.effect.map(strip_text)
cat["type"] = cat.type.map(first)
cat["domains"] = cat.color.map(lambda v: sorted(v) if isinstance(v, list) else [])
cat["energy"] = pd.to_numeric(cat.cost, errors="coerce")
cat["power_cost"] = pd.to_numeric(cat.power, errors="coerce").fillna(0)
cat["might_n"] = pd.to_numeric(cat.might, errors="coerce")
cat["banned"] = cat.banned.astype(str) == "1"
cat["card"] = cat.name.map(clean_display)
cat["tags_list"] = cat.text.map(tag)
mags = pd.DataFrame([magnitudes(t) for t in cat.text], index=cat.index)
cat = pd.concat([cat, mags], axis=1)
TAGS = [t for t, _, _ in RULES]
for t in TAGS:
    cat[t] = cat.tags_list.map(lambda ts, t=t: t in ts).astype(float)
legends = cat[cat.type == "Legend"].set_index("key")
cat = cat.set_index("key")

# ---------------------------------------------------------------- decks
decks = pd.read_sql(
    "select d.deck_id,d.tournament_id,d.legend_name,d.final_rank,d.wins,d.losses,d.draws,d.made_top_cut,"
    "t.event_name,t.player_count from decks d join tournaments t using(tournament_id) "
    "where t.format_tag='Set 5 Post-Ban'", con)
dc = pd.read_sql("select * from deck_cards", con)
con.close()
dc = dc[dc.deck_id.isin(decks.deck_id)].copy()
dc["key"] = dc.card_name.map(norm_key)
dc["zone"] = dc.zone.replace({"chosen_champion": "champion"})
decks["legend"] = decks.legend_name.map(clean_display)
decks["lkey"] = decks.legend_name.map(norm_key)
decks["g"] = decks.wins + decks.losses + decks.draws
decks["s"] = decks.wins + 0.5 * decks.draws
decks["full"] = decks.event_name.isin(FULL_RECORD_EVENTS) & (decks.g > 0)
decks["ranked"] = ~decks.event_name.isin(TOP_ONLY_EVENTS) & decks.final_rank.notna() & (decks.player_count > 1)
decks["pct"] = np.where(decks.ranked, 1 - (decks.final_rank - 1) / (decks.player_count - 1), np.nan)
decks["pct"] = 100 * (decks.pct - decks.groupby("tournament_id").pct.transform("mean"))
decks = decks.set_index("deck_id")

main = dc[dc.zone.isin(["main", "champion"])].merge(
    cat[TAGS + ["energy", "power_cost", "type", "might_n"]], left_on="key", right_index=True, how="left")
unmatched = main[main.energy.isna() & main["Reaction"].isna()].card_name.unique()
main[TAGS] = main[TAGS].fillna(0)
q = main.quantity
tot = q.groupby(main.deck_id).sum()
share = main[TAGS].mul(q, axis=0).groupby(main.deck_id).sum().div(tot, axis=0)
ctrl = pd.DataFrame({
    "avg_cost": (main.energy.fillna(0) + main.power_cost.fillna(0)).mul(q).groupby(main.deck_id).sum() / tot,
    "unit_share": (main.type == "Unit").astype(float).mul(q).groupby(main.deck_id).sum() / tot,
    "spell_share": (main.type == "Spell").astype(float).mul(q).groupby(main.deck_id).sum() / tot,
})
share = share.reindex(decks.index).fillna(0)
ctrl = ctrl.reindex(decks.index).fillna(ctrl.mean())
print(f"decks={len(decks)} unmatched card names={len(unmatched)}")


# ---------------------------------------------------------------- helpers
def eb_shrink(est, se, prior=0.0, ok=None):
    est, se = np.asarray(est, float), np.asarray(se, float)
    m = np.isfinite(est) & np.isfinite(se) & (se > 0)
    if ok is not None:
        m &= np.asarray(ok)
    tau2 = max(np.average((est[m] - prior) ** 2) - np.average(se[m] ** 2), 1e-6)
    w = tau2 / (tau2 + se ** 2)
    return prior + w * (est - prior), np.sqrt(w) * se, np.sqrt(tau2)


def demean(X: pd.DataFrame, w: pd.Series, grp: pd.Series) -> pd.DataFrame:
    Xw = X.mul(w, axis=0)
    mu = Xw.groupby(grp).transform("sum").div(w.groupby(grp).transform("sum"), axis=0)
    return X - mu


def bh(p):
    p = np.asarray(p, float)
    o = np.argsort(p)
    q = np.empty_like(p)
    q[o] = np.minimum.accumulate((p[o] * len(p) / np.arange(1, len(p) + 1))[::-1])[::-1]
    return np.minimum(q, 1)


from math import erfc, sqrt  # noqa: E402

pval = np.vectorize(lambda z: erfc(abs(z) / sqrt(2)))

# ---------------------------------------------------------------- outcome frames
F = decks[decks.full]
p0 = F.s.sum() / F.g.sum()
yF = F.s / F.g
wF = F.g.astype(float)
R = decks[decks.ranked]
yR = R.pct
wR = pd.Series(1.0, index=R.index)

XF = demean(pd.concat([share.loc[F.index], ctrl.loc[F.index]], axis=1), wF, F.legend)
XR = demean(pd.concat([share.loc[R.index], ctrl.loc[R.index]], axis=1), wR, R.legend)
yFt = demean(yF.to_frame("y"), wF, F.legend).y * 100
yRt = demean(yR.to_frame("y"), wR, R.legend).y
pl_sd = float(np.sqrt(np.average(yRt ** 2)))
FEAT = TAGS + list(ctrl.columns)


def marginal(Xt, yt, w):
    out = {}
    for c in Xt.columns:
        x = Xt[c].values
        sxx = np.sum(w * x * x)
        if sxx < 1e-9:
            out[c] = (np.nan, np.nan)
            continue
        b = np.sum(w * x * yt) / sxx
        e = yt - b * x
        se = np.sqrt(np.sum((w * x * e) ** 2)) / sxx
        out[c] = (b, se)
    return pd.DataFrame(out, index=["b", "se"]).T


mF = marginal(XF, yFt.values, wF.values)
mR = marginal(XR, yRt.values, wR.values)


def ridge_fit(Xt, yt, w, lam):
    sd = np.sqrt(np.average(Xt ** 2, axis=0, weights=w))
    sd[sd < 1e-9] = 1
    Z = Xt / sd
    A = (Z * w[:, None]).T @ Z + lam * np.eye(Z.shape[1])
    beta = np.linalg.solve(A, (Z * w[:, None]).T @ yt)
    return beta / sd, Z, A


def gcv_lambda(Xt, yt, w):
    best = None
    for lam in np.logspace(0, 5, 26) * w.mean():
        beta, Z, A = ridge_fit(Xt, yt, w, lam)
        H = np.trace(np.linalg.solve(A, (Z * w[:, None]).T @ Z))
        r = yt - Xt @ beta
        g = np.sum(w * r ** 2) / (1 - H / len(yt)) ** 2
        if best is None or g < best[0]:
            best = (g, lam)
    return best[1]


def joint(Xt, yt, w):
    Xa, ya, wa = Xt.values, yt.values, w.values
    lam = gcv_lambda(Xa, ya, wa)
    beta, _, _ = ridge_fit(Xa, ya, wa, lam)
    boots = np.empty((B, Xa.shape[1]))
    n = len(ya)
    for b in range(B):
        i = RNG.integers(0, n, n)
        boots[b], _, _ = ridge_fit(Xa[i], ya[i], wa[i], lam)
    return pd.DataFrame({"b": beta, "se": boots.std(axis=0)}, index=Xt.columns), lam


jF, lamF = joint(XF, yFt, wF)
jR, lamR = joint(XR, yRt, wR)
print(f"ridge lambda WR={lamF:.0f} placement={lamR:.0f}")

# ---------------------------------------------------------------- mechanic table
usage = []
for t in TAGS:
    sh = share[t]
    has = sh > 0
    leg_use = decks[has].legend.value_counts()
    usage.append(dict(mechanic=t, family=FAMILY[t], decks_using=int(has.sum()), pct_decks=100 * has.mean(),
                      avg_cards_when_used=40 * sh[has].mean() if has.any() else 0.0,
                      legends_using=int(leg_use.size), top_legend=leg_use.index[0] if leg_use.size else "",
                      top_legend_share=100 * leg_use.iloc[0] / has.sum() if has.any() else np.nan,
                      within_legend_sd_cards=40 * float(np.sqrt(np.average(XF[t] ** 2, weights=wF))),
                      cards_in_pool=int(cat.loc[~cat.banned & cat.type.isin(["Unit", "Spell", "Gear"]), t].sum())))
mech = pd.DataFrame(usage).set_index("mechanic")

# which cards carry each mechanic, and does the effect survive dropping the most-played one?
deck_use = main.groupby("key").deck_id.nunique()
top_cards, wo_top_wr, wo_top_pl, top_share = {}, {}, {}, {}
for t in TAGS:
    carriers = [k for k in deck_use.sort_values(ascending=False).index if k in cat.index and cat.at[k, t] == 1]
    top_cards[t] = ", ".join(cat.at[k, "card"] for k in carriers[:4])
    if not carriers:
        wo_top_wr[t] = wo_top_pl[t] = top_share[t] = np.nan
        continue
    sub = main[(main[t] == 1)]
    top_share[t] = 100 * sub.loc[sub.key == carriers[0], "quantity"].sum() / sub.quantity.sum()
    alt = sub[sub.key != carriers[0]]
    sh2 = (alt.quantity.groupby(alt.deck_id).sum() / tot).reindex(decks.index).fillna(0)
    xF = demean(sh2.loc[F.index].to_frame("x"), wF, F.legend).x.to_frame(t)
    xR = demean(sh2.loc[R.index].to_frame("x"), wR, R.legend).x.to_frame(t)
    wo_top_wr[t] = marginal(xF, yFt.values, wF.values).b.iloc[0] * PLAYSET
    wo_top_pl[t] = marginal(xR, yRt.values, wR.values).b.iloc[0] * PLAYSET
mech["top_cards"] = pd.Series(top_cards)
mech["top_card_share_of_copies"] = pd.Series(top_share)
mech["wr_marg_without_top_card"] = pd.Series(wo_top_wr)
mech["place_marg_without_top_card"] = pd.Series(wo_top_pl)
scale = PLAYSET
mech["wr_marg_raw"] = mF.b * scale
mech["wr_marg_se"] = mF.se * scale
mech["place_marg_raw"] = mR.b * scale
mech["place_marg_se"] = mR.se * scale
okF = mech.within_legend_sd_cards >= 0.5
mech["wr_marg_eb"], mech["wr_marg_eb_se"], tau_wr = eb_shrink(mech.wr_marg_raw, mech.wr_marg_se, ok=okF)
mech["place_marg_eb"], mech["place_marg_eb_se"], tau_pl = eb_shrink(mech.place_marg_raw, mech.place_marg_se, ok=okF)
mech["wr_joint"] = jF.b.reindex(mech.index) * scale
mech["wr_joint_se"] = jF.se.reindex(mech.index) * scale
mech["place_joint"] = jR.b.reindex(mech.index) * scale
mech["place_joint_se"] = jR.se.reindex(mech.index) * scale
ratio = tau_wr / tau_pl if tau_pl > 1e-3 else 0.0
mech["impact_score"] = 0.5 * (mech.wr_marg_eb + mech.place_marg_eb * ratio)
# joint estimates are also EB-shrunk with their bootstrap SE: low-contrast mechanics get big ridge slopes otherwise
mech["wr_joint_eb"], _, _ = eb_shrink(mech.wr_joint, mech.wr_joint_se, ok=okF)
mech["place_joint_eb"], _, _ = eb_shrink(mech.place_joint, mech.place_joint_se, ok=okF)
mech.loc[~okF, ["wr_joint_eb", "place_joint_eb"]] = 0.0  # under half a card of within-legend spread: no read
mech["impact_joint"] = 0.5 * (mech.wr_joint_eb + mech.place_joint_eb * ratio)
mech["contrast"] = np.select([mech.within_legend_sd_cards >= 1.0, okF], ["Good", "Thin"], "Too little to read")
mech["wr_marg_z"] = mech.wr_marg_raw / mech.wr_marg_se
mech["wr_marg_q"] = np.nan
fin = mech.wr_marg_z.notna()
mech.loc[fin, "wr_marg_q"] = bh(pval(mech.wr_marg_z[fin]))
mech["place_marg_q"] = np.nan
zpl = mech.place_marg_raw / mech.place_marg_se
mech.loc[zpl.notna(), "place_marg_q"] = bh(pval(zpl[zpl.notna()]))
mech["agree_marg_joint"] = np.sign(mech.impact_score) == np.sign(mech.impact_joint)
print(f"mechanic tau WR={tau_wr:.2f} placement={tau_pl:.2f}")

# curve controls (joint model) for the report
controls = pd.DataFrame({
    "wr_per_unit": jF.b.reindex(ctrl.columns), "wr_se": jF.se.reindex(ctrl.columns),
    "place_per_unit": jR.b.reindex(ctrl.columns), "place_se": jR.se.reindex(ctrl.columns)})

# ---------------------------------------------------------------- cost model (all legal cards)
pool = cat[~cat.banned & cat.type.isin(["Unit", "Spell", "Gear"]) & cat.energy.notna()
           & (cat.supertype.astype(str) != "Token")].copy()
pool["equip_cost"] = pool.text.map(equip_cost)
pool["total_cost"] = pool.energy + pool.power_cost + pool.equip_cost
is_unit = (pool.type == "Unit").astype(float)
COST_TAGS = [t for t in TAGS if t != "No ability (vanilla)" and pool[t].sum() >= 3]
MAG = ["draw_n", "damage_n", "pump_n", "debuff_n", "assault_n", "shield_n", "deflect_n", "equip_might"]
Xc = pd.concat([
    pd.DataFrame({"is_spell": (pool.type == "Spell").astype(float), "is_gear": (pool.type == "Gear").astype(float),
                  "unit_might": is_unit * pool.might_n.fillna(0),
                  "champion": (pool.supertype.astype(str) == "Champion").astype(float),
                  "signature": (pool.supertype.astype(str) == "Signature").astype(float),
                  "dual_domain": (pool.domains.map(len) >= 2).astype(float)}),
    pool[MAG].clip(upper=8), pool[COST_TAGS]], axis=1)
yc = pool.total_cost.values
Xa = np.column_stack([np.ones(len(Xc)), Xc.values])
pen = np.r_[0, 0, 0, 0, 0.5, 0.5, 2.0, np.full(len(MAG), 1.0), np.full(len(COST_TAGS), 2.0)]  # ridge on tag prices
w = np.ones(len(yc))
for _ in range(50):  # Huber IRLS: a few one-off design outliers should not set the price of a mechanic
    A = (Xa * w[:, None]).T @ Xa + np.diag(pen)
    beta = np.linalg.solve(A, (Xa * w[:, None]).T @ yc)
    r = yc - Xa @ beta
    s = 1.4826 * np.median(np.abs(r - np.median(r)))
    k = 1.345 * s
    w_new = np.where(np.abs(r) <= k, 1.0, k / np.abs(r))
    if np.max(np.abs(w_new - w)) < 1e-6:
        break
    w = w_new
cost_coef = pd.Series(beta, index=["intercept"] + list(Xc.columns))
# bootstrap SE for prices
bc = np.empty((200, len(beta)))
for b in range(200):
    i = RNG.integers(0, len(yc), len(yc))
    A = (Xa[i] * w[i, None]).T @ Xa[i] + np.diag(pen)
    bc[b] = np.linalg.solve(A, (Xa[i] * w[i, None]).T @ yc[i])
cost_se = pd.Series(bc.std(axis=0), index=cost_coef.index)
pool["pred_cost"] = Xa @ beta
pool["efficiency"] = pool.pred_cost - pool.total_cost
r2 = 1 - np.sum(w * (yc - pool.pred_cost) ** 2) / np.sum(w * (yc - np.average(yc, weights=w)) ** 2)
mae = float(np.median(np.abs(yc - pool.pred_cost)))
print(f"cost model: cards={len(pool)} weighted R2={r2:.2f} median abs err={mae:.2f}")
mech["price_resources"] = cost_coef.reindex(mech.index)
mech["price_se"] = cost_se.reindex(mech.index)
MAG_OF = {"Card draw": "draw_n", "Direct damage": "damage_n", "Pump (this turn)": "pump_n", "Debuff": "debuff_n",
          "Assault": "assault_n", "Shield": "shield_n", "Deflect": "deflect_n", "Equip": "equip_might",
          "Static might boost": "equip_might"}
typ = {}
for t in COST_TAGS:
    has = pool[t] == 1
    v = cost_coef[t]
    if t in MAG_OF:
        v += cost_coef[MAG_OF[t]] * pool.loc[has, MAG_OF[t]].clip(upper=8).mean()
    typ[t] = v
mech["typical_price"] = pd.Series(typ)
mech["impact_per_resource"] = np.where(mech.typical_price > 0.25, mech.impact_score / mech.typical_price, np.nan)

# ---------------------------------------------------------------- card-level EV model
cs = pd.read_csv(CS)
cs["key"] = cs.card.map(norm_key)
cs_main = cs[cs.zone.isin(["main", "champion"])].sort_values("lift_games_eff", ascending=False).drop_duplicates("key")
cs_side = cs[cs.zone == "sideboard"].drop_duplicates("key")
tr = cs_main.loc[cs_main.lift_games_eff >= 30, ["key", "card", "lift_raw", "lift_games_eff"]].merge(pool[COST_TAGS + ["type", "total_cost"]], left_on="key",
                                                 right_index=True)
se_l = 100 * np.sqrt(p0 * (1 - p0) / tr.lift_games_eff)
_, _, tau_card = eb_shrink(tr.lift_raw, se_l)
wt = 1 / (se_l ** 2 + tau_card ** 2)
EV_FEAT = COST_TAGS
Xe = np.column_stack([np.ones(len(tr)), (tr.type == "Spell"), (tr.type == "Gear"), tr.total_cost.clip(upper=10),
                      tr[EV_FEAT].values]).astype(float)
ye = tr.lift_raw.values
lam_ev = 0.0
best = None
for lam in np.logspace(-1, 3, 21) * wt.mean() * 10:  # leave-one-out CV on the tag penalty
    P = np.diag(np.r_[0, 0, 0, 0, np.full(len(EV_FEAT), lam)])
    A = (Xe * wt.values[:, None]).T @ Xe + P
    Hm = Xe @ np.linalg.solve(A, (Xe * wt.values[:, None]).T)
    bv = np.linalg.solve(A, (Xe * wt.values[:, None]).T @ ye)
    loo = (ye - Xe @ bv) / (1 - np.diag(Hm))
    err = np.average(loo ** 2, weights=wt)
    if best is None or err < best[0]:
        best = (err, lam, bv)
_, lam_ev, bev = best
null_err = np.average((ye - np.average(ye, weights=wt)) ** 2, weights=wt)
ev_r2_loo = 1 - best[0] / null_err
ev_coef = pd.Series(bev, index=["intercept", "is_spell", "is_gear", "total_cost"] + EV_FEAT)
mech["card_level_ev"] = ev_coef.reindex(mech.index)
print(f"EV model: cards={len(tr)} LOO R2={ev_r2_loo:.3f} card tau={tau_card:.2f}")
Xp = np.column_stack([np.ones(len(pool)), (pool.type == "Spell"), (pool.type == "Gear"),
                      pool.total_cost.clip(upper=10), pool[EV_FEAT].values]).astype(float)
pool["card_model_ev"] = Xp @ bev  # kept for transparency; it has no out-of-sample skill (see run_meta)
# Mechanic EV used for gems: sum of the legend-adjusted joint deck-level impacts of the card's mechanics
# (WR-point equivalents per playset). Joint, so correlated mechanics are not double counted.
ev_tags = [t for t in EV_FEAT if FAMILY[t] not in ("drawback", "stat")]
imp = mech.impact_joint.reindex(ev_tags).fillna(0)
pool["mech_ev"] = pool[ev_tags].values @ imp.values
pool["mech_ev"] -= pool.mech_ev.mean()

# ---------------------------------------------------------------- play rates and eligibility
leg_dom = {k: set(v) for k, v in zip(legends.index, legends.domains)}
leg_tags = {k: set(v) if isinstance(v, list) else set() for k, v in zip(legends.index, legends.tags)}
deck_dom = decks.lkey.map(leg_dom)
deck_champ = decks.lkey.map(leg_tags)
dom_combo = decks.groupby("lkey").size()


def eligible_decks(card):
    doms = set(card.domains) - {"Colorless"}
    ok = deck_dom.map(lambda d: isinstance(d, set) and doms <= d)
    if str(card.supertype) == "Signature":
        ctag = set(card.tags) if isinstance(card.tags, list) else set()
        ok &= deck_champ.map(lambda t: bool(ctag & t))
    return ok


present_main = dc[dc.zone.isin(["main", "champion"])].groupby("key").deck_id.apply(set)
present_side = dc[dc.zone == "sideboard"].groupby("key").deck_id.apply(set)
rows = []
for k, c in pool.iterrows():
    el = eligible_decks(c)
    n_el = int(el.sum())
    pm = present_main.get(k, set())
    ps = present_side.get(k, set())
    rows.append(dict(key=k, eligible_decks=n_el, eligible_legends=int(decks[el].legend.nunique()),
                     main_decks=len(pm), side_decks=len(ps),
                     main_rate_eligible=100 * len(pm) / n_el if n_el else np.nan,
                     any_rate_eligible=100 * len(pm | ps) / n_el if n_el else np.nan))
pr = pd.DataFrame(rows).set_index("key")
pool = pool.join(pr)
pool = pool.join(cs_main.set_index("key")[["card_score", "confidence", "lift_eb", "place_eb", "raw_wr"]]
                 .rename(columns=lambda c: "main_" + c))
pool = pool.join(cs_side.set_index("key")[["card_score", "confidence"]].rename(columns=lambda c: "side_" + c))

# observed evidence: best of main/sideboard shrunk score where scorable, else 0
obs_m = np.where(pool.main_confidence.fillna("Not").str.startswith("Not"), np.nan, pool.main_card_score - 50)
obs_s = np.where(pool.side_confidence.fillna("Not").str.startswith("Not"), np.nan, pool.side_card_score - 50)
pool["observed_lift"] = np.fmax(obs_m, obs_s)
pool["observed_lift"] = pool.observed_lift.where(np.isfinite(pool.observed_lift))


def z(s):
    s = pd.Series(s, index=pool.index, dtype=float)
    return (s - s.mean()) / s.std()


pool["eff_z"] = z(pool.efficiency.clip(-3, 3))
pool["ev_z"] = z(pool.mech_ev)
pool["obs_z"] = (pool.observed_lift.fillna(0) / pool.observed_lift.std()).clip(-3, 3)
pool["value_score"] = 0.4 * pool.eff_z + 0.4 * pool.ev_z + 0.2 * pool.obs_z
pool["value_pctile"] = 100 * pool.value_score.rank(pct=True)
pool["underplayed"] = ((pool.eligible_decks >= 50) & (pool.any_rate_eligible < 10) & (pool.value_pctile >= 80)
                      & ~(pool.observed_lift < -0.5))  # cards the results already argue against are not gems
pool["gem_tier"] = np.select(
    [pool.underplayed & (pool.observed_lift > 0.5),
     pool.underplayed & (pool.main_decks + pool.side_decks == 0),
     pool.underplayed],
    ["Underplayed, positive results", "Unplayed post-ban", "Rarely played"], default="")


def why(c):
    bits = []
    if c.efficiency >= 0.75:
        bits.append(f"{c.efficiency:+.1f} resources vs its stat line")
    good = [t for t in COST_TAGS if c[t] and mech.impact_joint.get(t, 0) > 0.5]
    if good:
        bits.append("carries " + ", ".join(good[:3]))
    if pd.notna(c.observed_lift) and c.observed_lift > 0.5:
        bits.append(f"observed score {50 + c.observed_lift:.1f}")
    return "; ".join(bits)


pool["why"] = pool.apply(why, axis=1)
pool["mechanics"] = pool.tags_list.map(lambda ts: ", ".join(ts))
pool["domains_s"] = pool.domains.map("/".join)

# ---------------------------------------------------------------- write
mech = mech.sort_values("impact_score", ascending=False)
mech["rank"] = np.arange(1, len(mech) + 1)
mech.reset_index().to_csv(OUT / "mechanic_impact.csv", index=False, float_format="%.4g")
controls.to_csv(OUT / "curve_controls.csv", float_format="%.4g")
card_cols = ["card", "type", "supertype", "domains_s", "set_name", "rarity", "energy", "power_cost", "equip_cost", "total_cost",
             "might_n", "mechanics", "pred_cost", "efficiency", "mech_ev", "card_model_ev", "observed_lift", "value_score",
             "value_pctile", "eligible_decks", "eligible_legends", "main_decks", "side_decks", "main_rate_eligible",
             "any_rate_eligible", "main_card_score", "main_confidence", "side_card_score", "side_confidence",
             "gem_tier", "why", "text"]
pool.sort_values("value_score", ascending=False)[card_cols].rename(
    columns={"domains_s": "domains", "might_n": "might"}).to_csv(OUT / "card_value.csv", index=False,
                                                                float_format="%.3g")
gems = pool[pool.gem_tier != ""].sort_values("value_score", ascending=False)
gems[card_cols].rename(columns={"domains_s": "domains", "might_n": "might"}).to_csv(
    OUT / "hidden_gems.csv", index=False, float_format="%.3g")
deck_out = decks[["legend", "event_name", "final_rank", "player_count", "wins", "losses", "draws", "pct"]].join(
    (share * 40).round(2)).join(ctrl.round(3))
deck_out.to_csv(OUT / "deck_mechanic_profiles.csv", float_format="%.4g")
cost_tab = pd.DataFrame({"price": cost_coef, "se": cost_se})
cost_tab.to_csv(OUT / "cost_model_coefficients.csv", float_format="%.4g")
json.dump(dict(decks=len(decks), full_record_decks=int(decks.full.sum()), ranked_decks=int(decks.ranked.sum()),
               field_wr=p0, tau_wr=tau_wr, tau_place=tau_pl, ridge_lambda_wr=lamF, ridge_lambda_place=lamR,
               cost_cards=len(pool), cost_r2=r2, cost_median_abs_err=mae, ev_cards=len(tr), ev_loo_r2=ev_r2_loo,
               ev_lambda=lam_ev, mechanics=len(TAGS), gems=len(gems), unmatched_names=list(map(str, unmatched))),
          open(OUT / "run_meta.json", "w"), indent=1, default=float)
print(f"wrote {OUT}  gems={len(gems)}")
