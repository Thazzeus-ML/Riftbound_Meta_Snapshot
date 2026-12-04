"""Global filter model shared by every endpoint."""
from __future__ import annotations

from datetime import date
from typing import Literal

import pandas as pd
from fastapi import Query
from pydantic import BaseModel

from . import config
from .data import DataStore

Era = Literal["post", "pre", "all_set5", "custom"]
BannedMode = Literal["include", "flag", "exclude"]
Top8Mode = Literal["cut", "cut_or_rank"]


class Filters(BaseModel):
    era: Era = "post"
    date_from: date | None = None
    date_to: date | None = None
    formats: list[str] = []
    min_decks: int = 5
    min_games: int = 10
    normalize: bool = True
    banned: BannedMode = "flag"
    top8: Top8Mode = "cut"

    @property
    def top8_col(self) -> str:
        return "top8_cut" if self.top8 == "cut" else "top8_rank"

    @property
    def card_col(self) -> str:
        return "canonical" if self.normalize else "card_raw"

    def eras(self) -> list[str] | None:
        return {"post": [config.ERA_POST], "pre": [config.ERA_PRE], "all_set5": [config.ERA_PRE, config.ERA_POST]}.get(self.era)


def filters_dep(
    era: Era = "post",
    date_from: date | None = None,
    date_to: date | None = None,
    formats: list[str] = Query(default=[]),
    min_decks: int = Query(5, ge=1, le=500),
    min_games: int = Query(10, ge=0, le=1000),
    normalize: bool = True,
    banned: BannedMode = "flag",
    top8: Top8Mode = "cut",
) -> Filters:
    return Filters(
        era=era, date_from=date_from, date_to=date_to, formats=formats, min_decks=min_decks,
        min_games=min_games, normalize=normalize, banned=banned, top8=top8,
    )


def filter_decks(store: DataStore, f: Filters) -> pd.DataFrame:
    d = store.decks
    eras = f.eras()
    m = pd.Series(True, index=d.index)
    if eras is not None:
        m &= d["era"].isin(eras)
    else:  # custom
        if f.formats:
            m &= d["era"].isin(f.formats) | d["format_tag"].isin(f.formats)
    if f.date_from:
        m &= d["date"] >= pd.Timestamp(f.date_from)
    if f.date_to:
        m &= d["date"] <= pd.Timestamp(f.date_to)
    if f.banned == "exclude":
        m &= d["legality"] != "banned"
    return d[m]


def filter_deck_cards(store: DataStore, decks: pd.DataFrame, f: Filters) -> pd.DataFrame:
    dc = store.deck_cards
    dc = dc[dc["deck_id"].isin(decks["deck_id"])].copy()
    dc["card"] = dc[f.card_col]
    dc["is_banned"] = dc["key"].isin(store.banned_keys)
    return dc
