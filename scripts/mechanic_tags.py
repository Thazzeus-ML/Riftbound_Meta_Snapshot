import re
# (tag, family, regex on reminder-stripped text). Keyword tags match the bracketed keyword.
KW = lambda k: rf"\[{k}(?: \d+)?\]|(?:^|\| ){k}(?: \d+)?(?= \||$)"  # some printings drop the brackets
RULES = [
 # --- timing / speed
 ("Reaction", "keyword", KW("Reaction")),
 ("Action", "keyword", KW("Action")),
 ("Hidden", "keyword", KW("Hidden")),
 ("Ambush", "keyword", KW("Ambush")),
 ("Accelerate", "keyword", KW("Accelerate")),
 ("Enters ready", "tempo", r"(enter|enters) ready|ready me\b|ready it\b(?! and)"),
 # --- combat keywords
 ("Ganking", "keyword", KW("Ganking")),
 ("Assault", "keyword", KW("Assault")),
 ("Shield", "keyword", KW("Shield")),
 ("Tank", "keyword", KW("Tank")),
 ("Deflect", "keyword", KW("Deflect")),
 ("Backline", "keyword", KW("Backline")),
 ("Deathknell", "keyword", KW("Deathknell")),
 ("Legion", "keyword", KW("Legion")),
 ("Temporary", "keyword", KW("Temporary")),
 ("Mighty synergy", "keyword", KW("Mighty")),
 ("Weaponmaster", "keyword", KW("Weaponmaster")),
 ("Equip", "keyword", r"\[Equip\]|^Equip "),
 ("Quick-Draw", "keyword", KW("Quick-Draw")),
 ("Empower", "keyword", r"\[Empower(?:ed)?\]|\bempower (?:me|a|it|something)"),
 ("Repeat", "keyword", KW("Repeat")),
 ("Flow", "keyword", KW("Flow")),
 ("Vision", "keyword", KW("Vision")),
 ("Predict", "keyword", KW("Predict")),
 ("XP / Level / Hunt", "keyword", r"\[(?:Level|Hunt)(?: \d+)?\]|\bXP\b"),
 ("Deploy", "keyword", KW("Deploy")),
 ("Show Off", "keyword", KW("Show Off")),
 # --- effects
 ("Card draw", "effect", r"\bdraw (?:\d+|two|three|a card|one)\b|\bdraws? \d"),
 ("Card selection", "effect", r"(look at|reveal) the top \d+|discard \d+, then draw|draw it\b"),
 ("Counterspell", "effect", r"\bcounter (?:a|an|it|that)\b"),
 ("Stun", "effect", r"\[?\bstun\]?\b"),
 ("Direct damage", "effect", r"\bdeal (?:\d+|damage)\b(?! equal to their)|\[Burn"),
 ("Fight", "effect", r"deal damage equal to their Mights? to each other"),
 ("Kill / destroy", "effect", r"\bkill (?:a|an|all|it|one|that|up to)\b(?! friendly)|\bkill the\b|kills one of their units|\bbanish (?:an enemy|a unit|it)\b"),
 ("Board wipe", "effect", r"(?:to|kill) all (?:enemy )?units|to all units|to all enemy units|deal \d+ to enemy units here|kill all"),
 ("Bounce", "effect", r"return (?:a|an|another) (?:enemy )?(?:non-\w+ )?unit(?! from)[^.|]{0,60}?to (?:its|their) owner'?s hand|return a unit to its owner|return (?:any number of|all) [^.|]*?owners' hands|owner places it on the (?:top|bottom)"),
 ("Self-bounce / blink", "effect", r"return (?:a|another) friendly|return me to|banish a friendly unit, then"),
 ("Debuff", "effect", r"-\d+ :rb_might:|-:rb_might:"),
 ("Pump (this turn)", "effect", r"\+\d+ :rb_might: this turn|\+:rb_might: equal|double a friendly"),
 ("Buff (permanent)", "effect", r"\[?\bbuff\]?\b(?! this turn)"),
 ("Static might boost", "effect", r"(?:have|has) \+[1-9]\d* :rb_might:(?! this turn)|\+[1-9]\d* :rb_might:$|\+[1-9]\d* :rb_might: (?:When|\[)|(?:^|\| )\+[1-9]\d* :rb_might:(?! this turn)"),
 ("Ramp / energy", "effect", r"\[Add\]|channel \d+ runes?|channel (?:one|two)|ready (?:\d+|two) runes"),
 ("Cost reduction", "effect", r"cost[s]? :rb_energy_\d+:.*? less|less to play|costs? .*?less|cost by|costs? (?:are|is) reduced|is reduced by"),
 ("Cheat into play", "effect", r"ignoring (?:its|their)(?: Energy)? costs?|without paying"),
 ("Gold tokens", "effect", r"Gold gear token"),
 ("Unit tokens", "effect", r"unit tokens?\b"),
 ("Movement", "effect", r"\bmove (?:a|an|any|up to|that|me|it|another|friendly)\b|move to a battlefield|to (?:its|their) base"),
 ("Play to battlefield", "effect", r"play(?:ed)? (?:me )?to (?:an open|an occupied|any) battlefield|can be played to a battlefield"),
 ("Ready / untap", "effect", r"\bready (?:a|an|another|your|something|them|it and|up to)\b(?! \d+ :rb_might)"),
 ("Recursion", "effect", r"from (?:your|their) trash|from the trash|from trashes"),
 ("Steal / control", "effect", r"gain control|take control"),
 ("Protection", "effect", r"can't be chosen|prevent (?:all|the next)|heal (?:it|me)|can't be countered|recall (?:it|me) instead"),
 ("Scoring", "effect", r"score \d+ points?|can't score"),
 ("Discard / hand attack", "effect", r"they discard|reveal their hand"),
 ("Gear synergy", "effect", r"for each (?:friendly )?gear|gear you control|(?:3|three) or more (?:other )?gear|play a gear|friendly gear|\bequipment\b|control a gear|attach"),
 ("Gear removal", "effect", r"kill (?:a|all|an enemy) gear|enemy gear|banish it\b"),
 ("Spell synergy", "effect", r"when you play a spell|your spells|next spell"),
 ("Conquer trigger", "trigger", r"when (?:I|you) conquer|conquer effects"),
 ("Hold trigger", "trigger", r"when (?:I|you) hold"),
 ("Attack trigger", "trigger", r"when I attack"),
 ("On-play trigger", "trigger", r"when you play (?:me|this)"),
 ("Activated ability", "trigger", r":rb_exhaust:: "),
 ("Drawback / extra cost", "drawback", r"(?<!may )(?<!You may )[Aa]s an additional cost to play (?:me|this),? (?!you may)|don't deal combat damage|can't be played on|(?:This|I) enters? exhausted|choose an opponent\. They play|I can't move|Each player kills"),
 ("Optional extra cost", "drawback", r"[Yy]ou may (?:pay|spend|kill|exhaust)[^.|]*as an additional cost|As you play (?:me|this), you may pay"),
 ("Narrow target", "drawback", r"enemy (?:Order|Chaos|Calm|Fury|Mind|Body) units|Bird, Cat, Dog, or Poro|ends in a tie"),
 ("No ability (vanilla)", "stat", r"^\s*$"),
]
COMPILED = [(t, f, re.compile(p, re.I if f != "keyword" else 0)) for t, f, p in RULES]
FAMILY = {t: f for t, f, _ in RULES}


def tag(text: str) -> list[str]:
    text = text or ""
    return [t for t, _, rx in COMPILED if rx.search(text)]


def magnitudes(text: str) -> dict:
    t = text or ""
    num = lambda rx: sum(int(x) for x in re.findall(rx, t, re.I))  # noqa: E731
    return {
        "draw_n": num(r"\bdraw (\d+)"),
        "damage_n": num(r"\bdeal (\d+)") + num(r"\[Burn (\d+)\]"),
        "pump_n": num(r"\+(\d+) :rb_might: this turn"),
        "debuff_n": num(r"-(\d+) :rb_might:"),
        "assault_n": sum(int(x or 1) for x in re.findall(r"\[Assault(?: (\d+))?\]", t)),
        "shield_n": sum(int(x or 1) for x in re.findall(r"\[Shield(?: (\d+))?\]", t)),
        "deflect_n": sum(int(x or 1) for x in re.findall(r"\[Deflect(?: (\d+))?\]", t)),
        "equip_might": num(r"(?:^|\| )\+(\d+) :rb_might:") if re.search(r"\[Equip\]|^Equip ", t) else 0,
    }


def equip_cost(text: str) -> float:
    """Resources to attach an Equipment (energy + runes after [Equip]); 0 when not an Equipment."""
    m = re.search(r"(?:\[Equip\]|^Equip)\s*—?\s*([^|]*)", text or "")
    if not m:
        return 0.0
    seg = m.group(1)
    return float(sum(int(x) for x in re.findall(r":rb_energy_(\d+):", seg)) + len(re.findall(r":rb_rune_\w+:", seg)))
