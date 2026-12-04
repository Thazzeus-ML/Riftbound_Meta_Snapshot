"""Rules-text tagging used by the matchup guide.

There is no per-game data that says which sideboard card or battlefield a player used
against which opponent (the `matches` table is empty). The guide therefore reads each
card's rules text and tags what it is *for* (gear removal, counterspell, a Decree that
only hits one domain, ...). Each tag names the opponent trait that makes it good, and the
guide scores it against the opponent legend's real decklists.

Everything here is computed once per card and exported to the static snapshot, so the
Python API and the browser engine share one source of truth.
"""
from __future__ import annotations

import html
import re

DOMAIN_NAMES = ["Fury", "Calm", "Mind", "Body", "Chaos", "Order"]

# role -> (opponent feature it scales with, short label, reason template)
# {opp} is the opponent legend's short name; {pct} is that feature for the opponent; {avg} the field average.
ROLE_META: dict[str, dict[str, str]] = {
    "gear_hate": {"feature": "gear_share", "label": "Gear removal",
                  "why": "Gear removal; {opp} runs {pct} gear (field {avg})"},
    "anti_spell": {"feature": "spell_share", "label": "Counter / spell tax",
                   "why": "Counters or taxes spells; {opp} runs {pct} spells (field {avg})"},
    "protect": {"feature": "spell_share", "label": "Protection",
                "why": "Protects from targeted spells; {opp} runs {pct} spells (field {avg})"},
    "sweeper": {"feature": "small_unit_share", "label": "Sweeper",
                "why": "Hits several units; {pct} of {opp}'s units have 2 Might or less (field {avg})"},
    "unit_removal": {"feature": "unit_share", "label": "Unit removal",
                     "why": "Unit removal; {opp} runs {pct} units (field {avg})"},
    "big_removal": {"feature": "mighty_share", "label": "Big-unit removal",
                    "why": "Kills big units; {pct} of {opp}'s units are Mighty (field {avg})"},
    "hand_attack": {"feature": "", "label": "Hand disruption",
                    "why": "Hand disruption; works in any matchup"},
}

# Battlefield rules: regex on rules text -> (feature, weight, reason). Battlefields are shared
# by both players, so the guide scores the *difference* between your deck and theirs.
BF_RULES: list[tuple[str, str, float, str]] = [
    (r"units can't be played here", "ambush_share", -1.0, "Stops units being played here, which hurts the Ambush-heavier deck"),
    (r"defending alone", "unit_share", 1.0, "Punishes lone defenders, which favors the deck with more units"),
    (r"when a player plays a spell", "spell_share", 1.0, "Spells pump units here, which favors the spell-heavier deck"),
    (r"first unit or gear they play here|first time they play a unit or gear here", "permanent_share", 1.0,
     "Rewards playing units and gear here, which favors the deck with more of them"),
    (r"when you hide a card here", "hidden_share", 1.0, "Rewards Hidden cards, which favors the deck with more of them"),
    (r"champion units here", "champion_share", 1.0, "Buffs Champion units, which favors the deck with more of them"),
    (r"\[mighty\] units", "mighty_share", 1.0, "Rewards Mighty units, which favors the deck with more of them"),
    (r"spells and abilities affecting units here", "spell_share", 1.0, "Damage spells hit harder, which favors the spell-heavier deck"),
    (r"deal 1 to each unit here", "small_unit_share", -1.0, "Pings every unit here, which hurts the deck with more 1–2 Might units"),
    (r"(?<!champion )units here have \+1", "unit_share", 1.0, "Buffs every unit here, which favors the deck with more units"),
    (r"gear played each turn costs|ready a friendly gear", "gear_share", 1.0, "Rewards gear, which favors the gear-heavier deck"),
    (r"each spell that chooses one or more units here", "spell_share", 1.0, "Makes spells cheaper, which favors the spell-heavier deck"),
    (r"can't score here until their third turn", "avg_cost", 1.0, "Delays early points, which favors the slower, higher-curve deck"),
    (r"when you defend here, reveal", "spell_share", 1.0, "Draws spells on defense, which favors the spell-heavier deck"),
    (r"when you conquer here", "avg_cost", -0.5, "Rewards conquering, which leans toward the faster, lower-curve deck"),
]

FEATURE_LABELS = {
    "unit_share": "Units", "spell_share": "Spells", "gear_share": "Gear", "permanent_share": "Units + gear",
    "small_unit_share": "Small units (≤2 Might)", "mighty_share": "Mighty units (5+)", "champion_share": "Champion units",
    "ambush_share": "Ambush cards", "hidden_share": "Hidden cards", "avg_cost": "Average energy cost",
}
PROFILE_FEATURES = list(FEATURE_LABELS)


def clean_text(t) -> str:
    if not isinstance(t, str):
        return ""
    t = re.sub(r"<br\s*/?>|</?li>|</?ul>", " ", t)
    t = re.sub(r"<[^>]+>", "", t)
    return re.sub(r"\s+", " ", html.unescape(t)).strip()


_GOLD = re.compile(r"plays? (?:a|two) (?:ready |exhausted )?gold gear tokens?[^.]*\.(?: \(it has[^)]*\)\.?\)?)?", re.I)


def card_roles(text: str, card_type: str | None) -> list[str]:
    """Tags for a main/sideboard card. Order is stable (it is exported)."""
    if not text or card_type in ("Battlefield", "Legend", "Rune"):
        return []
    t = _GOLD.sub("", text.lower())
    roles: list[str] = []
    doms = sorted({m.capitalize() for m in re.findall(r"(?:enemy|an?) (fury|calm|mind|body|chaos|order) \(:rb_rune_", t)},
                  key=DOMAIN_NAMES.index)
    roles += [f"dom:{d}" for d in doms]
    if re.search(r"\b(kills?|banish)\b[^.]*\bgears?\b|enemy gear|give a gear \[temporary\]|opponent plays a gear|kill all gear", t):
        roles.append("gear_hate")
    protect = re.search(r"counter an enemy spell or ability that chooses|can't be chosen by enemy spells|prevent all spell and ability damage", t)
    if re.search(r"counter (?:a|an enemy) spell(?! or ability that chooses)|enemy spells cost|opponents' spells cost|can't play spells with that name", t):
        roles.append("anti_spell")
    if protect:
        roles.append("protect")
    if re.search(r"to all units|all units (?:with|at|in)|to all enemy units|up to (?:three|two|2|3) units|each of up to|kill all units|"
                 r"return all units|give enemy units -|to each unit|all enemy units here|split among enemy units|enemy units here with less might", t):
        roles.append("sweeper")
    if not doms and re.search(r"(?:deal (?:[6-9]|1\d)|kill a unit|banish a unit(?! with)|must kill one of their units|each player kills one of their units)", t):
        roles.append("big_removal")
    if not doms and re.search(r"(?:kill|banish) (?:a|an enemy) unit|deal \d+ to (?:a|an enemy) unit|deal \d+ to a unit|-\d+ :rb_might:|"
                              r"return (?:a|an enemy) unit[^.]*hand|return [^.]*an enemy unit[^.]*hand|\[stun\] it|\[stun\] (?:a|an enemy|an attacking enemy) unit|"
                              r"damage equal to their mights|kill it if it has|move an enemy unit", t):
        roles.append("unit_removal")
    if re.search(r"reveal their hand|they reveal their hand", t):
        roles.append("hand_attack")
    return roles


def card_flags(text: str) -> list[str]:
    t = text.lower()
    out = []
    if "[ambush]" in t:
        out.append("ambush")
    if "[hidden]" in t:
        out.append("hidden")
    return out


def bf_rules(text: str) -> list[list]:
    t = text.lower()
    return [[feat, w, why] for rx, feat, w, why in BF_RULES if re.search(rx, t)]
