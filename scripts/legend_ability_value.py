"""Value each legend's ability per turn in resources (energy + power) and compare with legend results.

Usage: python scripts/legend_ability_value.py [db_path] [out_dir]

Legend abilities are one-of-a-kind, so they are valued by hand using the prices from the
energy/power cost model (scripts/mechanic_value.py) wherever the model has one, and a stated
judgment price where it does not. For each legend:

    net per use   = effect value - activation cost   (resources)
    uses per turn = how often the trigger or activation is realistically available (0-1.5),
                    a stated judgment based on the trigger condition
    value per turn = net per use x uses per turn

Prices (resources; "model" = from the cost model, "rule" = exact by the rules, "judgment" = mine):
    1 energy or 1 power added, 1 rune readied ......... 1.00  rule
    restricted to some card types / showdowns ......... x0.75 / x0.60  judgment
    channel 1 rune (permanent ramp) .................... 1.00  judgment (conservative)
    draw 1 ............................................. 0.48  model (draw_n)
    discard 1 then draw 1 (loot) ....................... 0.20  judgment (Card selection ~0)
    discard 1 as a cost ................................ 0.48  model (a card)
    1 Might on a unit or token ......................... 1.04  model
    Temporary token .................................... x0.60  judgment
    +1 Might this turn ................................. 0.19  model (pump_n)
    +N Assault this turn ............................... 0.19/pt judgment (like a pump while attacking)
    permanent buff (+1 Might) .......................... 1.00  judgment
    ready a unit ....................................... 1.00  judgment (the model prices Ready ~0)
    Gold gear token .................................... 1.00  rule (one energy later)
    1 XP ............................................... 0.30  judgment
"""
from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.normalize import clean_display  # noqa: E402

DB = Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/project-files/riftbound_meta.db")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "/mnt/project-files/reports/mechanics/")

# legend, ability summary, effect value per use, cost per use, uses per turn, how priced, note
L = [
 ("Vex, Gloomist", "Hold: exhaust to draw 1", 0.48, 0, 0.6, "model", ""),
 ("Evelynn, Agony's Embrace", "Once a turn, card from face down: draw 1 (loot off-turn)", 0.34, 0, 0.7, "model", ""),
 ("Diana, Scorn of the Moon", "Exhaust: add 1 energy, showdowns only", 0.60, 0, 0.8, "rule", ""),
 ("Nasus, Curator of the Sands", "Play a 7+ cost thing: ready 2 runes", 2.00, 0, 0.3, "rule", "needs 7+ cost cards"),
 ("Lillia, Bashful Bloom", "4E (−1 per Temporary unit), exhaust: ready 3-Might Temporary Sprite", 1.87, 2.5, 0.5, "mixed",
  "token-synergy payoff the rate model can't see"),
 ("LeBlanc, Deceiver", "Conquer/hold, discard 1: ready Temporary copy of a unit there", 2.50, 0.48, 0.6, "mixed",
  "copy assumed ~4 Might"),
 ("Kai'Sa, Daughter of the Void", "Exhaust: add 1 power, spells only", 0.75, 0, 0.9, "rule", ""),
 ("Rengar, Pridestalker", "Play a unit: a unit gets +1 Might this turn", 0.19, 0, 1.5, "model", ""),
 ("Master Yi, Wuju Bladesman", "A lone defender gets +2 Might", 0.38, 0, 0.4, "model", ""),
 ("Orianna, Lady of Clockwork", "Pay 1E: a gear becomes a unit with Might = its cost", 2.60, 1.0, 0.3, "mixed",
  "persists, so mostly one activation"),
 ("Mordekaiser, Iron Revenant", "Banish from trash, exhaust: add 1 power for units/gear", 0.75, 0.10, 0.8, "rule", ""),
 ("Irelia, Blade Dancer", "Choose a friendly unit, pay 1 power: ready it (re-readies on conquer for 1E)", 1.00, 1.0, 1.0, "judgment",
  "value is tempo the model can't see"),
 ("Kennen, Heart of the Tempest", "Card played from outside hand empowers; spend: Assault 2 this turn", 0.38, 0, 0.5, "judgment", ""),
 ("Riven, The Exile", "Units played to your battlefields enter ready", 1.00, 0, 0.5, "judgment", "static"),
 ("Rek'Sai, Void Burrower", "Conquer: reveal 2, play one", 0.68, 0, 0.5, "model", "pays the card's cost"),
 ("Azir, Emperor of the Sands", "1E, exhaust after an Equipment: 2-Might Sand Soldier", 2.08, 1.0, 0.4, "model", ""),
 ("Kha'Zix, Voidreaver", "Win combat: 1 XP; spend 1 XP: buff a unit", 1.00, 0.30, 0.5, "judgment", ""),
 ("Seraphine, Starry-Eyed Songstress", "Exhaust her and 3 units: spell costs 2 less", 2.00, 1.50, 0.3, "judgment",
  "exhausting 3 units priced at 0.5 each"),
 ("Akali, Rogue Assassin", "Empower once (3E+1P); exhaust: save a unit in a showdown and ready it", 1.50, 0.40, 0.4, "judgment",
  "empower cost spread over the game"),
 ("Mel, Soul's Reflection", "Empowers off your empowers; spend: −2 Might this turn", 0.30, 0, 0.4, "model", ""),
 ("Sett, The Boss", "Pay 1 power: a dying buffed unit is recalled instead", 2.50, 2.0, 0.3, "judgment", "cost includes the spent buff"),
 ("Pyke, Bloodharbor Ripper", "1E, exhaust: return a friendly unit, make a Gold token", 1.30, 1.0, 0.8, "mixed", ""),
 ("Jarvan IV, Exemplar of Demacia", "Play a Deploy gear, pay 1 power: move a unit there", 0.80, 1.0, 0.4, "judgment", ""),
 ("Ornn, Fire Below the Mountain", "Exhaust: add 1 power for gear", 0.60, 0, 0.8, "rule", ""),
 ("Vi, Piltover Enforcer", "Conquer with 3+ excess damage: ready a unit", 1.00, 0, 0.3, "judgment", ""),
 ("Jayce, Defender of Tomorrow", "1E, exhaust: ready a gear (2 once empowered)", 1.40, 1.0, 0.5, "judgment", ""),
 ("Master Yi, Wuju Master", "Level 6: units +1 Might; Level 11: units enter ready", 3.10, 0, 0.3, "judgment",
  "only once leveled; ~3 units"),
 ("Poppy, Keeper of the Hammer", "Hold: 1 XP; spend 3 XP: draw 1", 0.48, 0.90, 0.2, "mixed", "XP is a free by-product"),
 ("Ekko, Boy Who Shattered Time", "Empower 1E; spend: next unit costs 2E+1P less but dies", 1.50, 1.0, 0.5, "judgment", ""),
 ("Jhin, Virtuoso", "Every 4 big spells: channel 4 runes and draw 1", 4.48, 0, 0.12, "rule", ""),
 ("Ivern, Green Father", "Conquer/hold: turn the battlefield into a Brush token", np.nan, 0, 0.6, "unpriced",
  "battlefield replacement has no comparable card"),
 ("Zed, Master of Shadows", "Banish empowers; spend: loot", 0.20, 0, 0.5, "judgment", ""),
 ("Ezreal, Prodigal Explorer", "After choosing enemies twice: exhaust to draw 1", 0.48, 0, 0.4, "model", ""),
 ("Fiora, Grand Duelist", "A unit becomes Mighty: channel 1 rune", 1.00, 0, 0.5, "judgment", ""),
 ("Ziggs, Hexplosives Expert", "1E+1P, exhaust: Bomb gear token at a battlefield", np.nan, 2.0, 0.6, "unpriced",
  "Bomb token text not in the catalog"),
 ("Viktor, Herald of the Arcane", "1E, exhaust: 1-Might Recruit token", 1.04, 1.0, 0.9, "model", ""),
 ("K'Sante, Pride of Nazumah", "1E, exhaust: a unit gets Assault = its Shield", 0.38, 1.0, 0.5, "judgment", ""),
 ("Renekton, Butcher of the Sands", "2 power, exhaust: add 2 energy for units", 0.20, 0, 0.8, "rule",
  "converts power to energy; net is flexibility only"),
 ("Ambessa, Matriarch of War", "Empowers off yours; spend + 1 power: ready a unit", 1.00, 1.0, 0.4, "judgment", ""),
 ("Volibear, Relentless Storm", "Play a Mighty unit: channel 1 rune", 1.00, 0, 0.4, "judgment", ""),
 ("Shen, Eye of Twilight", "Exhaust: a unit gets Tank this turn", 0.16, 0, 0.5, "model", ""),
]
t = pd.DataFrame(L, columns=["legend", "ability", "effect_value", "cost_per_use", "uses_per_turn", "priced_by", "note"])
t["net_per_use"] = t.effect_value - t.cost_per_use
t["value_per_turn"] = t.net_per_use * t.uses_per_turn

# legend results (same definitions as the card-score and mechanic reports)
con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
d = pd.read_sql("select d.legend_name,d.final_rank,d.wins,d.losses,d.draws,d.tournament_id,t.event_name,t.player_count "
                "from decks d join tournaments t using(tournament_id) where t.format_tag='Set 5 Post-Ban'", con)
d["legend"] = d.legend_name.map(clean_display)
d["g"] = d.wins + d.losses + d.draws
d["s"] = d.wins + 0.5 * d.draws
full = d.event_name.isin({"Riftbound Showdown Budapest", "Riftbound Showdown Manila 2026"}) & (d.g > 0)
ranked = (d.event_name != "$10K - Riftbound 1st Anniversary Tournament") & d.final_rank.notna() & (d.player_count > 1)
d["pct"] = np.where(ranked, 1 - (d.final_rank - 1) / (d.player_count - 1), np.nan)
d["pct"] = 100 * (d.pct - d.groupby("tournament_id").pct.transform("mean"))
F = d[full]
p0 = F.s.sum() / F.g.sum()
lg = F.groupby("legend").agg(G=("g", "sum"), S=("s", "sum"))
lg["wr"] = lg.S / lg.G
se2 = p0 * (1 - p0) / lg.G
tau2 = max(np.average((lg.wr - p0) ** 2) - se2.mean(), 1e-6)
lg["wr_shrunk"] = 100 * (p0 + tau2 / (tau2 + se2) * (lg.wr - p0))
lg["placement"] = d.groupby("legend").pct.mean()
lg["decks"] = d.groupby("legend").size()
t = t.merge(lg[["decks", "wr_shrunk", "placement", "G"]].rename(columns={"G": "wr_games"}),
            left_on="legend", right_index=True, how="left")
t = t.sort_values("value_per_turn", ascending=False, na_position="last")
t["rank"] = np.arange(1, len(t) + 1)
ok = t.value_per_turn.notna() & t.wr_shrunk.notna()
rho_wr = t[ok].value_per_turn.rank().corr(t[ok].wr_shrunk.rank())
rho_pl = t[ok].value_per_turn.rank().corr(t[ok].placement.rank())
t.to_csv(OUT / "legend_ability_value.csv", index=False, float_format="%.3g")
print(t[["rank", "legend", "value_per_turn", "net_per_use", "uses_per_turn", "priced_by", "wr_shrunk", "placement", "decks"]]
      .round(2).to_string(index=False))
print(f"Spearman value vs WR={rho_wr:.2f}, vs placement={rho_pl:.2f}, n={ok.sum()}")
