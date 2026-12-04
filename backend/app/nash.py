"""Zero-sum Nash equilibrium over a legend matchup matrix, plus bootstrap stability."""
from __future__ import annotations

import numpy as np
from scipy.optimize import linprog


def solve_nash(P: np.ndarray) -> tuple[np.ndarray, float]:
    """P[i, j] = probability row legend i beats column legend j.

    Solves max_x min_j sum_i x_i (P[i, j] - 0.5) with the HiGHS simplex, i.e. the
    row player's maximin mixed strategy in the symmetric zero-sum metagame.
    Returns (strategy, game value relative to 50%)."""
    k = P.shape[0]
    A = P - 0.5
    c = np.zeros(k + 1)
    c[-1] = -1.0  # maximise v
    A_ub = np.hstack([-A.T, np.ones((k, 1))])  # v - x·A[:, j] <= 0 for every column j
    b_ub = np.zeros(k)
    A_eq = np.hstack([np.ones((1, k)), np.zeros((1, 1))])
    bounds = [(0, None)] * k + [(None, None)]
    res = linprog(c, A_ub=A_ub, b_ub=b_ub, A_eq=A_eq, b_eq=[1.0], bounds=bounds, method="highs-ds")
    if not res.success:
        res = linprog(c, A_ub=A_ub, b_ub=b_ub, A_eq=A_eq, b_eq=[1.0], bounds=bounds, method="highs")
    x = np.clip(res.x[:k], 0, None)
    x = x / x.sum() if x.sum() > 0 else np.full(k, 1 / k)
    return x, float(res.x[-1])


THIN_CELL_WEIGHT = 10.0  # pseudo-games the strength prior is worth in a thin cell


def strength_prior(legends: list[str], cells: dict[tuple[str, str], tuple[float, float]]) -> np.ndarray:
    """Expected P[i, j] from each legend's overall win rate (log5), used where a matchup
    has too few games. Overall rates are shrunk toward 50% by 30 pseudo-games."""
    tot: dict[str, list[float]] = {}
    for (a, _), (s, n) in cells.items():
        t = tot.setdefault(a, [0.0, 0.0])
        t[0] += s
        t[1] += n
    r = [(tot.get(a, [0.0, 0.0])[0] + 15.0) / (tot.get(a, [0.0, 0.0])[1] + 30.0) for a in legends]
    k = len(legends)
    P = np.full((k, k), 0.5)
    for i in range(k):
        for j in range(k):
            if i != j:
                num = r[i] * (1 - r[j])
                den = num + r[j] * (1 - r[i])
                P[i, j] = num / den if den > 0 else 0.5
    return P


def build_matrix(legends: list[str], cells: dict[tuple[str, str], tuple[float, float]], min_games: int,
                 prior: np.ndarray | None = None) -> np.ndarray:
    """cells[(a, b)] = (score_for_a, n). Cells below min_games fall back to the prior
    (blended with their few observed games), or to a coin flip when prior is None."""
    k = len(legends)
    P = np.full((k, k), 0.5)
    for i, a in enumerate(legends):
        for j, b in enumerate(legends):
            if i == j:
                continue
            s, n = cells.get((a, b), (0.0, 0.0))
            if n >= max(min_games, 1):
                P[i, j] = s / n
            elif prior is not None:
                P[i, j] = (s + THIN_CELL_WEIGHT * prior[i, j]) / (n + THIN_CELL_WEIGHT)
    return P


def bootstrap(
    legends: list[str],
    cells: dict[tuple[str, str], tuple[float, float]],
    min_games: int,
    iterations: int = 200,
    seed: int = 7,
    threshold: float = 1e-3,
    base: np.ndarray | None = None,
):
    """Resample every matchup cell's games (binomial bootstrap, keeping P[a,b] + P[b,a] = 1)
    and re-solve. Returns the (iterations x k) matrix of equilibrium shares."""
    rng = np.random.default_rng(seed)
    k = len(legends)
    pairs = []
    for i in range(k):
        for j in range(i + 1, k):
            s, n = cells.get((legends[i], legends[j]), (0.0, 0.0))
            if n >= max(min_games, 1):
                pairs.append((i, j, int(round(n)), s / n))
    out = np.zeros((iterations, k))
    for it in range(iterations):
        P = base.copy() if base is not None else np.full((k, k), 0.5)
        for i, j, n, p in pairs:
            w = rng.binomial(n, p) / n
            P[i, j], P[j, i] = w, 1 - w
        out[it], _ = solve_nash(P)
    out[out < threshold] = 0.0
    return out
