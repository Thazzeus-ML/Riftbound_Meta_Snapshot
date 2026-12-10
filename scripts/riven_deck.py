"""Riven, The Exile deck analysis (Set 5 post-ban).

Reads riftbound_meta.db plus the earlier report CSVs and writes the tables behind
"Riven deck build and sideboard.md":

  riven_cards.csv        every main/sideboard card seen in post-ban Riven lists, with
                         within-Riven WR/placement lifts, the legend-agnostic card score,
                         and a hierarchical (field-prior) posterior for Riven
  riven_copy_counts.csv  results by number of copies for every card in >= 20 Riven lists
  riven_matchups.csv     riftools matchup cells, strength-adjusted EB estimate, meta share
  mordekaiser_threats.csv opposing cards that lower Mordekaiser's expected WR (Calm/Chaos only)
  riven_deck.csv         the final 40-card main deck, sideboard and battlefields
  riven_legality.json    the result of the legality checks

Usage: python scripts/riven_deck.py <project-files dir> <out dir>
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

# ---------------------------------------------------------------- Riven decks
POST = "Set 5 Post-Ban"
decks = pd.read_sql(
    "select d.*, t.event_name from decks d join tournaments t using(tournament_id) "
    "where t.format_tag = ?", con, params=(POST,))
decks["full"] = decks.event_name.str.contains("Budapest|Manila")
decks["g"] = decks.wins + decks.losses + decks.draws
# event-centred placement percentile (all ranked post-ban decks, $10K excluded as in earlier reports)
rk = decks[decks.final_rank.notna() & ~decks.event_name.str.contains("10K|10k")].copy()
rk["n"] = rk.groupby("tournament_id").final_rank.transform("max")
rk["pct"] = 1 - (rk.final_rank - 1) / (rk.n - 1)
rk["pc"] = (rk.pct - rk.groupby("tournament_id").pct.transform("mean")) * 100
decks = decks.merge(rk[["deck_id", "pc"]], on="deck_id", how="left")
share = decks.legend_name.value_counts(normalize=True) * 100

rd = decks[decks.legend_name.str.startswith("Riven")].set_index("deck_id")
dc = pd.read_sql(
    "select dc.* from deck_cards dc join decks d using(deck_id) join tournaments t using(tournament_id) "
    "where d.legend_name like 'Riven%' and t.format_tag = ?", con, params=(POST,))
full = rd[rd.full]
FIELD_RIVEN_WR = (full.wins + 0.5 * full.draws).sum() / full.g.sum()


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
TAU_WR, TAU_PL = 3.0, 6.0          # spread of Riven-specific deviation around the field effect
PL_TO_WR = 1.828 / 3.592           # tau_card / tau_place from card_scores run_meta
MIN_SIDE = 5                       # need >= 5 decks with and without a card to use its Riven lift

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
t["riven_score"] = 50 + (t.post_wr_lift + PL_TO_WR * t.post_place_lift) / 2
for col in ("color", "cost", "power", "might", "type", "supertype"):
    t[col] = t.card.map(cat[col])
t.sort_values(["zone", "decks"], ascending=[True, False]).round(3).to_csv(OUT / "riven_cards.csv", index=False)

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
pd.DataFrame(crow).round(2).to_csv(OUT / "riven_copy_counts.csv", index=False)

# ---------------------------------------------------------------- matchups
cells = pd.read_csv(SRC / "reports/legend_snapshot_data/cells_eb.csv")
mu = cells[cells.a.str.startswith("Riven")].copy()
K = 120  # pseudo-games implied by the ~4.6 pp spread of real matchup effects
mu["post_a"], mu["post_b"] = mu.add_exp * K + mu.w, (1 - mu.add_exp) * K + mu.l
mu["p_below_45"] = beta.cdf(0.45, mu.post_a, mu.post_b)
mu["p_below_50"] = beta.cdf(0.50, mu.post_a, mu.post_b)
mu["meta_share"] = mu.b.map(share)
mu["expected_cost"] = mu.meta_share * (0.5 - mu.eb)  # match-win points lost per 100 rounds vs a coin flip
mu = mu.rename(columns={"b": "opponent", "add_exp": "strength_prior", "eb": "eb_wr"})
mu[["opponent", "w", "l", "n", "wr", "lo", "hi", "p", "strength_prior", "eb_wr", "resid_eb",
    "p_below_45", "p_below_50", "meta_share", "expected_cost"]].sort_values("wr").round(4).to_csv(
    OUT / "riven_matchups.csv", index=False)

threats = pd.read_csv(SRC / "reports/legend_snapshot_data/card_threats.csv")
mt = threats[threats.legend.str.startswith("Mordekaiser")].copy()
mt["color"] = mt.card.map(cat.color)
mt = mt[mt.color.isin(["Calm", "Chaos", "Calm/Chaos", "Colorless"])]
mt.sort_values("delta_eb").round(4).to_csv(OUT / "mordekaiser_threats.csv", index=False)

# ---------------------------------------------------------------- the deck
CHAMPION = "Riven, Deserter"
MAIN = {  # 39 cards + the Chosen Champion = 40
    "Reckless Innovator": 3, "Bedeviling Stranger": 3, "Tideturner": 3, "Vex, Apathetic": 3,
    "Traveling Merchant": 2, "Astral Heron": 2, "Blitzcrank, Impassive": 1, "Irelia, Fervent": 1,
    "Defy": 3, "Discipline": 2, "Gust": 2, "Rebuke": 2, "Battle Preparations": 2,
    "Twilight Shroud": 2, "Switcheroo": 1, "Back Off": 1,
    "Blade of the Exile": 3, "The Good Stuff": 3,
}
SIDE = {
    "Twilight Shroud": 1, "Not So Fast": 2, "Hush": 1, "Decree of Focus": 2,
    "Star-Crossed": 1, "Akali, Silent": 1, "Vilemaw": 1, "Decree of Discord": 1,
}
BATTLEFIELDS = ["Hunters' Circle", "Rakelstake", "Forge of the Fluft"]
RUNES = {"Calm Rune": 6, "Chaos Rune": 6}

legend = cat.loc["Riven, The Exile"]
identity = set(legend.color.split("/"))
errors = []
main_total = sum(MAIN.values()) + 1
if main_total != 40:
    errors.append(f"main deck is {main_total} cards, must be exactly 40")
if sum(SIDE.values()) > 10:
    errors.append("sideboard over 10")
if sum(RUNES.values()) != 12:
    errors.append("rune deck must be 12")
if len(set(BATTLEFIELDS)) != 3:
    errors.append("need 3 uniquely named battlefields")
combined = dict(MAIN)
combined[CHAMPION] = combined.get(CHAMPION, 0) + 1
for k, v in SIDE.items():
    combined[k] = combined.get(k, 0) + v
sig = 0
for name, q in combined.items():
    if name not in cat.index:
        errors.append(f"unknown card {name}")
        continue
    c = cat.loc[name]
    if q > 3:
        errors.append(f"{name}: {q} copies across deck + sideboard (max 3)")
    if str(c.banned) == "1":
        errors.append(f"{name} is banned")
    doms = set(str(c.color).split("/")) - {"Colorless"}
    if not doms <= identity:
        errors.append(f"{name} ({c.color}) is outside Calm/Chaos")
    if c.supertype == "Signature":
        sig += q
        if "Riven" not in str(c.tags):
            errors.append(f"{name} is another champion's signature card")
if sig > 3:
    errors.append(f"{sig} signature cards (max 3)")
ch = cat.loc[CHAMPION]
if ch.supertype != "Champion" or "Riven" not in str(ch.tags):
    errors.append("chosen champion must be a Riven champion unit")
for b in BATTLEFIELDS:
    if cat.loc[b].type != "Battlefield" or str(cat.loc[b].banned) == "1":
        errors.append(f"{b} is not a legal battlefield")
(OUT / "riven_legality.json").write_text(json.dumps(
    {"main_deck": main_total, "sideboard": sum(SIDE.values()), "signature_cards": sig,
     "runes": sum(RUNES.values()), "battlefields": BATTLEFIELDS, "errors": errors}, indent=1))

out = [dict(zone="chosen_champion", card=CHAMPION, qty=1)]
out += [dict(zone="main", card=k, qty=v) for k, v in MAIN.items()]
out += [dict(zone="sideboard", card=k, qty=v) for k, v in SIDE.items()]
out += [dict(zone="battlefield", card=b, qty=1) for b in BATTLEFIELDS]
out += [dict(zone="rune", card=k, qty=v) for k, v in RUNES.items()]
deck = pd.DataFrame(out)
for col in ("color", "cost", "power", "might", "type"):
    deck[col] = deck.card.map(cat[col])
deck.to_csv(OUT / "riven_deck.csv", index=False)
print("legality errors:", errors or "none")
print(f"Riven full-record WR {FIELD_RIVEN_WR:.3f} on {full.g.sum()} games, {len(rd)} decks")
