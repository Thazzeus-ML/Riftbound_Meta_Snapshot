/* Deckbuilder page. Decks are saved to localStorage, which the sandbox page reads. */
(function () {
  'use strict'
  const { byId, esc, sum } = RB
  const $ = (s) => document.querySelector(s)

  const F = { q: '', types: new Set(), doms: new Set(), legalOnly: true, hideBanned: true, cost: '', set: '', sort: 'cost' }
  let deck = null

  // ------------------------------------------------------------ deck lifecycle
  function load(id) {
    deck = (id && RB.Store.get(id)) || RB.Store.list().map((d) => RB.normalizeDeck(d))[0] || RB.blankDeck()
    history.replaceState(null, '', '#' + deck.id)
    F.types = new Set(deck.legend ? [] : ['Legend'])
    syncTypeChips()
    renderAll()
  }
  function commit() {
    RB.Store.save(deck)
    history.replaceState(null, '', '#' + deck.id)
    renderAll()
  }
  function renderAll() { renderDeckSelect(); renderGrid(); renderDeck() }

  function renderDeckSelect() {
    const list = RB.Store.list()
    const opts = list.map((d) => `<option value="${esc(d.id)}" ${d.id === deck.id ? 'selected' : ''}>${esc(d.name)}</option>`)
    if (!list.some((d) => d.id === deck.id)) opts.unshift(`<option value="${esc(deck.id)}" selected>${esc(deck.name)} (unsaved)</option>`)
    $('#deck-select').innerHTML = opts.join('')
    $('#nav-sandbox').href = 'sandbox.html#' + deck.id
  }

  // ------------------------------------------------------------ catalog
  const typeNames = ['Legend', 'Unit', 'Spell', 'Gear', 'Battlefield', 'Rune']
  $('#type-chips').innerHTML = '<span class="label">Type</span>' + typeNames.map((t) => `<span class="chip" data-type="${t}">${t}</span>`).join('')
  $('#dom-chips').innerHTML = '<span class="label">Domain</span>' + [...RB.DOMAINS, 'Colorless'].map((d) => `<span class="chip" data-dom="${d}"><i class="dot" style="background:${RB.DOMAIN_COLORS[d]}"></i>${d}</span>`).join('')
  const costs = [...new Set(RB.playable.map((c) => c.cost).filter((c) => c != null))].sort((a, b) => a - b)
  $('#cost').insertAdjacentHTML('beforeend', costs.map((c) => `<option value="${c}">Cost ${c}</option>`).join(''))
  const sets = [...new Set(RB.playable.map((c) => c.set))].filter(Boolean)
  $('#set').insertAdjacentHTML('beforeend', sets.map((s) => `<option>${esc(s)}</option>`).join(''))
  $('#images').checked = RB.showImages

  function syncTypeChips() {
    document.querySelectorAll('#type-chips .chip').forEach((el) => el.classList.toggle('on', F.types.has(el.dataset.type)))
    document.querySelectorAll('#dom-chips .chip').forEach((el) => el.classList.toggle('on', F.doms.has(el.dataset.dom)))
  }
  $('#type-chips').addEventListener('click', (e) => {
    const t = e.target.closest('[data-type]')
    if (!t) return
    const v = t.dataset.type
    if (e.shiftKey || e.ctrlKey || e.metaKey) F.types.has(v) ? F.types.delete(v) : F.types.add(v)
    else F.types = F.types.size === 1 && F.types.has(v) ? new Set() : new Set([v])
    syncTypeChips(); renderGrid()
  })
  $('#dom-chips').addEventListener('click', (e) => {
    const t = e.target.closest('[data-dom]')
    if (!t) return
    F.doms.has(t.dataset.dom) ? F.doms.delete(t.dataset.dom) : F.doms.add(t.dataset.dom)
    syncTypeChips(); renderGrid()
  })
  $('#q').addEventListener('input', (e) => { F.q = e.target.value.trim().toLowerCase(); renderGrid() })
  $('#legal-only').addEventListener('change', (e) => { F.legalOnly = e.target.checked; renderGrid() })
  $('#hide-banned').addEventListener('change', (e) => { F.hideBanned = e.target.checked; renderGrid() })
  $('#cost').addEventListener('change', (e) => { F.cost = e.target.value; renderGrid() })
  $('#set').addEventListener('change', (e) => { F.set = e.target.value; renderGrid() })
  $('#sort').addEventListener('change', (e) => { F.sort = e.target.value; renderGrid() })
  $('#images').addEventListener('change', (e) => { RB.setImages(e.target.checked); renderAll() })

  function countInDeck(c) {
    if (c.type === 'Legend') return deck.legend === c.id ? '✓' : ''
    if (c.type === 'Battlefield') return deck.bf.includes(c.id) ? '✓' : ''
    if (c.type === 'Rune') return deck.runes[c.id] || ''
    const n = (deck.main[c.id] || 0) + (deck.side[c.id] || 0) + (deck.champion === c.id ? 1 : 0)
    return n ? (deck.side[c.id] ? `${n - deck.side[c.id]}+${deck.side[c.id]}` : n) : ''
  }

  function filtered() {
    const legend = byId[deck.legend]
    let list = RB.playable.filter((c) => {
      if (F.types.size && !c.types.some((t) => F.types.has(t))) return false
      if (F.doms.size && !(c.dom.length ? c.dom.some((d) => F.doms.has(d)) : F.doms.has('Colorless'))) return false
      if (F.hideBanned && c.banned) return false
      if (F.cost !== '' && String(c.cost) !== F.cost) return false
      if (F.set && c.set !== F.set) return false
      if (F.legalOnly && legend && c.type !== 'Legend') {
        if (!RB.inIdentity(c, legend)) return false
        if (/Signature/.test(c.super) && !c.tags.includes(RB.champTag(legend))) return false
      }
      if (F.q && !(c.name.toLowerCase().includes(F.q) || c.text.toLowerCase().includes(F.q) || c.tags.join(' ').toLowerCase().includes(F.q))) return false
      return true
    })
    const by = { cost: RB.cmpCards, name: (a, b) => a.name.localeCompare(b.name), might: (a, b) => (b.might ?? -1) - (a.might ?? -1) || RB.cmpCards(a, b) }
    return list.sort(by[F.sort])
  }

  function renderGrid() {
    const list = filtered()
    const legend = byId[deck.legend]
    $('#hint').innerHTML = `${list.length} cards. ` + (legend
      ? 'Click to add · Shift-click adds to sideboard · Right-click removes one.'
      : '<b>Start by clicking a legend.</b> It sets your domains and champion.')
    $('#grid').innerHTML = list.map((c) => RB.cardHtml(c, { badge: countInDeck(c), dim: legend && !RB.inIdentity(c, legend) && c.type !== 'Legend' })).join('')
  }

  $('#grid').addEventListener('click', (e) => {
    const el = e.target.closest('.card')
    if (el) addCard(byId[el.dataset.id], e.shiftKey)
  })
  $('#grid').addEventListener('contextmenu', (e) => {
    const el = e.target.closest('.card')
    if (!el) return
    e.preventDefault()
    removeCard(byId[el.dataset.id], e.shiftKey)
  })

  function setLegend(c) {
    deck.legend = c.id
    const ch = byId[deck.champion]
    if (ch && !RB.isChampionFor(ch, c)) deck.champion = null
    if (!deck.champion) {
      const champs = RB.championsFor(c)
      if (champs.length === 1) deck.champion = champs[0].id
    }
    if (/^New deck/.test(deck.name)) deck.name = c.name
    F.types = new Set()
    syncTypeChips()
  }

  function addCard(c, toSide) {
    if (!c) return
    const legend = byId[deck.legend]
    if (c.type === 'Legend') { setLegend(c); RB.toast(`Legend: ${c.name}`) }
    else if (c.type === 'Battlefield') {
      if (deck.bf.includes(c.id)) deck.bf = deck.bf.filter((x) => x !== c.id)
      else if (deck.bf.length >= RB.RULES.battlefields) return RB.toast('Three battlefields already. Remove one first.')
      else deck.bf.push(c.id)
    } else if (c.type === 'Rune') deck.runes[c.id] = (deck.runes[c.id] || 0) + 1
    else if (!toSide && !deck.champion && RB.isChampionFor(c, legend)) { deck.champion = c.id; RB.toast(`Chosen champion: ${c.name}`) }
    else {
      const z = toSide ? 'side' : 'main'
      deck[z][c.id] = (deck[z][c.id] || 0) + 1
    }
    commit()
  }
  function removeCard(c, fromSide) {
    if (!c) return
    if (c.type === 'Legend') { if (deck.legend === c.id) deck.legend = null }
    else if (c.type === 'Battlefield') deck.bf = deck.bf.filter((x) => x !== c.id)
    else if (c.type === 'Rune') dec(deck.runes, c.id)
    else if (fromSide || !deck.main[c.id]) { if (deck.side[c.id]) dec(deck.side, c.id); else if (deck.champion === c.id) deck.champion = null }
    else dec(deck.main, c.id)
    commit()
  }
  function dec(o, id) { if (o[id] > 1) o[id]--; else delete o[id] }

  // ------------------------------------------------------------ deck panel
  function tableRows(zone) {
    const entries = Object.entries(deck[zone]).map(([id, q]) => [byId[id], q]).sort((a, b) => RB.cmpCards(a[0], b[0]))
    let lastType = null
    return entries.map(([c, q]) => {
      const head = zone === 'main' && c.type !== lastType ? `<tr class="type-h"><td colspan="4">${esc(c.type)} · ${entries.filter(([x]) => x.type === c.type).reduce((a, [, n]) => a + n, 0)}</td></tr>` : ''
      lastType = c.type
      return `${head}<tr><td class="q num">${q}</td><td class="c num">${c.cost ?? ''}</td>
        <td><span class="nm" data-pv="${esc(c.id)}"><i class="dot" style="background:${RB.domColor(c)}"></i>${esc(c.name)}${c.banned ? ' <b style="color:var(--bad)">BANNED</b>' : ''}</span></td>
        <td class="a"><button class="btn icon sm" data-act="dec" data-z="${zone}" data-id="${esc(c.id)}" data-nopv>−</button><button class="btn icon sm" data-act="inc" data-z="${zone}" data-id="${esc(c.id)}" data-nopv>+</button><button class="btn icon sm" data-act="move" data-z="${zone}" data-id="${esc(c.id)}" data-nopv title="${zone === 'main' ? 'Move one to sideboard' : 'Move one to main deck'}">${zone === 'main' ? 'SB' : 'MD'}</button></td></tr>`
    }).join('')
  }

  function renderDeck() {
    const legend = byId[deck.legend]
    const champ = byId[deck.champion]
    const issues = RB.validate(deck)
    const mainN = sum(deck.main) + (champ ? 1 : 0)
    const runeN = sum(deck.runes)
    const sideN = sum(deck.side)
    const champs = legend ? RB.championsFor(legend) : []
    const doms = legend ? legend.dom : []

    const runeRows = doms.map((d) => {
      const ids = Object.keys(deck.runes).filter((id) => byId[id].dom[0] === d)
      const n = ids.reduce((a, id) => a + deck.runes[id], 0)
      return `<div class="rune-row"><i class="dot" style="background:${RB.DOMAIN_COLORS[d]}"></i><span style="width:52px">${d}</span>
        <button class="btn icon sm" data-act="rune-dec" data-dom="${d}">−</button><b class="num" style="width:20px;text-align:center">${n}</b><button class="btn icon sm" data-act="rune-inc" data-dom="${d}">+</button>
        <div class="bar"><i style="width:${(n / 12) * 100}%;background:${RB.DOMAIN_COLORS[d]}"></i></div></div>`
    }).join('')
    const strayRunes = Object.keys(deck.runes).filter((id) => !doms.includes(byId[id].dom[0]))

    // Curve over main deck + chosen champion.
    const curve = new Array(8).fill(0)
    const addCurve = (c, q) => { if (c.cost != null) curve[Math.min(7, c.cost)] += q }
    for (const [id, q] of Object.entries(deck.main)) addCurve(byId[id], q)
    if (champ) addCurve(champ, 1)
    const maxC = Math.max(1, ...curve)
    const types = {}
    for (const [id, q] of Object.entries(deck.main)) types[byId[id].type] = (types[byId[id].type] || 0) + q
    if (champ) types.Unit = (types.Unit || 0) + 1
    const costed = Object.entries(deck.main).filter(([id]) => byId[id].cost != null)
    const avg = costed.length ? costed.reduce((a, [id, q]) => a + byId[id].cost * q, 0) / costed.reduce((a, [, q]) => a + q, 0) : 0

    $('#deck').innerHTML = `
      <input class="ctl deck-name" id="deck-name" value="${esc(deck.name)}" aria-label="Deck name">
      <div class="slots">
        <div class="slot">${legend ? RB.cardHtml(legend) : ''}<div style="min-width:0"><div class="label">Legend</div>
          <select class="ctl small" id="legend-select" style="width:100%"><option value="">Choose…</option>${RB.legends.map((l) => `<option value="${l.id}" ${l.id === deck.legend ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
          ${legend ? `<div class="small muted" style="margin-top:3px">${legend.dom.map((d) => `<i class="dot" style="background:${RB.DOMAIN_COLORS[d]}"></i> ${d}`).join(' ')}</div>` : ''}</div></div>
        <div class="slot">${champ ? RB.cardHtml(champ) : ''}<div style="min-width:0"><div class="label">Chosen champion</div>
          <select class="ctl small" id="champ-select" style="width:100%" ${legend ? '' : 'disabled'}><option value="">${legend ? 'Choose…' : 'Pick a legend first'}</option>${champs.map((c) => `<option value="${c.id}" ${c.id === deck.champion ? 'selected' : ''}>${esc(c.name)} (${c.cost})</option>`).join('')}</select></div></div>
      </div>
      <div><div class="sec-head"><h3 class="label">Rules check</h3><button class="btn sm" id="btn-hand" ${mainN ? '' : 'disabled'}>Sample opening hand</button></div>
        <ul class="issues">${issues.map((i) => `<li class="${i.level}">${esc(i.msg)}</li>`).join('')}</ul></div>
      <div><div class="sec-head"><h3 class="label">Main deck</h3><span class="cnt num ${mainN === 40 ? 'good' : 'bad'}">${mainN}/40</span></div>
        ${champ ? `<table class="list"><tr class="type-h"><td colspan="4">Chosen champion (starts in play, counts toward 40)</td></tr><tr><td class="q">1</td><td class="c">${champ.cost ?? ''}</td><td><span class="nm" data-pv="${champ.id}"><i class="dot" style="background:${RB.domColor(champ)}"></i>${esc(champ.name)}</span></td><td class="a"></td></tr></table>` : ''}
        <table class="list">${tableRows('main') || '<tr><td class="muted small">Click cards on the left to add them.</td></tr>'}</table></div>
      <div><div class="sec-head"><h3 class="label">Battlefields</h3><span class="cnt num ${deck.bf.length === 3 ? 'good' : 'bad'}">${deck.bf.length}/3</span></div>
        <div class="bf-list">${deck.bf.map((id) => RB.cardHtml(byId[id], { cls: 'landscape', attrs: 'data-act="bf-remove" title="Click to remove"' })).join('') || '<span class="small muted">Filter by Battlefield and click three.</span>'}</div></div>
      <div><div class="sec-head"><h3 class="label">Runes</h3><span class="cnt num ${runeN === 12 ? 'good' : 'bad'}">${runeN}/12</span></div>
        <div class="runes">${runeRows || '<span class="small muted">Pick a legend to add runes.</span>'}
        ${strayRunes.length ? `<div class="small" style="color:var(--bad)">Off-domain: ${strayRunes.map((id) => esc(byId[id].name) + ' ×' + deck.runes[id]).join(', ')} <button class="btn sm" data-act="rune-clean">Remove</button></div>` : ''}
        ${doms.length === 2 ? `<div class="row"><button class="btn sm" data-act="rune-split" data-split="6">6 / 6</button><button class="btn sm" data-act="rune-split" data-split="7">7 / 5</button><button class="btn sm" data-act="rune-split" data-split="5">5 / 7</button><button class="btn sm" data-act="rune-split" data-split="8">8 / 4</button><button class="btn sm" data-act="rune-split" data-split="4">4 / 8</button></div>` : ''}</div></div>
      <div><div class="sec-head"><h3 class="label">Sideboard</h3><span class="cnt num ${sideN <= 10 ? 'good' : 'bad'}">${sideN}/10</span></div>
        <table class="list">${tableRows('side') || '<tr><td class="muted small">Shift-click cards to add them here.</td></tr>'}</table></div>
      <div><div class="sec-head"><h3 class="label">Energy curve</h3><span class="small muted">avg ${avg.toFixed(2)} · ${Object.entries(types).map(([t, n]) => `${n} ${t.toLowerCase()}${n === 1 ? '' : 's'}`).join(' · ')}</span></div>
        <div class="curve">${curve.map((n, i) => `<div class="col"><div class="b" style="height:${(n / maxC) * 60}px"><span>${n || ''}</span></div>${i === 7 ? '7+' : i}</div>`).join('')}</div></div>
      <div><h3 class="label" style="margin-bottom:4px">Notes</h3><textarea class="ctl" id="notes" rows="3" style="width:100%">${esc(deck.notes)}</textarea></div>`
  }

  $('#deck').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]')
    if (!b) return
    const act = b.dataset.act
    const id = b.dataset.id
    const z = b.dataset.z
    if (act === 'inc') deck[z][id] = (deck[z][id] || 0) + 1
    else if (act === 'dec') dec(deck[z], id)
    else if (act === 'move') { const to = z === 'main' ? 'side' : 'main'; dec(deck[z], id); deck[to][id] = (deck[to][id] || 0) + 1 }
    else if (act === 'bf-remove') deck.bf = deck.bf.filter((x) => x !== b.dataset.id)
    else if (act === 'rune-inc') { const r = RB.runeFor[b.dataset.dom]; deck.runes[r.id] = (deck.runes[r.id] || 0) + 1 }
    else if (act === 'rune-dec') {
      const id2 = Object.keys(deck.runes).find((x) => byId[x].dom[0] === b.dataset.dom)
      if (id2) dec(deck.runes, id2)
    } else if (act === 'rune-clean') {
      const doms = byId[deck.legend].dom
      for (const x of Object.keys(deck.runes)) if (!doms.includes(byId[x].dom[0])) delete deck.runes[x]
    } else if (act === 'rune-split') {
      const [a, c] = byId[deck.legend].dom
      const n = +b.dataset.split
      deck.runes = { [RB.runeFor[a].id]: n, [RB.runeFor[c].id]: 12 - n }
    } else return
    commit()
  })
  $('#deck').addEventListener('change', (e) => {
    if (e.target.id === 'legend-select') { if (e.target.value) setLegend(byId[e.target.value]); else deck.legend = null; commit() }
    if (e.target.id === 'champ-select') {
      deck.champion = e.target.value || null
      commit()
    }
    if (e.target.id === 'deck-name') { deck.name = e.target.value.trim() || 'Untitled deck'; commit() }
    if (e.target.id === 'notes') { deck.notes = e.target.value; RB.Store.save(deck) }
  })
  $('#deck').addEventListener('click', (e) => {
    if (e.target.id !== 'btn-hand') return
    const pool = []
    for (const [id, q] of Object.entries(deck.main)) for (let i = 0; i < q; i++) pool.push(id)
    const show = () => {
      const hand = RB.shuffle(pool.slice()).slice(0, 4)
      return hand.map((id) => RB.cardHtml(byId[id])).join('')
    }
    RB.modal(`<h2>Sample opening hand</h2><p class="small muted">Four cards from the main deck (your chosen champion starts in its own zone, so it is not in the draw pile).</p>
      <div class="hand-row" id="hand">${show()}</div><div class="row" style="margin-top:12px"><button class="btn primary" id="again">Draw again</button></div>`, (m) => {
      m.querySelector('#again').onclick = () => { m.querySelector('#hand').innerHTML = show() }
    })
  })

  // ------------------------------------------------------------ toolbar
  $('#deck-select').addEventListener('change', (e) => load(e.target.value))
  $('#btn-new').onclick = () => { deck = RB.blankDeck(); F.types = new Set(['Legend']); syncTypeChips(); history.replaceState(null, '', '#' + deck.id); renderAll() }
  $('#btn-dup').onclick = () => {
    const copy = RB.normalizeDeck(JSON.parse(JSON.stringify(deck)))
    copy.id = RB.blankDeck().id
    copy.name = deck.name + ' (copy)'
    deck = copy
    commit()
    RB.toast('Duplicated')
  }
  $('#btn-delete').onclick = () => {
    if (!RB.Store.get(deck.id)) return load()
    RB.modal(`<h2>Delete “${esc(deck.name)}”?</h2><p class="muted">This removes it from this browser. Export it first if you want a backup.</p>
      <div class="row"><button class="btn danger" id="yes">Delete</button><button class="btn" id="no">Cancel</button></div>`, (m, close) => {
      m.querySelector('#no').onclick = close
      m.querySelector('#yes').onclick = () => { RB.Store.remove(deck.id); close(); load() }
    })
  }
  $('#btn-play').onclick = () => {
    RB.Store.save(deck)
    location.href = 'sandbox.html#' + deck.id
  }
  $('#btn-export').onclick = () => {
    RB.modal(`<h2>Export “${esc(deck.name)}”</h2><p class="small muted">Copy the text list, or download JSON files the sandbox and deckbuilder can import on any machine.</p>
      <textarea class="ctl" readonly id="txt">${esc(RB.deckToText(deck))}</textarea>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="copy">Copy text</button><button class="btn" id="json">Download this deck (.json)</button><button class="btn" id="all">Download all decks (.json)</button></div>`, (m) => {
      m.querySelector('#copy').onclick = () => { navigator.clipboard.writeText(RB.deckToText(deck)).then(() => RB.toast('Copied'), () => { m.querySelector('#txt').select(); document.execCommand('copy') }) }
      m.querySelector('#json').onclick = () => RB.download(`${deck.name.replace(/[^\w.-]+/g, '_')}.riftdeck.json`, JSON.stringify(deck, null, 2))
      m.querySelector('#all').onclick = () => RB.download('riftbound-decks.json', JSON.stringify({ decks: RB.Store.list() }, null, 2))
    })
  }
  $('#btn-import').onclick = () => {
    RB.modal(`<h2>Import a deck</h2><p class="small muted">Paste a list. Section headers (<code>Legend:</code>, <code>Champion:</code>, <code>Main Deck:</code>, <code>Battlefields:</code>, <code>Runes:</code>, <code>Sideboard:</code>) are optional: legends, battlefields and runes are sorted automatically. Lines look like <code>3 Card Name</code> or <code>3x Card Name</code>.</p>
      <input class="ctl" id="nm" placeholder="Deck name" style="width:100%;margin-bottom:8px"><textarea class="ctl" id="txt" placeholder="Legend: Viktor, Herald of the Arcane&#10;Champion: Viktor, Leader&#10;Main Deck:&#10;3 Card Name&#10;…"></textarea>
      <div class="small" id="msg" style="color:var(--warn);margin-top:6px"></div>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="go">Import text</button><button class="btn" id="file">Import .json file…</button></div>`, (m, close) => {
      m.querySelector('#go').onclick = () => {
        const { deck: d, unknown } = RB.textToDeck(m.querySelector('#txt').value, m.querySelector('#nm').value.trim() || 'Imported deck')
        if (!d.legend && !sum(d.main)) { m.querySelector('#msg').textContent = 'No cards recognised.'; return }
        if (/^Imported deck$/.test(d.name) && d.legend) d.name = byId[d.legend].name + ' (imported)'
        deck = d
        commit()
        close()
        RB.toast(unknown.length ? `Imported. Not recognised: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? '…' : ''}` : 'Imported')
      }
      m.querySelector('#file').onclick = () => RB.pickFile('.json,application/json', (text) => {
        try { const ds = RB.importJson(text); close(); load(ds[0].id); RB.toast(`Imported ${ds.length} deck${ds.length === 1 ? '' : 's'}`) } catch (err) { m.querySelector('#msg').textContent = 'Could not read that file: ' + err.message }
      })
    })
  }
  $('#btn-meta').onclick = () => {
    const metas = RB.DATA.metaDecks
    const legendsIn = [...new Set(metas.map((m) => m.legend))].map((id) => byId[id]).sort((a, b) => a.name.localeCompare(b.name))
    const row = (m) => {
      const l = byId[m.legend]
      return `<div class="meta-item">${RB.cardHtml(l)}<div style="flex:1;min-width:0"><b>${esc(l.name)}</b> <span class="muted small">· ${esc(m.player || 'unknown player')}</span>
        <div class="small muted">#${m.rank ?? '?'}${m.players ? ' of ' + m.players : ''} · ${esc(m.event)} · ${esc(m.date)}</div></div><button class="btn sm primary" data-meta="${esc(m.id)}">Import copy</button></div>`
    }
    RB.modal(`<h2>Tournament decklists</h2><p class="small muted">${metas.length} post-ban Top-8 lists from the meta database (${esc(RB.DATA.generated)} export). Importing makes an editable copy.</p>
      <select class="ctl" id="ml"><option value="">All legends</option>${legendsIn.map((l) => `<option value="${l.id}">${esc(l.name)} (${metas.filter((m) => m.legend === l.id).length})</option>`).join('')}</select>
      <div class="meta-list" id="list" style="margin-top:10px">${metas.map(row).join('')}</div>`, (m, close) => {
      m.querySelector('#ml').onchange = (e) => { m.querySelector('#list').innerHTML = metas.filter((x) => !e.target.value || x.legend === e.target.value).map(row).join('') }
      m.addEventListener('click', (e) => {
        const b = e.target.closest('[data-meta]')
        if (!b) return
        deck = RB.metaToDeck(metas.find((x) => x.id === b.dataset.meta))
        commit()
        close()
        RB.toast('Imported. Edit freely; it’s your copy.')
      })
    })
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#q').focus() }
  })
  window.addEventListener('storage', (e) => { if (e.key && e.key.includes('decks')) renderDeckSelect() })

  RB.installPreview(document.body)
  load(location.hash.slice(1))
})()
