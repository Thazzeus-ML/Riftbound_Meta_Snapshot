from __future__ import annotations

import numpy as np


def wilson(k: np.ndarray | float, n: np.ndarray | float, z: float = 1.96):
    """Wilson score interval for a binomial proportion. Works on arrays."""
    k = np.asarray(k, dtype=float)
    n = np.asarray(n, dtype=float)
    with np.errstate(divide="ignore", invalid="ignore"):
        p = np.where(n > 0, k / n, np.nan)
        denom = 1 + z**2 / n
        centre = (p + z**2 / (2 * n)) / denom
        half = z * np.sqrt(p * (1 - p) / n + z**2 / (4 * n**2)) / denom
        lo = np.where(n > 0, centre - half, np.nan)
        hi = np.where(n > 0, centre + half, np.nan)
    return p, lo, hi


def tier(conv_x: float | None) -> str:
    if conv_x is None or not np.isfinite(conv_x):
        return "n/a"
    if conv_x >= 1.20:
        return "Strong"
    if conv_x >= 0.80:
        return "Average"
    return "Weak"


def clean(v):
    """JSON-safe float."""
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return v
    return None if not np.isfinite(f) else round(f, 6)
