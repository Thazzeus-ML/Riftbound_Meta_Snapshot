# Riftbound Deck Lab (local only)

Two static pages for building decks and playtesting them solo. No server, no build step, nothing deployed:
open `deckbuilder.html` (or `index.html`) straight from disk in Chrome, Edge or Firefox.

| Page | What it does |
|---|---|
| `deckbuilder.html` | Search the card pool, build a deck, see a live rules check, energy curve and sample hands. Import a list as text or JSON, copy any post-ban Top-8 list from the meta database, export to text or JSON. |
| `sandbox.html` | Playtest a saved deck, either solo (goldfish) or **against a second deck**, either one of your saved decks or a tournament Top-8 list. Against a deck you play both sides on one screen: each player has a hand, base, runes, piles and points, and both share the two battlefields. Setup shuffles, draws 4 and lets each player mulligan up to 2. Each turn readies everything, scores held battlefields, channels 2 runes (3 on the second player’s first turn) and draws 1. **Pass turn** switches players. Drag cards between zones or click them for actions, track damage, might changes, buffs, facedown cards, tokens and control changes, hide the opponent’s hand if you like, and undo anything. The game survives a page refresh. |

Decks are saved in the browser’s `localStorage`, so the sandbox sees every deck the builder saves (same browser, same folder).
If a browser keeps storage separate for each file (some do for `file://` pages), serve the folder instead:
`python -m http.server -d sandbox 8765` and open http://127.0.0.1:8765.

Use **Export → Download all decks** to back them up or move them to another browser; **Import** reads the file back.

## Rules the deckbuilder checks

* One legend; its two domains are the deck’s identity. Every main deck and sideboard card, and every rune, must be in those domains (colorless cards are always allowed).
* A chosen champion: a champion unit with the legend’s champion tag. It starts in the champion zone and counts toward the main deck.
* Main deck of exactly 40 cards (chosen champion included). More than 40 is a warning, since casual play allows it.
* At most 3 copies of a card by name, counting main deck, sideboard and chosen champion together.
* Signature cards must belong to the legend’s champion, and at most 3 in total.
* 12 runes; 3 different battlefields (no token battlefields); sideboard of at most 10 (July 2026 tournament rules).
* No banned cards (the Nov 23 ban list plus cards the card database marks banned).

Every post-ban Top-8 list in the bundled data passes except one 39-card list.

## Card data

`data/rb-data.js` holds the card catalog (one printing per card, with rules text and image links) and the post-ban Top-8 decklists.
Regenerate it after a new scrape:

```bash
python scripts/export_sandbox_data.py --db /path/to/riftbound_meta.db
```

Card images load from the card database’s CDN, so they need an internet connection. Offline (or with **Card images** turned off)
cards are drawn as text frames with cost, might, domains and rules text.

## Tests

```bash
node --test sandbox/tests/rules.test.js
```
