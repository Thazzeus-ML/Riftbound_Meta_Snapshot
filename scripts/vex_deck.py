"""Vex, Gloomist deck analysis (Set 5 post-ban).

Same method as scripts/riven_deck.py, applied to Vex. Reads riftbound_meta.db plus the
earlier report CSVs and writes the tables behind "Vex deck build and sideboard.md":

  vex_cards.csv           every main/sideboard card seen in post-ban Vex lists, with
                          within-Vex WR/placement lifts, the legend-agnostic card score,
                          and a hierarchical (field-prior) posterior for Vex
  vex_copy_counts.csv     results by number of copies for every card in >= 20 Vex lists
  vex_battlefields_runes.csv  results by battlefield and by rune split
  vex_matchups.csv        riftools matchup cells, strength-adjusted EB estimate, meta share
  kennen_cards.csv        what post-ban Kennen lists play (main, sideboard, champion, battlefields)
  kennen_threats.csv      opposing cards that lower Kennen's expected WR (Calm/Chaos only)
  vex_vs_kennen_cards.csv Kennen cards whose presence lowers Vex's expected WR
  vex_deck.csv            the final 40-card main deck, sideboard, battlefields and runes
  vex_legality.json       the result of the legality checks (main deck and post-board deck)

The 45 decks from the singleton ("One of") event are excluded: every card there is a 1-of,
which would distort copy-count curves and with/without comparisons.

Usage: python scripts/vex_deck.py <project-files dir> <out dir>
"""
import json
import sqlite3
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import beta

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/project-files")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "out")
OUT.mkdir(parents=True, exist_ok=True)
con = sqlite3.connect(f"file:{SRC / 'riftbound_meta.db'}?mode=ro", uri=True)

# ---------------------------------------------------------------- card catalog
raw = json.loads(con.execute("select raw_payload from raw_snapshots where snapshot_id = 98").fetchone()[0])
cat = pd.DataFrame(raw["data"], columns=raw["names"])
for col in ("color", "type", "tags"):
    cat[col] = cat[col].apply(lambda x: "/".join(x) if isinstance(x, list) else x)
cat["effect"] = cat.effect.fillna("").str.replace("<br />", " ").str.replace(r"<[^>]+>", "", regex=True)
cat["dname"] = cat.name_normal.str.replace(" - ", ", ", regex=False)
cat = cat[~cat.name.str.contains(r"\(")].drop_duplicates("dname").set_index("dname")

# ---------------------------------------------------------------- Vex decks
POST = "Set 5 Post-Ban"
decks = pd.read_sql(
    "select d.*, t.event_name from decks d join tournaments t using(tournament_id) "
    "where t.format_tag = ?", con, params=(POST,))
decks = decks[~decks.event_name.str.contains("One of")].copy()  # singleton-format event
decks["full"] = decks.event_name.str.contains("Budapest|Manila")
decks["g"] = decks.wins + decks.losses + decks.draws
# event-centred placement percentile (all ranked post-ban decks, $10K excluded as in earlier reports)
rk = decks[decks.final_rank.notna() & ~decks.event_name.str.contains("10K|10k")].copy()
rk["n"] = rk.groupby("tournament_id").final_rank.transform("max")
rk["pct"] = 1 - (rk.final_rank - 1) / (rk.n - 1)
rk["pc"] = (rk.pct - rk.groupby("tournament_id").pct.transform("mean")) * 100
decks = decks.merge(rk[["deck_id", "pc"]], on="deck_id", how="left")
share = decks.legend_name.value_counts(normalize=True) * 100

rd = decks[decks.legend_name.str.startswith("Vex")].set_index("deck_id")
dc = pd.read_sql(
    "select dc.* from deck_cards dc join decks d using(deck_id) join tournaments t using(tournament_id) "
    "where d.legend_name like 'Vex%' and t.format_tag = ?", con, params=(POST,))
dc = dc[dc.deck_id.isin(rd.index)]
full = rd[rd.full]
VEX_WR = (full.wins + 0.5 * full.draws).sum() / full.g.sum()


def wr(x):
    g = x.g.sum()
    return (x.wins + 0.5 * x.draws).sum() / g if g else np.nan


def wr_se(a, b):
    """SE of a WR difference, treating decks as clusters (deck-level variance, game weights)."""
    def v(x):
        if x.g.sum() == 0:
            return np.nan
        p = (x.wins + 0.5 * x.draws) / x.g.where(x.g > 0)
        w = x.g / x.g.sum()
        m = (w * p).sum()
        # between-deck variance of a game-weighted mean, floor at binomial
        var_c = (w ** 2 * (p - m) ** 2).sum() * len(x) / max(len(x) - 1, 1)
        var_b = m * (1 - m) / x.g.sum()
        return max(var_c, var_b)
    return np.sqrt(v(a) + v(b)) * 100


scores = pd.read_csv(SRC / "reports/card_scores/card_scores.csv")
TAU_WR, TAU_PL = 3.0, 6.0          # spread of Vex-specific deviation around the field effect
PL_TO_WR = 1.828 / 3.592           # tau_card / tau_place from card_scores run_meta
MIN_SIDE = 5                       # need >= 5 decks with and without a card to use its Vex lift

rows = []
for (card, zone), g in dc[dc.zone.isin(["main", "sideboard"])].groupby(["card_name", "zone"]):
    ids = set(g.deck_id)
    w, wo = rd[rd.index.isin(ids)], rd[~rd.index.isin(ids)]
    fw, fwo = w[w.full], wo[wo.full]
    dwr = (wr(fw) - wr(fwo)) * 100 if len(fw) and len(fwo) else np.nan
    se = wr_se(fw, fwo) if len(fw) >= MIN_SIDE and len(fwo) >= MIN_SIDE else np.nan
    pw, pwo = w.pc.dropna(), wo.pc.dropna()
    dpl = pw.mean() - pwo.mean() if len(pw) and len(pwo) else np.nan
    se_pl = (np.sqrt(pw.var() / len(pw) + pwo.var() / len(pwo))
             if len(pw) >= MIN_SIDE and len(pwo) >= MIN_SIDE else np.nan)
    rows.append(dict(card=card, zone=zone, decks=len(ids), incl=len(ids) / len(rd) * 100,
                     avg_copies=g.quantity.mean(), decks_3x=int((g.quantity == 3).sum()),
                     wr_with=wr(fw) * 100 if len(fw) else np.nan, games_with=fw.g.sum(),
                     wr_without=wr(fwo) * 100 if len(fwo) else np.nan, games_without=fwo.g.sum(),
                     wr_lift=dwr, wr_se=se, place_lift=dpl, place_se=se_pl))
t = pd.DataFrame(rows).merge(
    scores[["card", "zone", "card_score", "confidence", "lift_eb", "place_eb", "decks", "legends"]]
    .rename(columns={"decks": "field_decks", "legends": "field_legends",
                     "lift_eb": "field_wr_lift", "place_eb": "field_place_lift"}),
    on=["card", "zone"], how="left")
t[["field_wr_lift", "field_place_lift"]] = t[["field_wr_lift", "field_place_lift"]].fillna(0.0)


def post(prior, tau, obs, se):
    ok = obs.notna() & se.notna() & (se > 0)
    out = prior.copy()
    k = tau ** 2 / (tau ** 2 + se[ok] ** 2)
    out[ok] = prior[ok] + k * (obs[ok] - prior[ok])
    return out


t["post_wr_lift"] = post(t.field_wr_lift, TAU_WR, t.wr_lift, t.wr_se)
t["post_place_lift"] = post(t.field_place_lift, TAU_PL, t.place_lift, t.place_se)
t["vex_score"] = 50 + (t.post_wr_lift + PL_TO_WR * t.post_place_lift) / 2
for col in ("color", "cost", "power", "might", "type", "supertype"):
    t[col] = t.card.map(cat[col])
t.sort_values(["zone", "decks"], ascending=[True, False]).round(3).to_csv(OUT / "vex_cards.csv", index=False)

# ---------------------------------------------------------------- copy counts
m = dc[dc.zone == "main"].pivot_table(index="deck_id", columns="card_name", values="quantity", aggfunc="sum")
m = m.reindex(rd.index).fillna(0)
crow = []
for card in m.columns[(m > 0).sum() >= 20]:
    for k in range(4):
        x = rd[(m[card] == k).values]
        if len(x) >= 3:
            crow.append(dict(card=card, copies=k, decks=len(x), wr=wr(x[x.full]) * 100 if x.full.any() else np.nan,
                             games=x[x.full].g.sum(), place=x.pc.mean()))
pd.DataFrame(crow).round(2).to_csv(OUT / "vex_copy_counts.csv", index=False)

# ---------------------------------------------------------------- matchups
cells = pd.read_csv(SRC / "reports/legend_snapshot_data/cells_eb.csv")
mu = cells[cells.a.str.startswith("Vex")].copy()
K = 120  # pseudo-games implied by the ~4.6 pp spread of real matchup effects
mu["post_a"], mu["post_b"] = mu.add_exp * K + mu.w, (1 - mu.add_exp) * K + mu.l
mu["p_below_45"] = beta.cdf(0.45, mu.post_a, mu.post_b)
mu["p_below_50"] = beta.cdf(0.50, mu.post_a, mu.post_b)
mu["meta_share"] = mu.b.map(share)
mu["expected_cost"] = mu.meta_share * (0.5 - mu.eb)  # match-win points lost per 100 rounds vs a coin flip
mu = mu.rename(columns={"b": "opponent", "add_exp": "strength_prior", "eb": "eb_wr"})
mu[["opponent", "w", "l", "n", "wr", "lo", "hi", "p", "strength_prior", "eb_wr", "resid_eb",
    "p_below_45", "p_below_50", "meta_share", "expected_cost"]].sort_values("wr").round(4).to_csv(
    OUT / "vex_matchups.csv", index=False)

# ---------------------------------------------------------------- battlefields and runes
brow = []
for zone in ("battlefield", "rune"):
    z = dc[dc.zone == zone]
    if zone == "rune":  # one row per Calm/Chaos split
        split = z.pivot_table(index="deck_id", columns="card_name", values="quantity", aggfunc="sum").fillna(0)
        groups = {f"{int(c)} Calm / {12 - int(c)} Chaos": split.index[split["Calm Rune"] == c]
                  for c in sorted(split["Calm Rune"].unique())}
    else:
        groups = {c: g.deck_id.unique() for c, g in z.groupby("card_name")}
    for name, ids in groups.items():
        x, xo = rd[rd.index.isin(ids)], rd[~rd.index.isin(ids)]
        fx, fxo = x[x.full], xo[xo.full]
        brow.append(dict(kind=zone, option=name, decks=len(x), wr=wr(fx) * 100 if len(fx) else np.nan,
                         games=fx.g.sum(), wr_lift=(wr(fx) - wr(fxo)) * 100 if len(fx) and len(fxo) else np.nan,
                         wr_se=wr_se(fx, fxo) if len(fx) >= MIN_SIDE and len(fxo) >= MIN_SIDE else np.nan,
                         place=x.pc.mean(), place_lift=x.pc.mean() - xo.pc.mean()))
bf_trio = dc[dc.zone == "battlefield"].groupby("deck_id").card_name.apply(lambda s: " + ".join(sorted(s)))
for trio, g in bf_trio.groupby(bf_trio):
    if len(g) >= 5:
        x = rd.loc[g.index]
        brow.append(dict(kind="battlefield_set", option=trio, decks=len(x),
                         wr=wr(x[x.full]) * 100 if x.full.any() else np.nan, games=x[x.full].g.sum(),
                         place=x.pc.mean()))
pd.DataFrame(brow).round(2).to_csv(OUT / "vex_battlefields_runes.csv", index=False)

# ---------------------------------------------------------------- the worst matchup: Kennen
OPP = "Kennen, Heart of the Tempest"
kd = pd.read_sql(
    "select dc.* from deck_cards dc join decks d using(deck_id) join tournaments t using(tournament_id) "
    "where d.legend_name = ? and t.format_tag = ?", con, params=(OPP, POST))
nk = kd.deck_id.nunique()
kc = kd.groupby(["zone", "card_name"]).agg(decks=("deck_id", "nunique"), avg_copies=("quantity", "mean")).reset_index()
kc["share"] = kc.decks / nk * 100
for col in ("color", "type", "cost", "power", "might", "effect"):
    kc[col] = kc.card_name.map(cat[col])
kc.sort_values(["zone", "decks"], ascending=[True, False]).round(2).to_csv(OUT / "kennen_cards.csv", index=False)

threats = pd.read_csv(SRC / "reports/legend_snapshot_data/card_threats.csv")
kt = threats[threats.legend == OPP].copy()
kt["color"] = kt.card.map(cat.color)
kt = kt[kt.color.isin(["Calm", "Chaos", "Calm/Chaos", "Colorless"])]
kt.sort_values("delta_eb").round(4).to_csv(OUT / "kennen_threats.csv", index=False)
vt = threats[threats.legend.str.startswith("Vex")].copy()
vt["kennen_share"] = vt.card.map(kc[kc.zone.isin(["main", "sideboard"])].groupby("card_name").decks.max() / nk * 100)
vt[vt.kennen_share >= 20].sort_values("delta_eb").round(4).to_csv(OUT / "vex_vs_kennen_cards.csv", index=False)

# ---------------------------------------------------------------- the deck
LEGEND = "Vex, Gloomist"
CHAMPION = "Vex, Apathetic"
MAIN = {  # 39 cards + the Chosen Champion = 40
    # units (19 + champion)
    "Steel Paws": 3, "Tornado Warrior": 3, "Bedeviling Stranger": 3, "Astral Heron": 3,
    "Evelynn, Entrancing": 3, "Pyke, Returned": 2, "Irelia, Fervent": 1, "Baron Nashor": 1,
    # spells (15)
    "Defy": 2, "Gust": 2, "Switcheroo": 2, "Rebuke": 2, "Twilight Shroud": 2,
    "Discipline": 1, "Back Off": 1, "Star-Crossed": 1, "Abandon": 1, "Battle Preparations": 1,
    # gear (5)
    "Boots of Swiftness": 2, "The Good Stuff": 2, "Edge of Night": 1,
}
SIDE = {  # all 10 aimed at Kennen
    "Vex, Apathetic": 2, "Not So Fast": 2, "An Offer You Can't Refuse": 1, "Tomb-Raider Barbara": 1,
    "Abandon": 1, "Defy": 1, "Twilight Shroud": 1, "Irelia, Fervent": 1,
}
SIDE_OUT = {  # 1-for-1 swaps against Kennen
    "Evelynn, Entrancing": 2, "Pyke, Returned": 2, "Baron Nashor": 1, "Discipline": 1,
    "Battle Preparations": 1, "Edge of Night": 1, "The Good Stuff": 1, "Switcheroo": 1,
}
BATTLEFIELDS = ["Bandle Scouts' Academy", "Startipped Peak", "Hunters' Circle"]
RUNES = {"Calm Rune": 5, "Chaos Rune": 7}

legend = cat.loc[LEGEND]
identity = set(legend.color.split("/"))
legend_tag = LEGEND.split(",")[0]


def check(main, side, label):
    errors = []
    total = sum(main.values()) + 1
    if total != 40:
        errors.append(f"{label}: main deck is {total} cards, must be exactly 40")
    if sum(side.values()) > 10:
        errors.append(f"{label}: sideboard over 10")
    combined = dict(main)
    combined[CHAMPION] = combined.get(CHAMPION, 0) + 1
    for k, v in side.items():
        combined[k] = combined.get(k, 0) + v
    sig = 0
    for name, q in combined.items():
        if name not in cat.index:
            errors.append(f"{label}: unknown card {name}")
            continue
        c = cat.loc[name]
        if q > 3:
            errors.append(f"{label}: {name}: {q} copies across deck + sideboard (max 3)")
        if str(c.banned) == "1":
            errors.append(f"{label}: {name} is banned")
        doms = set(str(c.color).split("/")) - {"Colorless"}
        if not doms <= identity:
            errors.append(f"{label}: {name} ({c.color}) is outside {legend.color}")
        if c.type not in ("Unit", "Spell", "Gear"):
            errors.append(f"{label}: {name} is a {c.type}, not a main-deck card")
        if c.supertype == "Signature":
            sig += q
            if legend_tag not in str(c.tags):
                errors.append(f"{label}: {name} is another champion's signature card")
    if sig > 3:
        errors.append(f"{label}: {sig} signature cards (max 3)")
    return errors, total, sig


errors, main_total, sig = check(MAIN, SIDE, "main")
if sum(RUNES.values()) != 12:
    errors.append("rune deck must be 12")
if len(set(BATTLEFIELDS)) != 3:
    errors.append("need 3 uniquely named battlefields")
ch = cat.loc[CHAMPION]
if ch.supertype != "Champion" or legend_tag not in str(ch.tags) or str(ch.banned) == "1":
    errors.append("chosen champion must be a legal Vex champion unit")
for b in BATTLEFIELDS:
    if cat.loc[b].type != "Battlefield" or str(cat.loc[b].banned) == "1":
        errors.append(f"{b} is not a legal battlefield")
# post-board deck against Kennen: swap SIDE in for SIDE_OUT, the rest goes to the sideboard
if sum(SIDE_OUT.values()) != sum(SIDE.values()):
    errors.append("sideboard plan is not 1-for-1")
post_main, post_side = dict(MAIN), {}
for k, v in SIDE_OUT.items():
    if post_main.get(k, 0) < v:
        errors.append(f"sideboard plan takes out {v} {k} but the deck has {post_main.get(k, 0)}")
    post_main[k] = post_main.get(k, 0) - v
    post_side[k] = v
for k, v in SIDE.items():
    post_main[k] = post_main.get(k, 0) + v
post_main = {k: v for k, v in post_main.items() if v}
e2, _, _ = check(post_main, post_side, "post-board vs Kennen")
errors += e2
(OUT / "vex_legality.json").write_text(json.dumps(
    {"main_deck": main_total, "sideboard": sum(SIDE.values()), "signature_cards": sig,
     "runes": sum(RUNES.values()), "battlefields": BATTLEFIELDS, "errors": errors}, indent=1))

out = [dict(zone="chosen_champion", card=CHAMPION, qty=1)]
out += [dict(zone="main", card=k, qty=v) for k, v in MAIN.items()]
out += [dict(zone="sideboard", card=k, qty=v) for k, v in SIDE.items()]
out += [dict(zone="side_out_vs_kennen", card=k, qty=v) for k, v in SIDE_OUT.items()]
out += [dict(zone="battlefield", card=b, qty=1) for b in BATTLEFIELDS]
out += [dict(zone="rune", card=k, qty=v) for k, v in RUNES.items()]
deck = pd.DataFrame(out)
for col in ("color", "cost", "power", "might", "type"):
    deck[col] = deck.card.map(cat[col])
deck.to_csv(OUT / "vex_deck.csv", index=False)
print("legality errors:", errors or "none")
print(f"Vex full-record WR {VEX_WR:.3f} on {full.g.sum()} games, {len(full)} full-record lists, {len(rd)} decks")
