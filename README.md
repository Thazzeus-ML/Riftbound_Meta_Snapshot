# Riftbound Meta Snapshot

Showcases current Riftbound meta statistics: an interactive competitive meta-analysis dashboard for **Set 5: Radiance**.

**Live site:** https://thazzeus-ml.github.io/Riftbound_Meta_Snapshot/

## Two ways to run it

| | Hosted (GitHub Pages) | Local (FastAPI) |
|---|---|---|
| Data | `frontend/public/data/snapshot.json`, exported from your `.db` | your `.db` (or Parquet files) directly |
| Analytics | TypeScript engine in the browser (`frontend/src/engine`) | Python / pandas / SciPy (`backend/app`) |
| Deploy | push to `main` → `.github/workflows/pages.yml` | `./run.sh /path/to/riftbound_meta.db` |

Both modes return identical JSON for every view. `scripts/parity_check.mts` compares them on real data: 133,750 values across 5 filter sets and 15 endpoints, with only 2 tie-order differences. The one place they can differ is the **Nash point solution when the matrix has several equilibria** (many cells at the 50% default). SciPy's HiGHS and the in-browser simplex can then pick different, equally valid equilibria, and bootstrap resamples use different random streams.

### Refreshing the hosted data

```bash
pip install -r backend/requirements.txt
python scripts/export_snapshot.py --db /path/to/riftbound_meta.db      # writes frontend/public/data/snapshot.json
git add frontend/public/data/snapshot.json && git commit -m "Refresh meta snapshot" && git push
```

The Pages workflow rebuilds and redeploys on every push to `main`. The raw `.db` is never committed. The snapshot only contains the tables the dashboard needs (decks, decklists, card catalog, matchup aggregates). Those include player names as they appear in public tournament results.

To verify the browser engine after changing analytics code: start the API (`./run.sh …`), then run `npx tsx scripts/parity_check.mts` from the repo root.

A local, dark-mode meta-analysis app over your scraper output (`riftbound_meta.db` or the Parquet exports).

* **Backend:** Python 3.10+ · FastAPI · pandas · SciPy (HiGHS LP). Loads the data once at startup, read-only, into typed in-memory frames, so every filter change is an in-memory query (typically 10–150 ms; the Nash bootstrap is ~0.5 s per 200 resamples).
* **Frontend:** React 19 · TypeScript · Vite · Tailwind · ECharts · TanStack Query. `run.sh` builds it on first run (needs Node 18+).

## Local deckbuilder and sandbox

`sandbox/` has two static pages that run from disk with no server: a **deckbuilder** with a live Riftbound rules check and a **goldfish sandbox** to playtest saved decks. Open `sandbox/deckbuilder.html` in a browser. They are not part of the GitHub Pages site. See [`sandbox/README.md`](sandbox/README.md).

## Local quick start

```bash
# macOS / Linux
./run.sh /path/to/riftbound_meta.db          # → http://127.0.0.1:8000

# Windows (PowerShell)
.\run.ps1 C:\path\to\riftbound_meta.db
```

`run.sh` creates `.venv`, installs `backend/requirements.txt`, builds the UI if needed, and serves the API and UI from one process. You can also drop the `.db` into `data/` and just run `./run.sh`.

### Manual / dev mode (hot reload)

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
cd backend && RIFTBOUND_DB=/path/to/riftbound_meta.db uvicorn app.main:app --reload     # API on :8000

cd frontend && npm install && npm run dev                                                # UI on :5173, proxies /api → :8000
```

### Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `RIFTBOUND_DB` | `data/riftbound_meta.db` | SQLite file (opened `mode=ro&immutable=1`). |
| `RIFTBOUND_SOURCE` | `sqlite` | `parquet` to read `tournaments/decks/deck_cards/cards/matchup_aggregates/matches.parquet` instead. |
| `RIFTBOUND_PARQUET_DIR` | folder of the DB | Where the `.parquet` files live. If the DB is also present, its `raw_snapshots` card dump is still used for the catalog. |
| `RIFTBOUND_SET5_START` | `2026-10-23` | Start of Set 5 for untagged tournaments. |
| `RIFTBOUND_BAN_DATE` | `2026-11-23` | Ban effective date for untagged tournaments. |

The ban list and card-name aliases are in `backend/app/config.py` (`BANNED_CARDS`, `BANNED_BATTLEFIELDS`, `CARD_ALIASES`).

## What's in the app

| Tab | Contents |
|---|---|
| **Global filter bar** | Format / ban window (Post-Ban, Pre-Ban, All Set 5, Custom date range + format tags) · min decks per legend/card · min games per matchup cell · Top-8 definition (`made_top_cut == 1` or `… OR final_rank ≤ 8`) · Nov 23 bans Include / Flag / Exclude · canonical card-name toggle · card lookup that shows raw → canonical mapping and jumps to matching decklists. |
| **Meta overview** | Meta share, match WR with 95% Wilson interval, legend table (Top-8 rate, conv_x, tier). |
| **Matchup matrix** | N×N heatmap (row WR vs column, diverging scale, grey = below min games). Clicking a cell shows the head-to-head record, n, Wilson CI, the mirror view, and the row legend's full matchup spread with CIs. |
| **Matchup guide** | Pick your legend and an opponent (or click **Open matchup guide** on any matrix cell). Shows the head-to-head WR with Wilson CI and a confidence level, every opponent's WR for your legend, a **suggested starting battlefield** (with what the opponent usually registers), a ranked **sideboard plan** (Bring in / Flex / Leave out, with the reason), main-deck cards to side out, and a deck-shape comparison. |
| **Nash & bootstrap** | Symmetric zero-sum LP (`scipy.optimize.linprog`, HiGHS dual simplex) over the active matrix. Toggle legends in/out, change min games / legends / resamples, re-seed; it re-solves live. Bootstrap = binomial resampling of every matchup cell → mean share, std dev, 5th–95th percentile whiskers, % of resamples in equilibrium, meta share overlay, and Overplayed / Underplayed / High-stability flags. ★ marks your watchlist legends. |
| **Pre vs Post-Ban** | Side-by-side share bars, diverging Δ meta share (pp) and Δ conv_x charts, full table. Has its own Top-8 fallback toggle. |
| **Legend & card explorer** | Legend selector + domain filter (Fury, Calm, Mind, Body, Chaos, Order, Colorless). Energy curve (0–7+, Top-8 vs Non-Top-8 avg copies), zone breakdown, card-type breakdown, conversion scatter + table (Strong ≥ 1.20x, Average 0.80–1.19x, Weak < 0.80x), domain leaders (reproduces `top_domain_cards_set5_postban.csv`), and the **Data audit** tab (catalog match rates, aliased names, unmatched cards, coverage by era). |
| **Card type filter** | Unit / Spell / Gear / Battlefield chips on every card table (conversion, domain leaders, sideboard tech, staples, matchup sideboard). The choice carries across tabs. |
| **Sideboard & staples** | Top-8 sideboard tech (Top-8 inclusion %, avg copies, distinct legends, top legends) and the cross-domain staple finder (min legends, conv_x ≥ 1.15x or inclusion ≥ X%). |
| **Decklists** | Filter by legend, contained card, Top-8, legality, player/event; record summary; click a row for the full list grouped by zone with banned cards flagged and "scraped as" names shown. |

Every chart has hover tooltips; bars, points, rows and cells are clickable and cross-link to the explorer or decklists.

## Metric definitions

* **Top-8:** `made_top_cut == 1` (default) or `made_top_cut == 1 OR final_rank ≤ 8` (fallback toggle).
* **Legend conv_x** = legend Top-8 rate ÷ field Top-8 rate (same window/filters).
* **Card conv_x** = Top-8 rate of decks running the card ÷ baseline, where the baseline is the selected legend's Top-8 rate, or the field's when no legend is selected. Verified to reproduce your CSV (e.g. Punch First main: 432 decks, 25.5%, 1.01x, 2.60 avg copies).
* **Match WR** = (wins + ½ draws) ÷ games; **Wilson** 95% score interval on the same.
* **Nash:** payoff `P[i,j] − 0.5`; cells with fewer games than the slider are treated as 50%. Bootstrap shares below 0.1% count as "not in equilibrium".
* **Eras:** a tournament's `format_tag` wins when it starts with "Set 5"; otherwise it's bucketed by date using the two dates above.
* **Card names:** `"Name - Title"` → `"Name, Title"`, curly quotes/dashes/accents folded, printing tags like `(Metal)` and `- Starter` dropped; then exact → alias → unique-suffix match (`"Yi, Honed"` → `"Master Yi, Honed"`).

### How the matchup guide scores cards

There is no game-level record of which sideboard card or battlefield was used against which opponent (`matches` is empty), so the guide uses a transparent proxy instead of a measured per-matchup result:

* **Rules-text roles** (`backend/app/roles.py`): each card's dotgg rules text is tagged once (gear removal, counter / spell tax, protection, sweeper, unit removal, big-unit removal, hand disruption, or a Decree-style card that only hits one domain).
* **Opponent profile:** the opponent legend's main decks are pooled into a deck shape (unit / spell / gear share, share of ≤2-Might and 5+-Might units, Champion units, Ambush and Hidden cards, average cost), compared with the field average.
* **Sideboard fit** = 0.5 + 0.2 × (opponent feature − field mean) ÷ field std, clipped to 0.05–0.95. Domain-locked cards score 1 if the opponent has that domain, 0 if not. **Score** = 55% fit + 30% how often your legend's players run it + 15% win-rate lift (lists with vs without, shrunk toward 0).
* **Battlefield fit** compares your deck shape with the opponent's for whatever the battlefield rewards (both players use it). **Score** = 50% fit + 30% pick rate + 20% lift. The top row is the suggested Game 1 pick.
* Lift is computed across all opponents (about 6 games per deck), so treat it as a tie-breaker. The guide shows a High / Medium / Low confidence level from head-to-head games and decklist counts.

## Things to know about the current export

* **Decklists exist only for Set 5 Post-Ban** (1,693 decks). The 9,157 Pre-Ban decks have placements and records but no cards, so card views are empty for Pre-Ban and Pre-Ban decks show legality "unknown". Legend-level comparisons (share, conv_x, WR) work for both eras.
* **Matchup data is Post-Ban only**: `matchup_aggregates` holds one Riftools scrape (2026-12-04) for `Set 5 Post-Ban`, and `matches` is empty. The matrix and Nash tabs show an explanation for Pre-Ban. When `matches` gets filled, the app adds those games automatically (per era, per filter). If you scrape aggregates again, only the latest `scraped_date` per (site, format) is used so snapshots aren't double counted.
* The `cards` table types every card as `Unit` and has no domains for multicolor cards. The app builds its catalog from the dotgg card dump in `raw_snapshots` instead (real types, domains, costs) and falls back to `cards` if that snapshot is missing. Join rate on your data: 100% (819/819 names; 1 alias, 1 punctuation fix).
* No Post-Ban decklist contains a banned card, so "Exclude" currently removes nothing; the flag/exclude path is wired for future scrapes.

## Project layout

```
backend/
  app/config.py      eras, ban list, aliases, env settings
  app/data.py        read-only loaders (SQLite/Parquet), catalog build, name resolution, era + legality
  app/normalize.py   canonical name keys
  app/filters.py     global filter model shared by every endpoint
  app/stats.py       Wilson interval, tiers
  app/nash.py        LP solver + bootstrap
  app/analytics.py   every aggregate the UI shows
  app/main.py        FastAPI routes (+ serves frontend/dist)
  tests/             pytest (set RIFTBOUND_DB to also run the real-data smoke test)
frontend/src/
  api/               typed client + response types (routes to the in-browser engine when VITE_STATIC=1)
  engine/            TypeScript port of the analytics for the static site
  components/        Chart (ECharts wrapper), DataTable, FilterBar, UI atoms
  views/             one file per tab
  lib/               theme tokens, formatting, filter context
scripts/
  export_snapshot.py builds frontend/public/data/snapshot.json from a .db
  parity_check.mts   compares the browser engine with the Python API
.github/workflows/   pages.yml (deploy) and tests.yml (pytest + static build)
```

API docs are at `http://127.0.0.1:8000/docs` while the server runs.

```bash
cd backend && RIFTBOUND_DB=/path/to/riftbound_meta.db python -m pytest -q
```

## Legend snapshot and data handling

The **Legend snapshot** tab gives one card per legend with 20+ decklists: hidden gems and pitfall cards (with-vs-without win rate inside the legend, z-score badges), best and worst matchups (ranked by the Wilson interval), and the opposing Units, Spells and Gear that line up with its easiest and scariest matchups. Meta-wide panels list the top gems, pitfalls, lopsided matchups and the most feared and softest cards across the field.

* **Wins-only events.** Some events (the China City Challenges) publish wins but no losses or draws. Decks from any event whose records sum to zero losses and zero draws still count for meta share, Top-8 conversion and card inclusion, but are left out of every win rate. The data audit lists them.
* **Thin matchups in Nash.** Cells below the min-games filter now default to a log5 prior from each legend's overall win rate (shrunk by 30 pseudo-games), blended with their observed games at 10 pseudo-games. The Nash tab's "Thin matchups" toggle (`thin_cells=coin`) restores the old 50/50 behaviour.
