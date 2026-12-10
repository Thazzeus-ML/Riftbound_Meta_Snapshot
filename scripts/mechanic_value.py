"""Energy and power value of each mechanic, and each card's cost efficiency.

Usage: python scripts/mechanic_value.py [mechanics_dir]

Reads card_value.csv and mechanic_impact.csv written by scripts/mechanic_analysis.py (every legal
unit, spell and gear with its rules text) and fits two robust ridge regressions with the same
features as the main cost model:

    energy cost (incl. the energy part of an Equip cost) ~ type + Might (units) + flags
                                                          + magnitudes + mechanic tags
    power cost  (incl. the rune part of an Equip cost)   ~ same features

Magnitudes now also include the size limit on a target ("a unit with 3 Might or less"): a flag
for having a limit plus the limit itself, so a capped bounce is valued below an uncapped one and
a higher cap is worth more.

Each mechanic's coefficients are its value in energy and in power. "Typical" values add the
magnitude terms at that mechanic's average size. Each card gets:
    modeled energy / power      what a typical card with its type, Might and abilities costs
    ability value (E / P)       the part of that coming from abilities (not type or Might)
    efficiency_ratio            modeled total / actual total  (1.15 = gives 15% more than it costs)
    plays_like                  "performs like an N-resource card"
    might_per_resource          Might / actual total cost (units)
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mechanic_tags import FAMILY, RULES, magnitudes, tag  # noqa: E402

D = Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/project-files/reports/mechanics/")
cards = pd.read_csv(D / "card_value.csv")
mech = pd.read_csv(D / "mechanic_impact.csv").set_index("mechanic")
RNG = np.random.default_rng(11)

TAGS = [t for t, _, _ in RULES]
text = cards.text.fillna("")
tl = text.map(tag)
for t in TAGS:
    cards[t] = tl.map(lambda ts, t=t: t in ts).astype(float)
mags = pd.DataFrame([magnitudes(x) for x in text], index=cards.index)


def cap(x):
    m = re.findall(r"(\d+) :rb_might: or less", x)
    return min(map(int, m)) if m else 0


cards["might_cap"] = text.map(cap)
cards["has_cap"] = (cards.might_cap > 0).astype(float)


def equip_parts(x):
    m = re.search(r"(?:\[Equip\]|^Equip)\s*—?\s*([^|]*)", x)
    if not m:
        return 0.0, 0.0
    seg = m.group(1)
    return float(sum(int(v) for v in re.findall(r":rb_energy_(\d+):", seg))), float(len(re.findall(r":rb_rune_\w+:", seg)))


eq = pd.DataFrame(text.map(equip_parts).tolist(), columns=["eq_e", "eq_p"], index=cards.index)
cards["E"] = cards.energy + eq.eq_e
cards["P"] = cards.power_cost + eq.eq_p
is_unit = (cards.type == "Unit").astype(float)
MAG = ["draw_n", "damage_n", "pump_n", "debuff_n", "assault_n", "shield_n", "deflect_n", "equip_might"]
COST_TAGS = [t for t in TAGS if t != "No ability (vanilla)" and cards[t].sum() >= 3]
base = pd.DataFrame({
    "is_spell": (cards.type == "Spell").astype(float), "is_gear": (cards.type == "Gear").astype(float),
    "champion": (cards.supertype.astype(str) == "Champion").astype(float),
    "signature": (cards.supertype.astype(str) == "Signature").astype(float),
    "dual_domain": cards.domains.astype(str).str.contains("/").astype(float)})
stat = pd.DataFrame({"unit_might": is_unit * cards.might.fillna(0)})
abil = pd.concat([mags[MAG].clip(upper=8), cards[["has_cap"]], (cards.might_cap.clip(upper=8)).rename("cap_size"),
                  cards[COST_TAGS]], axis=1)
X = pd.concat([base, stat, abil], axis=1)
Xa = np.column_stack([np.ones(len(X)), X.values])
names = ["intercept"] + list(X.columns)
pen = np.r_[0, 0, 0, 0.5, 0.5, 2.0, 0, np.full(len(MAG) + 2, 1.0), np.full(len(COST_TAGS), 2.0)]


def huber_ridge(y, Xm=Xa, idx=None):
    if idx is not None:
        Xm, y = Xm[idx], y[idx]
    w = np.ones(len(y))
    for _ in range(60):
        A = (Xm * w[:, None]).T @ Xm + np.diag(pen)
        b = np.linalg.solve(A, (Xm * w[:, None]).T @ y)
        r = y - Xm @ b
        k = 1.345 * max(1.4826 * np.median(np.abs(r - np.median(r))), 0.25)
        wn = np.where(np.abs(r) <= k, 1.0, k / np.abs(r))
        if np.max(np.abs(wn - w)) < 1e-6:
            break
        w = wn
    return b


fits = {}
for nm, y in (("energy", cards.E.values.astype(float)), ("power", cards.P.values.astype(float))):
    b = huber_ridge(y)
    boots = np.array([huber_ridge(y, idx=RNG.integers(0, len(y), len(y))) for _ in range(200)])
    fits[nm] = (pd.Series(b, index=names), pd.Series(boots.std(axis=0), index=names), boots)
    pred = Xa @ b
    print(f"{nm}: median abs err={np.median(np.abs(y - pred)):.2f}, R2={1 - np.var(y - pred) / np.var(y):.2f}")
bE, seE, bootE = fits["energy"]
bP, seP, bootP = fits["power"]
might_rate = bE["unit_might"] + bP["unit_might"]

# ---------------------------------------------------------------- per-mechanic value
MAG_OF = {"Card draw": ["draw_n"], "Direct damage": ["damage_n"], "Pump (this turn)": ["pump_n"],
          "Debuff": ["debuff_n"], "Assault": ["assault_n"], "Shield": ["shield_n"], "Deflect": ["deflect_n"],
          "Equip": ["equip_might"], "Static might boost": ["equip_might"]}
rows = []
for t in COST_TAGS:
    has = cards[t] == 1
    vec = np.zeros(len(names))
    vec[names.index(t)] = 1
    for mcol in MAG_OF.get(t, []):
        vec[names.index(mcol)] = mags.loc[has, mcol].clip(upper=8).mean()
    capped = cards.loc[has, "has_cap"].mean()
    vec[names.index("has_cap")] = capped
    vec[names.index("cap_size")] = cards.loc[has, "might_cap"].clip(upper=8).mean()
    e, p = float(bE.values @ vec), float(bP.values @ vec)
    se_e, se_p = float((bootE @ vec).std()), float((bootP @ vec).std())
    se_t = float(((bootE + bootP) @ vec).std())
    u = has & (cards.type == "Unit") & (cards.might > 0)
    rows.append(dict(
        mechanic=t, family=FAMILY[t], cards=int(has.sum()),
        energy_value=e, energy_se=se_e, power_value=p, power_se=se_p, total_value=e + p, total_se=se_t,
        might_equivalent=(e + p) / might_rate,
        share_capped=100 * capped,
        units_with_it=int(u.sum()),
        unit_cost_per_might=float((cards.loc[u, "E"] + cards.loc[u, "P"]).sum() / cards.loc[u, "might"].sum()) if u.any() else np.nan,
        unit_might_per_resource=float(cards.loc[u, "might"].sum() / (cards.loc[u, "E"] + cards.loc[u, "P"]).sum()) if u.any() else np.nan,
        avg_power_cost=float(cards.loc[has, "P"].mean()),
        impact_score=mech.impact_score.get(t, np.nan), impact_joint=mech.impact_joint.get(t, np.nan),
        contrast=mech.contrast.get(t, "")))
mv = pd.DataFrame(rows).sort_values("total_value", ascending=False)
mv["value_per_impact_rank"] = mv.impact_score.rank(ascending=False)

# magnitude prices (per unit of the magnitude)
mag_tab = pd.DataFrame({"energy": bE[MAG + ["has_cap", "cap_size", "unit_might"]],
                        "energy_se": seE[MAG + ["has_cap", "cap_size", "unit_might"]],
                        "power": bP[MAG + ["has_cap", "cap_size", "unit_might"]],
                        "power_se": seP[MAG + ["has_cap", "cap_size", "unit_might"]]})
mag_tab["total"] = mag_tab.energy + mag_tab.power

# ---------------------------------------------------------------- per-card efficiency
iB = [names.index(c) for c in ["intercept"] + list(base.columns)]
iS = [names.index("unit_might")]
iA = [names.index(c) for c in abil.columns]
out = pd.DataFrame({"card": cards.card, "type": cards.type, "domains": cards.domains,
                    "energy": cards.E, "power": cards.P, "might": cards.might})
out["actual_total"] = out.energy + out.power
for nm, b in (("energy", bE), ("power", bP)):
    out[f"modeled_{nm}"] = Xa @ b.values
    out[f"base_{nm}"] = Xa[:, iB] @ b.values[iB]
    out[f"stat_{nm}"] = Xa[:, iS] @ b.values[iS]
    out[f"ability_{nm}"] = Xa[:, iA] @ b.values[iA]
out["modeled_total"] = out.modeled_energy + out.modeled_power
out["ability_total"] = out.ability_energy + out.ability_power
out["resources_saved"] = out.modeled_total - out.actual_total
out["efficiency_ratio"] = np.where(out.actual_total > 0, out.modeled_total / out.actual_total.replace(0, np.nan), np.nan)
out["energy_efficiency"] = np.where(out.energy > 0, out.modeled_energy / out.energy.replace(0, np.nan), np.nan)
out["plays_like"] = out.modeled_total.round(1)
# The model explains ~70-80% of cost, so cheap cards drift above 1 and expensive ones below it
# (regression to the mean). Compare each card with cards of the same type and total cost instead.
grp = [out.type, out.actual_total.clip(upper=8)]
out["peer_adjusted_saved"] = out.resources_saved - out.groupby(grp).resources_saved.transform("median")
# 1.20 = delivers 20% more than a typical card of its type and cost
out["peer_adjusted_ratio"] = np.where(out.actual_total > 0, (out.actual_total + out.peer_adjusted_saved) / out.actual_total.replace(0, np.nan), np.nan)
out["might_per_resource"] = np.where((cards.type == "Unit") & (out.actual_total > 0), out.might / out.actual_total, np.nan)
out["cost_per_might"] = np.where((cards.type == "Unit") & (out.might > 0), out.actual_total / out.might, np.nan)
out["mechanics"] = cards.mechanics
out["might_cap"] = cards.might_cap.replace(0, np.nan)
for c in ["mech_ev", "observed_lift", "eligible_decks", "any_rate_eligible", "gem_tier"]:
    out[c] = cards[c]
out["text"] = cards.text
out = out.sort_values("peer_adjusted_ratio", ascending=False)

mv.to_csv(D / "mechanic_value_energy_power.csv", index=False, float_format="%.3g")
mag_tab.to_csv(D / "magnitude_values.csv", float_format="%.3g")
out.to_csv(D / "card_efficiency.csv", index=False, float_format="%.3g")
print(f"might rate={might_rate:.2f} resources per Might; wrote {D}")

# worked example values for a capped vs uncapped bounce
for c in (0, 3, 5):
    v = np.zeros(len(names)); v[names.index("Bounce")] = 1
    if c:
        v[names.index("has_cap")] = 1; v[names.index("cap_size")] = c
    print(f"bounce cap={c or 'none'}: energy={bE.values @ v:+.2f} power={bP.values @ v:+.2f} total={(bE.values + bP.values) @ v:+.2f}")
