"""Runtime configuration. Everything is overridable with environment variables."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# --- Era boundaries -----------------------------------------------------------
# Tournaments whose format_tag already says "Set 5 Pre-Ban" / "Set 5 Post-Ban" use
# that tag. Untagged tournaments are bucketed by date with these boundaries.
SET5_START = date.fromisoformat(os.getenv("RIFTBOUND_SET5_START", "2026-10-23"))
BAN_DATE = date.fromisoformat(os.getenv("RIFTBOUND_BAN_DATE", "2026-11-23"))

ERA_PRE = "Set 5 Pre-Ban"
ERA_POST = "Set 5 Post-Ban"

# --- November 23, 2026 ban list ----------------------------------------------
BANNED_CARDS: list[str] = [
    "Riven, Broken Blade",
    "Zhonya's Hourglass",
    "Stellacorn Herder",
    "Nocturne, Horrifying",
    "Rhasa the Sunderer",
    "Brynhir Thundersong",
    "Dazzling Aurora",
    "Baited Hook",
]
BANNED_BATTLEFIELDS: list[str] = ["Emperor's Dais", "Star Spring"]

# --- Card-name aliases (applied after punctuation normalization) ---------------
# key and value are free text; both are normalized before matching.
CARD_ALIASES: dict[str, str] = {
    "Yi, Honed": "Master Yi, Honed",
}

DOMAINS = ["Fury", "Calm", "Mind", "Body", "Chaos", "Order", "Colorless"]


@dataclass(frozen=True)
class Settings:
    db_path: Path | None = field(default=None)
    parquet_dir: Path | None = field(default=None)
    source: str = "sqlite"  # "sqlite" | "parquet"
    frontend_dist: Path = ROOT / "frontend" / "dist"


def load_settings() -> Settings:
    db = os.getenv("RIFTBOUND_DB")
    pq = os.getenv("RIFTBOUND_PARQUET_DIR")
    source = os.getenv("RIFTBOUND_SOURCE", "sqlite" if db or not pq else "parquet").lower()
    default_data = ROOT / "data"
    db_path = Path(db).expanduser() if db else default_data / "riftbound_meta.db"
    pq_path = Path(pq).expanduser() if pq else (db_path.parent if db_path else default_data)
    return Settings(
        db_path=db_path,
        parquet_dir=pq_path,
        source=source,
        frontend_dist=Path(os.getenv("RIFTBOUND_FRONTEND_DIST", str(ROOT / "frontend" / "dist"))),
    )
