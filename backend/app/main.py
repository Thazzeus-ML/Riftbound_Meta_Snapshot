"""FastAPI entry point: `uvicorn app.main:app` (run from backend/)."""
from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import analytics, config
from .data import get_store
from .filters import Filters, filters_dep

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
settings = config.load_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    t = time.perf_counter()
    get_store()  # load + normalize once at startup so every request is in-memory
    logging.getLogger("riftbound").info("Data ready in %.2fs", time.perf_counter() - t)
    yield


app = FastAPI(title="Riftbound Meta Dashboard API", version="1.0.0", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/api/meta")
def meta():
    s = get_store()
    d = s.decks
    eras = d.groupby("era").agg(decks=("deck_id", "size"), with_lists=("has_list", "sum"), tournaments=("tournament_id", "nunique"),
                                first=("date", "min"), last=("date", "max")).reset_index()
    legends = d.groupby("legend_name").size().sort_values(ascending=False)
    cards = s.name_map[["raw_name", "canonical", "method"]].sort_values("canonical")
    dates = d["date"].dropna()
    return {
        "source": s.source_desc,
        "catalog_source": s.catalog_source,
        "ban_date": config.BAN_DATE.isoformat(),
        "set5_start": config.SET5_START.isoformat(),
        "eras": [{"era": r.era, "decks": int(r.decks), "with_lists": int(r.with_lists), "tournaments": int(r.tournaments),
                  "first": r.first.strftime("%Y-%m-%d") if r.first == r.first else None,
                  "last": r.last.strftime("%Y-%m-%d") if r.last == r.last else None} for r in eras.itertuples()],
        "formats": sorted(set(d["era"].dropna()) | set(d["format_tag"].dropna())),
        "date_min": dates.min().strftime("%Y-%m-%d") if len(dates) else None,
        "date_max": dates.max().strftime("%Y-%m-%d") if len(dates) else None,
        "legends": [{"legend": l, "decks": int(n), "domains": s.legend_domains(l)} for l, n in legends.items()],
        "domains": config.DOMAINS,
        "banned_cards": config.BANNED_CARDS,
        "banned_battlefields": config.BANNED_BATTLEFIELDS,
        "card_names": cards.to_dict("records"),
        "matchup_formats": sorted(s.matchup_aggregates["format_tag"].unique().tolist()) if len(s.matchup_aggregates) else [],
    }


@app.get("/api/legends")
def legends(f: Filters = Depends(filters_dep)):
    return analytics.legends_overview(get_store(), f)


@app.get("/api/matchups")
def matchups(f: Filters = Depends(filters_dep), top_n: int = Query(20, ge=2, le=80), min_legend_games: int = Query(30, ge=0)):
    return analytics.matchups(get_store(), f, top_n=top_n, min_legend_games=min_legend_games)


@app.get("/api/nash")
def nash(
    f: Filters = Depends(filters_dep),
    legends: list[str] = Query(default=[]),
    top_n: int = Query(20, ge=2, le=80),
    min_legend_games: int = Query(30, ge=0),
    iterations: int = Query(200, ge=0, le=2000),
    seed: int = 7,
    thin_cells: Literal["strength", "coin"] = "strength",
):
    return analytics.nash(get_store(), f, legends or None, min_legend_games, top_n, iterations, seed, thin_cells)


@app.get("/api/legend-snapshot")
def legend_snapshot(f: Filters = Depends(filters_dep)):
    return analytics.legend_snapshot(get_store(), f)


@app.get("/api/shift")
def shift(f: Filters = Depends(filters_dep)):
    return analytics.shift(get_store(), f)


@app.get("/api/explorer")
def explorer(
    f: Filters = Depends(filters_dep),
    legend: str | None = None,
    domain: str | None = None,
    curve_zones: list[str] = Query(default=["main"]),
):
    return analytics.legend_explorer(get_store(), f, legend, domain, curve_zones)


@app.get("/api/domain-leaders")
def domain_leaders(f: Filters = Depends(filters_dep), per_domain: int = Query(5, ge=1, le=50)):
    return analytics.domain_leaders(get_store(), f, per_domain)


@app.get("/api/audit")
def audit(f: Filters = Depends(filters_dep)):
    return analytics.audit(get_store(), f)


@app.get("/api/sideboard")
def sideboard(f: Filters = Depends(filters_dep)):
    return analytics.sideboard_tech(get_store(), f)


@app.get("/api/staples")
def staples(
    f: Filters = Depends(filters_dep),
    min_legends: int = Query(3, ge=1),
    min_conv: float = Query(1.15, ge=0),
    min_inclusion: float = Query(10.0, ge=0, le=100),
):
    return analytics.staples(get_store(), f, min_legends, min_conv, min_inclusion)


@app.get("/api/matchup-guide")
def matchup_guide(f: Filters = Depends(filters_dep), legend: str | None = None, opponent: str | None = None):
    return analytics.matchup_guide(get_store(), f, legend, opponent)


@app.get("/api/decks")
def decks(
    f: Filters = Depends(filters_dep),
    legend: str | None = None,
    card: str | None = None,
    top8_only: bool = False,
    legality: str | None = None,
    q: str | None = None,
    sort: str = "date",
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    return analytics.deck_search(get_store(), f, legend, card, top8_only, legality, q, sort, limit, offset)


@app.get("/api/decks/{deck_id}")
def deck(deck_id: int, f: Filters = Depends(filters_dep)):
    r = analytics.deck_detail(get_store(), deck_id, f)
    if r is None:
        raise HTTPException(404, "deck not found")
    return r


@app.get("/api/health")
def health():
    s = get_store()
    return {"ok": True, "source": s.source_desc, "decks": int(len(s.decks))}


# --- serve the built frontend (npm run build) from the same process --------------
if settings.frontend_dist.exists():
    app.mount("/assets", StaticFiles(directory=settings.frontend_dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = settings.frontend_dist / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(settings.frontend_dist / "index.html")
