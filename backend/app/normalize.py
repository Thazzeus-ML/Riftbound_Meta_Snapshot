"""Canonical card-name normalization.

`norm_key` collapses punctuation, curly quotes, accents and the catalog's
"Name - Title" style into one comparable key, so "Ahri - Alluring",
"Ahri, Alluring" and "Ahri — Alluring" all resolve to the same card.
"""
from __future__ import annotations

import re
import unicodedata

_DASHES = dict.fromkeys(map(ord, "‐‑‒–—―−"), "-")
_QUOTES = dict.fromkeys(map(ord, "‘’‛ʼ`´"), "'")


def clean_display(name: str) -> str:
    """Human-readable canonical spelling: 'Ahri - Alluring' -> 'Ahri, Alluring'."""
    s = unicodedata.normalize("NFKC", str(name)).translate(_DASHES).translate(_QUOTES)
    s = re.sub(r"\s*\((?:[^)]*)\)\s*$", "", s)  # drop trailing printing tag "(Metal ...)"
    s = re.sub(r"\s+-\s+Starter$", "", s, flags=re.I)
    s = re.sub(r"\s+-\s+", ", ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def norm_key(name: str) -> str:
    s = clean_display(name)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = s.lower().replace("-", " ")
    s = re.sub(r"[^a-z0-9, ]", "", s)
    s = re.sub(r"\s*,\s*", ", ", s)
    return re.sub(r"\s+", " ", s).strip()
