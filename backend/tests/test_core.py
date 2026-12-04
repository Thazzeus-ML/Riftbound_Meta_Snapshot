import os
from pathlib import Path

import numpy as np
import pytest

from app.nash import bootstrap, build_matrix, solve_nash, strength_prior
from app.roles import bf_rules, card_roles, clean_text
from app.normalize import clean_display, norm_key
from app.stats import tier, wilson


def test_wilson_known_value():
    p, lo, hi = wilson(8, 14)
    assert p == pytest.approx(8 / 14)
    assert lo == pytest.approx(0.3259, abs=1e-3)
    assert hi == pytest.approx(0.7862, abs=1e-3)


def test_wilson_zero_n_is_nan():
    p, lo, hi = wilson(0, 0)
    assert np.isnan(p) and np.isnan(lo) and np.isnan(hi)


def test_rock_paper_scissors_nash_is_uniform():
    P = np.array([[0.5, 0.0, 1.0], [1.0, 0.5, 0.0], [0.0, 1.0, 0.5]])
    x, v = solve_nash(P)
    assert np.allclose(x, 1 / 3, atol=1e-6)
    assert v == pytest.approx(0.0, abs=1e-9)


def test_dominant_strategy_takes_everything():
    P = np.array([[0.5, 0.7, 0.8], [0.3, 0.5, 0.6], [0.2, 0.4, 0.5]])
    x, _ = solve_nash(P)
    assert x[0] == pytest.approx(1.0)


def test_bootstrap_shapes_and_sums():
    legs = ["A", "B", "C"]
    cells = {("A", "B"): (30, 50), ("B", "A"): (20, 50), ("B", "C"): (30, 50), ("C", "B"): (20, 50), ("A", "C"): (15, 50), ("C", "A"): (35, 50)}
    out = bootstrap(legs, cells, min_games=10, iterations=50, seed=1)
    assert out.shape == (50, 3)
    assert np.allclose(out.sum(axis=1), 1.0, atol=1e-2)


def test_thin_cells_use_strength_prior():
    legs = ["A", "B", "C"]
    # A is strong overall; A vs C has only 2 games, below min_games
    cells = {("A", "B"): (35, 50), ("B", "A"): (15, 50), ("B", "C"): (25, 50), ("C", "B"): (25, 50), ("A", "C"): (1, 2), ("C", "A"): (1, 2)}
    prior = strength_prior(legs, cells)
    assert np.allclose(prior + prior.T, 1.0)
    assert prior[0, 2] > 0.5 > prior[2, 0]
    P = build_matrix(legs, cells, 10, prior)
    assert P[0, 1] == pytest.approx(0.7)  # enough games: observed rate is kept
    assert 0.5 < P[0, 2] < prior[0, 2]  # thin cell: prior blended with the 1-1 record
    assert build_matrix(legs, cells, 10)[0, 2] == 0.5  # no prior: coin flip as before


@pytest.mark.parametrize("raw,expected", [
    ("Ahri - Alluring", "Ahri, Alluring"),
    ("Riven - The Exile (Metal)", "Riven, The Exile"),
    ("Master Yi - Wuju Bladesman - Starter", "Master Yi, Wuju Bladesman"),
    ("Zhonya’s Hourglass", "Zhonya's Hourglass"),
])
def test_clean_display(raw, expected):
    assert clean_display(raw) == expected


def test_norm_key_collapses_punctuation():
    assert norm_key("Kai'Sa - Daughter of the Void") == norm_key("Kai’Sa, Daughter  of the Void")
    assert norm_key("Brynhir-Thundersong") == norm_key("Brynhir Thundersong")


def test_tiers():
    assert tier(1.2) == "Strong" and tier(1.19) == "Average" and tier(0.8) == "Average" and tier(0.79) == "Weak"


@pytest.mark.parametrize("text,ctype,expected", [
    ("[Reaction] Give an enemy Body (:rb_rune_body:) unit -5 :rb_might: this turn.", "Spell", ["dom:Body"]),
    ("Kill an enemy Chaos (:rb_rune_chaos:) unit or gear.", "Spell", ["dom:Chaos", "gear_hate"]),
    ("Kill a gear. Its controller plays a Gold gear token exhausted.", "Spell", ["gear_hate"]),
    ("Counter a spell.", "Spell", ["anti_spell"]),
    ("Counter an enemy spell or ability that chooses a friendly unit or gear.", "Spell", ["protect"]),
    ("When you play me, return all units with 2 :rb_might: or less to their owners' hands.", "Unit", ["sweeper"]),
    ("When you hide a card here, play a Gold gear token exhausted.", "Unit", []),
])
def test_card_roles(text, ctype, expected):
    assert card_roles(clean_text(text), ctype) == expected


def test_battlefield_rules():
    assert [r[0] for r in bf_rules("Champion units here have +1 :rb_might:.")] == ["champion_share"]
    assert [r[0] for r in bf_rules("Units here have +1 :rb_might:. (This includes attackers.)")] == ["unit_share"]
    assert bf_rules("When you hold here, draw 1.") == []


DB = os.getenv("RIFTBOUND_DB")


@pytest.mark.skipif(not DB or not Path(DB).exists(), reason="set RIFTBOUND_DB to run against real data")
def test_real_data_smoke():
    from fastapi.testclient import TestClient
    from app.main import app
    with TestClient(app) as c:
        for url in ["/api/meta", "/api/legends", "/api/matchups", "/api/nash?iterations=20", "/api/shift", "/api/explorer",
                    "/api/audit", "/api/sideboard", "/api/staples", "/api/decks?card=Yi,%20Honed", "/api/domain-leaders",
                    "/api/legend-snapshot", "/api/nash?iterations=5&thin_cells=coin"]:
            r = c.get(url)
            assert r.status_code == 200, url
        assert c.get("/api/decks?card=Yi,%20Honed").json()["total"] >= 1


@pytest.mark.skipif(not DB or not Path(DB).exists(), reason="set RIFTBOUND_DB to run against real data")
def test_matchup_guide_smoke():
    from app import analytics
    from app.data import get_store
    from app.filters import Filters

    s = get_store()
    g = analytics.matchup_guide(s, Filters(), None, None)
    assert g["legend"] and g["opponent"] and g["legend"] != g["opponent"]
    assert g["battlefields"] and g["sideboard"]
    assert all(0 <= r["fit"] <= 1 for r in g["sideboard"] + g["battlefields"])
    assert [r["score"] for r in g["sideboard"]] == sorted((r["score"] for r in g["sideboard"]), reverse=True)
    # Domain-locked Decrees must be judged on the opponent's domains only
    for r in g["sideboard"]:
        if r["why"].startswith("Only hits"):
            assert r["fit"] in (0.0, 1.0)


@pytest.mark.skipif(not DB or not Path(DB).exists(), reason="set RIFTBOUND_DB to run against real data")
def test_wins_only_events_are_left_out_of_win_rates():
    from app import analytics
    from app.data import get_store
    from app.filters import Filters

    s = get_store()
    d = s.decks
    bad = d[~d["record_ok"]]
    assert len(bad) and (bad.groupby("tournament_id")["losses"].sum() == 0).all()
    assert (bad[["wr_wins", "wr_losses", "wr_draws"]].sum() == 0).all()
    leg = analytics.legends_overview(s, Filters())["legends"]
    assert all(r["wins"] <= r["losses"] * 3 + 50 for r in leg)  # no wins-only inflation
    snap = analytics.legend_snapshot(s, Filters())
    assert snap["notes"]["wins_only_decks"] == int((~analytics.filter_decks(s, Filters())["record_ok"]).sum())
    for c in snap["legends"]:
        assert c["lists"] >= snap["notes"]["min_lists"]
        assert all(g["inclusion"] <= 0.5 and g["z"] >= 1 for g in c["gems"])
        assert all(p["inclusion"] >= 0.4 and p["z"] <= -1 for p in c["pitfalls"])
        assert not {b["legend"] for b in c["best"]} & {w["legend"] for w in c["worst"]}
