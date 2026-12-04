import os
from pathlib import Path

import numpy as np
import pytest

from app.nash import bootstrap, solve_nash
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


DB = os.getenv("RIFTBOUND_DB")


@pytest.mark.skipif(not DB or not Path(DB).exists(), reason="set RIFTBOUND_DB to run against real data")
def test_real_data_smoke():
    from fastapi.testclient import TestClient
    from app.main import app
    with TestClient(app) as c:
        for url in ["/api/meta", "/api/legends", "/api/matchups", "/api/nash?iterations=20", "/api/shift", "/api/explorer",
                    "/api/audit", "/api/sideboard", "/api/staples", "/api/decks?card=Yi,%20Honed", "/api/domain-leaders"]:
            r = c.get(url)
            assert r.status_code == 200, url
        assert c.get("/api/decks?card=Yi,%20Honed").json()["total"] >= 1
