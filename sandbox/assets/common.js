/* Shared code for the local deckbuilder and sandbox: card lookup, deck storage, deck rules, card rendering.
   Plain script (no modules) so the pages also work when opened straight from disk (file://). */
(function () {
  'use strict'
  const DATA = window.RB_DATA
  if (!DATA) {
    document.body.innerHTML = '<p style="padding:24px">Card data missing: <code>sandbox/data/rb-data.js</code> was not found. Run <code>python scripts/export_sandbox_data.py --db path/to/riftbound_meta.db</code>.</p>'
    throw new Error('RB_DATA missing')
  }

  const DOMAINS = ['Fury', 'Calm', 'Mind', 'Body', 'Chaos', 'Order']
  const DOMAIN_COLORS = { Fury: '#eb6263', Calm: '#00a888', Mind: '#338ced', Body: '#e76624', Chaos: '#9887ef', Order: '#d28e05', Colorless: '#9c9c9c' }
  const TYPE_ORDER = ['Legend', 'Unit', 'Spell', 'Gear', 'Battlefield', 'Rune']
  const RULES = { mainSize: 40, copies: 3, signatures: 3, runes: 12, battlefields: 3, sideboard: 10 }

  const cards = DATA.cards
  const byId = Object.create(null)
  const byKey = Object.create(null)
  for (const c of cards) {
    byId[c.id] = c
    byKey[c.key] = c
  }
  const playable = cards.filter((c) => c.super !== 'Token')
  const tokens = cards.filter((c) => c.super === 'Token' && (c.type === 'Unit' || c.type === 'Gear'))
  const legends = playable.filter((c) => c.type === 'Legend').sort((a, b) => a.name.localeCompare(b.name))
  // One rune card per domain (first printing), used for rune counters.
  const runeFor = {}
  for (const c of playable) if (c.type === 'Rune' && c.dom[0] && !runeFor[c.dom[0]]) runeFor[c.dom[0]] = c

  function normKey(name) {
    return String(name || '')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[‐‑‒–—―−]/g, '-').replace(/[‘’‛ʼ`´]/g, "'")
      .replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+-\s+Starter$/i, '').replace(/\s+-\s+/g, ', ')
      .toLowerCase().replace(/-/g, ' ').replace(/[^a-z0-9, ]/g, '').replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').trim()
  }
  function findByName(name) {
    const k = normKey(name)
    if (byKey[k]) return byKey[k]
    const cands = playable.filter((c) => c.key.endsWith(' ' + k))
    return cands.length === 1 ? cands[0] : null
  }
  const champTag = (legend) => (legend && legend.tags && legend.tags[0]) || null
  const isChampionFor = (c, legend) => c && c.type === 'Unit' && /Champion/.test(c.super) && legend && c.tags.includes(champTag(legend))
  const championsFor = (legend) => playable.filter((c) => isChampionFor(c, legend)).sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0))
  const inIdentity = (c, legend) => !legend || c.dom.every((d) => legend.dom.includes(d))
  const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0)

  // ---------------------------------------------------------------- decks
  function blankDeck(name) {
    return { id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name || 'New deck', legend: null, champion: null,
      main: {}, side: {}, runes: {}, bf: [], notes: '', updated: Date.now() }
  }
  function normalizeDeck(d) {
    const out = Object.assign(blankDeck(), d || {})
    for (const z of ['main', 'side', 'runes']) {
      const clean = {}
      for (const [id, q] of Object.entries(out[z] || {})) if (byId[id] && q > 0) clean[id] = Math.floor(q)
      out[z] = clean
    }
    out.bf = (out.bf || []).filter((id) => byId[id])
    if (out.legend && !byId[out.legend]) out.legend = null
    if (out.champion && !byId[out.champion]) out.champion = null
    return out
  }

  const STORE_KEY = 'riftbound.sandbox.decks.v1'
  const Store = {
    all() {
      try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') } catch (e) { return {} }
    },
    list() { return Object.values(this.all()).sort((a, b) => b.updated - a.updated) },
    get(id) { const d = this.all()[id]; return d ? normalizeDeck(d) : null },
    save(deck) {
      const all = this.all()
      deck.updated = Date.now()
      all[deck.id] = deck
      localStorage.setItem(STORE_KEY, JSON.stringify(all))
    },
    remove(id) { const all = this.all(); delete all[id]; localStorage.setItem(STORE_KEY, JSON.stringify(all)) },
  }

  // ---------------------------------------------------------------- rules
  /** Returns [{level: 'error'|'warn'|'ok', msg}] for a deck. Rules follow the Riftbound deck construction and tournament rules. */
  function validate(deck) {
    const out = []
    const err = (msg) => out.push({ level: 'error', msg })
    const warn = (msg) => out.push({ level: 'warn', msg })
    const legend = byId[deck.legend]
    const names = (ids) => ids.map((id) => byId[id].name).join(', ')

    if (!legend) err('Pick a legend. It sets the deck’s two domains.')
    else if (legend.type !== 'Legend') err(`${legend.name} is not a legend.`)

    const champ = byId[deck.champion]
    if (!champ) err('Pick a chosen champion (a champion unit of your legend).')
    else if (legend && !isChampionFor(champ, legend)) err(`${champ.name} is not a ${champTag(legend)} champion unit, so it can’t be the chosen champion.`)

    const mainCount = sum(deck.main) + (champ ? 1 : 0)
    if (mainCount < RULES.mainSize) err(`Main deck has ${mainCount}/${RULES.mainSize} cards (chosen champion included).`)
    else if (mainCount > RULES.mainSize) warn(`Main deck has ${mainCount} cards. Tournament decks must be exactly ${RULES.mainSize}.`)

    // Copy limit by card name across main, chosen champion and sideboard.
    const copies = {}
    const addCopies = (id, q) => { const n = byId[id].name; copies[n] = (copies[n] || 0) + q }
    for (const [id, q] of Object.entries(deck.main)) addCopies(id, q)
    for (const [id, q] of Object.entries(deck.side)) addCopies(id, q)
    if (champ) addCopies(champ.id, 1)
    const over = Object.entries(copies).filter(([, q]) => q > RULES.copies)
    if (over.length) err(`More than ${RULES.copies} copies (main + sideboard + chosen champion): ${over.map(([n, q]) => `${n} ×${q}`).join(', ')}.`)

    const deckIds = [...new Set([...Object.keys(deck.main), ...Object.keys(deck.side)])]
    const wrongType = deckIds.filter((id) => ['Legend', 'Rune', 'Battlefield'].includes(byId[id].type) || byId[id].super === 'Token')
    if (wrongType.length) err(`Not allowed in the main deck or sideboard: ${names(wrongType)}.`)

    if (legend) {
      const off = deckIds.filter((id) => !inIdentity(byId[id], legend))
      if (champ && !inIdentity(champ, legend)) off.push(champ.id)
      if (off.length) err(`Outside ${legend.dom.join('/')}: ${names(off)}.`)
      const sigs = deckIds.filter((id) => /Signature/.test(byId[id].super))
      const wrongSig = sigs.filter((id) => !byId[id].tags.includes(champTag(legend)))
      if (wrongSig.length) err(`Signature cards must belong to ${champTag(legend)}: ${names(wrongSig)}.`)
      const sigCount = sigs.reduce((a, id) => a + (deck.main[id] || 0) + (deck.side[id] || 0), 0)
      if (sigCount > RULES.signatures) err(`${sigCount} signature cards; the limit is ${RULES.signatures} in total.`)
    }

    const runeCount = sum(deck.runes)
    if (runeCount !== RULES.runes) err(`Rune deck has ${runeCount}/${RULES.runes} runes.`)
    const badRunes = Object.keys(deck.runes).filter((id) => byId[id].type !== 'Rune' || (legend && !inIdentity(byId[id], legend)))
    if (badRunes.length) err(`Runes must match the legend’s domains: ${names(badRunes)}.`)

    const bfNames = deck.bf.map((id) => byId[id].name)
    if (deck.bf.length !== RULES.battlefields) err(`Pick ${RULES.battlefields} battlefields (${deck.bf.length} chosen).`)
    if (new Set(bfNames).size !== bfNames.length) err('Battlefields must all be different.')
    const badBf = deck.bf.filter((id) => byId[id].type !== 'Battlefield' || byId[id].super === 'Token')
    if (badBf.length) err(`Not a starting battlefield: ${names(badBf)}.`)

    const sideCount = sum(deck.side)
    if (sideCount > RULES.sideboard) err(`Sideboard has ${sideCount} cards; the limit is ${RULES.sideboard}.`)

    const allIds = [...deckIds, ...deck.bf, deck.legend, deck.champion].filter(Boolean)
    const banned = [...new Set(allIds.filter((id) => byId[id] && byId[id].banned))]
    if (banned.length) err(`Banned: ${names(banned)}.`)

    if (!out.length) out.push({ level: 'ok', msg: 'Deck is legal for constructed play.' })
    return out
  }

  // ---------------------------------------------------------------- text import / export
  function deckToText(deck) {
    const L = []
    const line = (id, q) => `${q} ${byId[id].name}`
    const sorted = (o) => Object.entries(o).sort((a, b) => cmpCards(byId[a[0]], byId[b[0]]))
    if (deck.legend) L.push(`Legend: ${byId[deck.legend].name}`)
    if (deck.champion) L.push(`Champion: ${byId[deck.champion].name}`)
    L.push('', 'Main Deck:')
    for (const [id, q] of sorted(deck.main)) L.push(line(id, q))
    L.push('', 'Battlefields:')
    for (const id of deck.bf) L.push(line(id, 1))
    L.push('', 'Runes:')
    for (const [id, q] of sorted(deck.runes)) L.push(line(id, q))
    if (sum(deck.side)) {
      L.push('', 'Sideboard:')
      for (const [id, q] of sorted(deck.side)) L.push(line(id, q))
    }
    return L.join('\n')
  }

  /** Parses "Legend: X / Champion: X / 3 Card Name" lists with section headers. Returns {deck, unknown}. */
  function textToDeck(text, name) {
    const deck = blankDeck(name)
    const unknown = []
    let section = 'main'
    for (let raw of String(text).split(/\r?\n/)) {
      raw = raw.trim()
      if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue
      const head = raw.match(/^(legend|champion|chosen champion|main(?: deck)?|deck|battlefields?|runes?|rune deck|side ?board|sideboard)\s*:?\s*(.*)$/i)
      if (head && (raw.includes(':') || !head[2])) {
        const h = head[1].toLowerCase()
        const rest = head[2].trim()
        if (h === 'legend' || h.endsWith('champion')) {
          if (rest) {
            const c = findByName(rest.replace(/^1\s*x?\s+/i, ''))
            if (!c) unknown.push(rest)
            else if (h === 'legend') deck.legend = c.id
            else deck.champion = c.id
          }
          section = h === 'legend' ? 'main' : 'main'
          continue
        }
        section = h.startsWith('battle') ? 'bf' : h.startsWith('rune') ? 'runes' : h.startsWith('side') ? 'side' : 'main'
        if (!rest) continue
        raw = rest
      }
      const m = raw.match(/^(\d+)\s*x?\s+(.+)$/i) || raw.match(/^(.+?)\s+x\s*(\d+)$/i)
      let qty = 1
      let nm = raw
      if (m) { if (/^\d+$/.test(m[1])) { qty = +m[1]; nm = m[2] } else { nm = m[1]; qty = +m[2] } }
      const c = findByName(nm)
      if (!c) { unknown.push(nm); continue }
      if (c.type === 'Legend') { deck.legend = c.id; continue }
      if (c.type === 'Battlefield') { if (!deck.bf.includes(c.id)) deck.bf.push(c.id); continue }
      if (c.type === 'Rune') { deck.runes[c.id] = (deck.runes[c.id] || 0) + qty; continue }
      const zone = section === 'side' ? 'side' : 'main'
      deck[zone][c.id] = (deck[zone][c.id] || 0) + qty
    }
    // Lists without a "Champion:" line: take one copy of the first matching champion out of the main deck.
    const legend = byId[deck.legend]
    if (legend && !deck.champion) {
      const ch = Object.keys(deck.main).find((id) => isChampionFor(byId[id], legend))
      if (ch) { deck.champion = ch; deck.main[ch]--; if (!deck.main[ch]) delete deck.main[ch] }
    }
    return { deck, unknown }
  }

  function metaToDeck(m) {
    const legend = byId[m.legend]
    const d = blankDeck(`${legend ? legend.name.split(',')[0] : 'Deck'} · ${m.player || 'meta'} #${m.rank ?? '?'}`)
    Object.assign(d, { legend: m.legend, champion: m.champion, main: { ...m.main }, side: { ...m.side }, runes: { ...m.runes }, bf: [...m.bf],
      notes: `${m.event} (${m.date}), rank ${m.rank ?? '?'}${m.players ? ' of ' + m.players : ''}. Imported from tournament results.` })
    return d
  }

  // ---------------------------------------------------------------- UI helpers
  function cmpCards(a, b) {
    return TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || (a.cost ?? 99) - (b.cost ?? 99) || a.name.localeCompare(b.name)
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
  const domColor = (c) => (c.dom.length ? DOMAIN_COLORS[c.dom[0]] : DOMAIN_COLORS.Colorless)
  const domBar = (c) => (c.dom.length > 1 ? `linear-gradient(${DOMAIN_COLORS[c.dom[0]]},${DOMAIN_COLORS[c.dom[1]]})` : domColor(c))

  const IMG_KEY = 'riftbound.sandbox.images'
  let showImages = localStorage.getItem(IMG_KEY) !== 'off'
  function setImages(on) { showImages = on; localStorage.setItem(IMG_KEY, on ? 'on' : 'off') }

  // Images come from the card database's CDN. When one can't load (offline, blocked), show a text face instead.
  const failedImg = new Set()
  function imgFailed(el, id) {
    failedImg.add(id)
    const tmp = document.createElement('div')
    tmp.innerHTML = faceHtml(byId[id])
    el.replaceWith(tmp.firstChild)
  }
  function faceHtml(c) {
    const stats = [c.cost != null ? `(${c.cost})` : '', c.power ? `◆${c.power}` : '', c.might != null ? `${c.might}⚔` : ''].filter(Boolean).join(' ')
    return `<div class="face"><div class="bar" style="background:${domBar(c)}"></div><div class="nm">${esc(c.name)}</div>
      <div class="ty">${esc(c.types.join(' / '))}${c.super ? ' · ' + esc(c.super) : ''}</div><div class="tx">${esc(c.text)}</div>
      <div class="stats"><span>${esc(stats)}</span><span class="muted">${esc(c.dom.join('/') || 'Colorless')}</span></div></div>`
  }
  /** Card tile HTML. opts: {badge, attrs, cls, dim} */
  function cardHtml(c, opts = {}) {
    const img = showImages && c.img && !failedImg.has(c.id) ? `<img loading="lazy" src="${esc(c.img)}" alt="${esc(c.name)}" onerror="RB.imgFailed(this,'${esc(c.id)}')">` : faceHtml(c)
    return `<div class="card ${opts.cls || ''}${opts.dim ? ' dim' : ''}" data-id="${esc(c.id)}" ${opts.attrs || ''}>${img}${opts.badge ? `<span class="badge">${esc(opts.badge)}</span>` : ''}${c.banned ? '<span class="ban">BANNED</span>' : ''}${opts.extra || ''}</div>`
  }

  // Hover preview that follows the pointer. Elements opt in with data-id (card id) or data-pv (card id).
  let pv = null
  function installPreview(root) {
    pv = document.createElement('div')
    pv.className = 'preview hidden'
    document.body.appendChild(pv)
    let current = null
    root.addEventListener('mousemove', (e) => {
      const el = e.target.closest('[data-pv],[data-id]')
      const id = el && (el.dataset.pv || el.dataset.id)
      const c = id && byId[id]
      if (!c || (el.dataset.nopv !== undefined)) { pv.classList.add('hidden'); current = null; return }
      if (current !== c.id) {
        current = c.id
        pv.innerHTML = (showImages && c.img && !failedImg.has(c.id) ? `<img src="${esc(c.img)}" alt="">` : '') +
          `<div class="pv-text"><b>${esc(c.name)}</b> <span class="muted">${esc(c.types.join('/'))}${c.super ? ' · ' + esc(c.super) : ''} · ${esc(c.dom.join('/') || 'Colorless')}${c.cost != null ? ' · cost ' + c.cost : ''}${c.power ? ' + ' + c.power + ' power' : ''}${c.might != null ? ' · ' + c.might + ' might' : ''}</span>\n${esc(c.text)}${c.tags.length ? `\n<span class="muted">${esc(c.tags.join(', '))}</span>` : ''}</div>`
      }
      pv.classList.remove('hidden')
      const w = 300
      const x = e.clientX + 24 + w > innerWidth ? e.clientX - w - 24 : e.clientX + 24
      const h = pv.offsetHeight || 480
      const y = Math.max(8, Math.min(innerHeight - h - 8, e.clientY - h / 2))
      pv.style.left = x + 'px'
      pv.style.top = y + 'px'
    })
    root.addEventListener('mouseleave', () => pv.classList.add('hidden'))
    document.addEventListener('mousedown', () => pv.classList.add('hidden'))
  }

  function toast(msg) {
    const t = document.createElement('div')
    t.className = 'toast'
    t.textContent = msg
    document.body.appendChild(t)
    setTimeout(() => t.remove(), 2600)
  }
  function modal(html, onMount) {
    const bg = document.createElement('div')
    bg.className = 'modal-bg'
    bg.innerHTML = `<div class="modal">${html}</div>`
    const close = () => { bg.remove(); document.removeEventListener('keydown', onKey) }
    const onKey = (e) => { if (e.key === 'Escape') close() }
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close() })
    document.addEventListener('keydown', onKey)
    document.body.appendChild(bg)
    if (onMount) onMount(bg.firstChild, close)
    return close
  }
  function download(filename, text) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  function pickFile(accept, cb) {
    const inp = document.createElement('input')
    inp.type = 'file'
    inp.accept = accept
    inp.onchange = () => { const f = inp.files[0]; if (f) f.text().then(cb) }
    inp.click()
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
    return a
  }
  /** Imports a JSON export (one deck or {decks:[...]}) into storage; returns the imported decks. */
  function importJson(text) {
    const parsed = JSON.parse(text)
    const list = Array.isArray(parsed) ? parsed : parsed.decks || [parsed]
    const existing = Store.all()
    return list.map((d) => {
      const deck = normalizeDeck(d)
      if (existing[deck.id]) deck.id = blankDeck().id
      Store.save(deck)
      return deck
    })
  }

  window.RB = {
    DATA, DOMAINS, DOMAIN_COLORS, TYPE_ORDER, RULES, cards, playable, tokens, legends, byId, runeFor,
    normKey, findByName, champTag, isChampionFor, championsFor, inIdentity, sum,
    blankDeck, normalizeDeck, Store, validate, deckToText, textToDeck, metaToDeck, importJson,
    cmpCards, esc, domColor, faceHtml, imgFailed, cardHtml, installPreview, toast, modal, download, pickFile, shuffle,
    get showImages() { return showImages }, setImages,
  }
})()
