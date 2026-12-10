"""Opening-hand and mulligan simulator for Riven, The Exile, on the play and on the draw.

The tournament data does not record who went first, so this goldfish model is how the
"going second" report compares lists and opening hands. It plays the first three turns of a
game for one player, under the standard (non-test) start-of-game rules:

* 4-card opening hand; mulligan by setting aside up to 2 cards, drawing that many, then
  recycling the set-aside cards to the bottom of the deck.
* Each player draws 1 in their first draw phase (only some multiplayer modes skip it).
* The first player channels 2 runes on turn 1, the second player 3; both channel 2 a turn after.
* The Chosen Champion (Riven, Deserter) starts in the Champion Zone, so 39 cards are drawable.
* Runes: 6 Calm, 6 Chaos. A rune pays 1 energy (exhaust) or 1 power of its domain (recycle,
  which removes it from the board). The model never uses one rune for both, which is conservative.

Each turn the player chooses the set of proactive plays (units, gear, sorcery-speed spells,
the champion) that spends the most resources, breaking ties toward units and toward keeping
a cheap Reaction or Hidden card affordable for the opponent's turn. The Good Stuff draws 3 and
discards the highest-cost card in hand. Astral Heron's discount, Hunters' Circle and the
opponent's board are not modelled.

Score for a hand (used to rank opening hands and to choose mulligans):
    resources spent on turns 1-3
  + 1.0 for each of turns 1-3 that ends with an affordable Reaction/Hidden card held up
  + 2.0 if an exhaust enabler (Reckless Innovator or Blade) is out by turn 2 and Riven, Deserter by turn 3
    (Riven costs 5 energy + 1 power = 6 runes: turn 3 on either seat)
  + 1.0 if a unit is on the board after turn 1
The weights are judgment, stated so they can be changed.

Usage: python scripts/riven_draw_sim.py <out dir> [n_hands]
"""
import itertools
import random
import sys
from collections import Counter
from functools import lru_cache
from pathlib import Path

import pandas as pd

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "out")
N_HANDS = int(sys.argv[2]) if len(sys.argv) > 2 else 20000
MARGIN = 0.3  # resources of expected score a mulligan must gain over keeping
OUT.mkdir(parents=True, exist_ok=True)

# name: (energy, power, power domain, kind)
# kind: unit, gear, sorcery (your turn, proactive), answer (Action: cast on your turn into their board),
#       react (Reaction or Hidden: held up for their turn)
CARDS = {
    "Reckless Innovator": (3, 0, None, "unit"),
    "Bedeviling Stranger": (2, 0, None, "react"),   # Hidden: hide for 1, flip for 0 on their turn
    "Tideturner": (2, 0, None, "react"),
    "Vex, Apathetic": (4, 0, None, "unit"),
    "Traveling Merchant": (2, 0, None, "unit"),
    "Astral Heron": (7, 0, None, "unit"),
    "Blitzcrank, Impassive": (5, 1, "Calm", "unit"),
    "Irelia, Fervent": (5, 0, None, "unit"),
    "Defy": (1, 1, "Calm", "react"),
    "Discipline": (2, 0, None, "react"),
    "Gust": (1, 0, None, "react"),
    "Rebuke": (2, 2, "Chaos", "answer"),
    "Battle Preparations": (2, 0, None, "react"),
    "Twilight Shroud": (1, 0, None, "sorcery"),
    "Switcheroo": (2, 2, "Chaos", "react"),
    "Back Off": (3, 0, None, "react"),
    "Blade of the Exile": (3, 1, "Any", "gear"),
    "The Good Stuff": (3, 1, "Chaos", "gear"),
    "Riven, Deserter": (5, 1, "Chaos", "unit"),
}
CHAMPION = "Riven, Deserter"
ENABLERS = {"Reckless Innovator", "Blade of the Exile"}

STANDARD = {
    "Reckless Innovator": 3, "Bedeviling Stranger": 3, "Tideturner": 3, "Vex, Apathetic": 3,
    "Traveling Merchant": 2, "Astral Heron": 2, "Blitzcrank, Impassive": 1, "Irelia, Fervent": 1,
    "Defy": 3, "Discipline": 2, "Gust": 2, "Rebuke": 2, "Battle Preparations": 2,
    "Twilight Shroud": 2, "Switcheroo": 1, "Back Off": 1, "Blade of the Exile": 3, "The Good Stuff": 3,
}
SECOND = dict(STANDARD)
SECOND.update({"Discipline": 0, "Blitzcrank, Impassive": 0, "Defy": 2,
               "Gust": 3, "Back Off": 2, "Irelia, Fervent": 2, "Traveling Merchant": 3})
SECOND = {k: v for k, v in SECOND.items() if v}
assert sum(STANDARD.values()) == 39 and sum(SECOND.values()) == 39


def pay(cards, calm, chaos):
    """Can these cards be paid from `calm`+`chaos` untapped runes? Returns runes left (calm, chaos) or None."""
    e = sum(CARDS[c][0] for c in cards)
    need = Counter()
    for c in cards:
        _, p, dom, _ = CARDS[c]
        if p:
            need[dom] += p
    if need["Calm"] > calm or need["Chaos"] > chaos:
        return None
    calm_left, chaos_left = calm - need["Calm"], chaos - need["Chaos"]
    if need["Any"] > calm_left + chaos_left:
        return None
    # spend 'Any' power from the larger pool
    for _ in range(need["Any"]):
        if calm_left >= chaos_left:
            calm_left -= 1
        else:
            chaos_left -= 1
    if e > calm_left + chaos_left:
        return None
    return calm_left, chaos_left, sum(need.values())


def cheapest_react(hand):
    r = [CARDS[c][0] + (1 if CARDS[c][1] else 0) for c in hand if CARDS[c][3] == "react"]
    hidden_cost = [1 for c in hand if c in ("Bedeviling Stranger", "Tideturner", "Switcheroo", "Back Off")]
    return min(r + hidden_cost) if (r or hidden_cost) else None


@lru_cache(maxsize=None)
def best_turn(hand, calm, chaos, champ_avail, units_on_board):
    """Choose the proactive plays for a turn. hand is a sorted tuple."""
    options = [c for c in hand if CARDS[c][3] in ("unit", "gear", "sorcery", "answer")]
    if champ_avail:
        options.append(CHAMPION)
    best = (-1e9, (), calm, chaos, 0, False, 0)
    for r in range(len(options) + 1):
        for combo in set(itertools.combinations(sorted(options), r)):
            if "Blade of the Exile" in combo and not units_on_board and not any(
                    CARDS[c][3] == "unit" for c in combo):
                continue  # Blade needs a unit to carry it
            if "Twilight Shroud" in combo and not units_on_board:
                continue
            if "Rebuke" in combo and combo.count("Rebuke") > 1:
                continue
            paid = pay(combo, calm, chaos)
            if paid is None:
                continue
            cl, ch, power_paid = paid
            spent = sum(CARDS[c][0] + CARDS[c][1] for c in combo)
            left_hand = list(hand)
            for c in combo:
                if c != CHAMPION:
                    left_hand.remove(c)
            untapped = cl + ch - sum(CARDS[c][0] for c in combo)
            cr = cheapest_react(left_hand)
            held = cr is not None and cr <= untapped
            units = sum(1 for c in combo if CARDS[c][3] == "unit")
            value = spent + 1.0 * held + 0.25 * units
            if value > best[0]:
                best = (value, combo, cl, ch, power_paid, held, spent)
    return best


def simulate(deck, hand, library, runes, first, rng):
    """Play turns 1-3 from a kept hand. Returns a metrics dict."""
    hand, library, runes = list(hand), list(library), list(runes)
    board_calm = board_chaos = 0
    champ_avail, units, champ_turn, enabler_turn = True, 0, None, None
    heron_t3 = False
    spent_total, held_turns, unit_t1, t1_spent = 0, 0, False, 0
    for turn in (1, 2, 3):
        n = (2 if first else 3) if turn == 1 else 2
        for _ in range(n):
            if runes:
                if runes.pop() == "Calm":
                    board_calm += 1
                else:
                    board_chaos += 1
        if library:
            hand.append(library.pop())
        value, combo, cl, ch, power_paid, held, spent = best_turn(
            tuple(sorted(hand)), board_calm, board_chaos, champ_avail, units > 0)
        # power is paid by recycling runes, which leave the board
        need = Counter()
        for c in combo:
            _, p, dom, _ = CARDS[c]
            if p:
                need[dom] += p
        board_calm -= need["Calm"]
        board_chaos -= need["Chaos"]
        for _ in range(need["Any"]):
            if board_calm >= board_chaos:
                board_calm -= 1
            else:
                board_chaos -= 1
        for c in combo:
            if c == CHAMPION:
                champ_avail = False
                champ_turn = turn
            else:
                hand.remove(c)
            if CARDS[c][3] == "unit":
                units += 1
            if c == "Astral Heron":
                heron_t3 = True
            if c in ENABLERS and enabler_turn is None:
                enabler_turn = turn
            if c == "The Good Stuff":
                for _ in range(3):
                    if library:
                        hand.append(library.pop())
                if hand:
                    hand.remove(max(hand, key=lambda x: CARDS[x][0] + CARDS[x][1]))
        spent_total += spent
        held_turns += held
        if turn == 1:
            unit_t1 = units > 0
            t1_spent = spent
    engine_t3 = champ_turn is not None and enabler_turn is not None and enabler_turn <= 2
    score = spent_total + held_turns + 2.0 * engine_t3 + 1.0 * unit_t1
    return dict(score=score, spent=spent_total, t1_spent=t1_spent, held_turns=held_turns,
                engine_t3=engine_t3, unit_t1=unit_t1, champ_by_t3=champ_turn is not None,
                heron_t3=heron_t3)


def new_game(deck, rng):
    lib = [c for c, q in deck.items() for _ in range(q)]
    rng.shuffle(lib)
    runes = ["Calm"] * 6 + ["Chaos"] * 6
    rng.shuffle(runes)
    return lib, runes


def hand_value(deck, hand, first, rng, sims=60):
    """Average score of keeping `hand` (other cards random)."""
    tot = 0.0
    for _ in range(sims):
        lib = [c for c, q in deck.items() for _ in range(q)]
        for c in hand:
            lib.remove(c)
        rng.shuffle(lib)
        runes = ["Calm"] * 6 + ["Chaos"] * 6
        rng.shuffle(runes)
        tot += simulate(deck, hand, lib, runes, first, rng)["score"]
    return tot / sims


def mulligan_options(hand):
    yield ()
    for i in range(4):
        yield (i,)
    for i, j in itertools.combinations(range(4), 2):
        yield (i, j)


def option_value(deck, hand, drop, first, rng, sims=80, seed=0):
    """Common random numbers: every option for a hand sees the same shuffles (seeded by sim index)."""
    keep = [c for k, c in enumerate(hand) if k not in drop]
    tot = 0.0
    for i in range(sims):
        rng = random.Random(seed * 100003 + i)
        lib = [c for c, q in deck.items() for _ in range(q)]
        for c in hand:
            lib.remove(c)
        rng.shuffle(lib)
        new = keep + [lib.pop() for _ in drop]
        lib = [hand[k] for k in drop] + lib  # set-aside cards go to the bottom
        runes = ["Calm"] * 6 + ["Chaos"] * 6
        rng.shuffle(runes)
        tot += simulate(deck, new, lib, runes, first, rng)["score"]
    return tot / sims


def run(deck, label, first, rng, n):
    """Random hands with the simulated-optimal mulligan; returns per-game metrics."""
    rows = []
    cache = {}
    for _ in range(n):
        lib, runes = new_game(deck, rng)
        hand = [lib.pop() for _ in range(4)]
        key = tuple(sorted(hand))
        if key not in cache:
            seed = rng.randrange(10 ** 9)
            vals = {d: option_value(deck, list(key), d, first, rng, seed=seed) for d in mulligan_options(key)}
            best = max(vals, key=vals.get)
            if vals[best] - vals[()] < MARGIN:  # only mulligan for a clear gain
                best = ()
            cache[key] = best, vals
        drop, vals = cache[key]
        hand_sorted = list(key)
        new = [c for k, c in enumerate(hand_sorted) if k not in drop] + [lib.pop() for _ in drop]
        lib = [hand_sorted[k] for k in drop] + lib
        m = simulate(deck, new, lib, runes, first, rng)
        m.update(deck=label, seat="first" if first else "second", mulligan=len(drop),
                 hand=" + ".join(key), keep_value=vals[()], best_value=vals[drop],
                 dropped=" + ".join(hand_sorted[k] for k in drop))
        rows.append(m)
    return pd.DataFrame(rows), cache


if __name__ == "__main__":
    rng = random.Random(7)
    frames, caches = [], {}
    for label, deck in (("standard", STANDARD), ("second", SECOND)):
        for first in (True, False):
            df, cache = run(deck, label, first, rng, N_HANDS)
            frames.append(df)
            caches[(label, first)] = cache
    res = pd.concat(frames)
    res.to_csv(OUT / "sim_games.csv", index=False)
    summary = res.groupby(["deck", "seat"]).agg(
        games=("score", "size"), score=("score", "mean"), spent_t1_3=("spent", "mean"),
        t1_spent=("t1_spent", "mean"), held_turns=("held_turns", "mean"),
        engine_t3=("engine_t3", "mean"), champ_by_t3=("champ_by_t3", "mean"), heron_t3=("heron_t3", "mean"),
        unit_t1=("unit_t1", "mean"),
        mull_any=("mulligan", lambda s: (s > 0).mean()), mull_2=("mulligan", lambda s: (s == 2).mean()))
    summary.round(3).to_csv(OUT / "sim_summary.csv")
    print(summary.round(3).to_string())

    # opening-hand ranking for the going-second list, on the draw
    cache = caches[("second", False)]
    hands = res[(res.deck == "second") & (res.seat == "second")].groupby("hand").size().rename("seen")
    rank = pd.DataFrame([(" + ".join(k), v[1][()], v[1][v[0]], len(v[0])) for k, v in cache.items()],
                        columns=["hand", "keep_value", "best_value", "cards_to_mulligan"])
    rank = rank.merge(hands, on="hand", how="left")
    rank.sort_values("keep_value", ascending=False).round(3).to_csv(OUT / "opening_hands_second.csv", index=False)

    # card-level keep/toss rates: how often the optimal mulligan bottoms each card
    rows = []
    for key, (drop, _) in cache.items():
        w = hands.get(" + ".join(key), 0)
        for k, c in enumerate(key):
            rows.append((c, w, k in drop))
    kt = pd.DataFrame(rows, columns=["card", "w", "tossed"])
    kt = kt.groupby("card").apply(lambda g: pd.Series(
        {"in_hands": g.w.sum(), "toss_rate": (g.w * g.tossed).sum() / g.w.sum()}), include_groups=False)
    kt.sort_values("toss_rate").round(3).to_csv(OUT / "keep_toss_second.csv")
    print(kt.sort_values("toss_rate").round(3).to_string())
