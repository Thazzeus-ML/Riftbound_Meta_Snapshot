/* Goldfish sandbox: play a saved deck solo. Game state lives in localStorage so a refresh resumes the game. */
(function () {
  'use strict'
  const { byId, esc } = RB
  const $ = (s) => document.querySelector(s)
  const GAME_KEY = 'riftbound.sandbox.game.v1'
  const ZONE_NAMES = { deck: 'main deck', hand: 'hand', base: 'base', trash: 'trash', banish: 'banishment', runeDeck: 'rune deck', runes: 'runes in play',
    legend: 'legend zone', champ: 'champion zone', bfA: 'my battlefield', bfB: 'opponent’s battlefield' }
  const BOARD = ['base', 'bfA', 'bfB', 'champ', 'legend', 'runes']

  let G = null
  let undo = []
  let mullSel = new Set()

  // ------------------------------------------------------------ state helpers
  function save() { try { localStorage.setItem(GAME_KEY, JSON.stringify(G)) } catch (e) { /* storage full: ignore */ } }
  function snapshot() { undo.push(JSON.stringify(G)); if (undo.length > 150) undo.shift() }
  function act(fn) { if (!G) return; snapshot(); fn(); save(); render() }
  function log(msg) { G.log.push({ t: G.turn, m: msg }); if (G.log.length > 400) G.log.shift() }
  const card = (iid) => G.cards[iid]
  const def = (iid) => byId[G.cards[iid].id]
  const nm = (iid) => (card(iid).fd && !['hand'].includes(zoneOf(iid)) ? 'a facedown card' : def(iid).name)
  function zoneOf(iid) { for (const [z, list] of Object.entries(G.z)) if (list.includes(iid)) return z; return null }
  function newCard(id, extra) { const iid = 'c' + (G.seq++); G.cards[iid] = Object.assign({ iid, id, ex: false, dmg: 0, mod: 0, buff: false, fd: false }, extra || {}); return iid }

  /** Move a card to a zone. pos: 'top' (index 0, for decks) or 'end'. Tokens that leave the board cease to exist. */
  function move(iid, to, pos, quiet) {
    const from = zoneOf(iid)
    if (!from) return
    G.z[from] = G.z[from].filter((x) => x !== iid)
    const c = card(iid)
    if (c.token && !BOARD.includes(to)) { log(`${def(iid).name} token removed`); delete G.cards[iid]; return }
    if (!BOARD.includes(to) || to === 'champ') { c.ex = false; c.dmg = 0; c.mod = 0; c.buff = false }
    if (['deck', 'hand', 'trash', 'banish', 'runeDeck'].includes(to)) c.fd = false
    if (pos === 'top') G.z[to].unshift(iid)
    else G.z[to].push(iid)
    if (!quiet) log(`${nm(iid)}: ${ZONE_NAMES[from]} → ${pos === 'top' && /deck/i.test(to) ? 'top of ' : (pos === 'bottom' ? 'bottom of ' : '')}${ZONE_NAMES[to]}`)
  }

  function draw(n, quiet) {
    for (let i = 0; i < n; i++) {
      if (!G.z.deck.length) {
        // Burn out: shuffle the trash into the deck; the opponent scores a point.
        if (!G.z.trash.length) { log('Main deck and trash are empty: nothing to draw.'); return }
        G.z.deck = RB.shuffle(G.z.trash.splice(0))
        G.oppPts++
        log('Burn out! Trash shuffled into the main deck, opponent scores 1.')
      }
      const iid = G.z.deck.shift()
      G.z.hand.push(iid)
      if (!quiet) log(`Drew ${def(iid).name}`)
    }
  }
  function channel(n) {
    for (let i = 0; i < n; i++) {
      if (!G.z.runeDeck.length) { log('Rune deck is empty.'); return }
      const iid = G.z.runeDeck.shift()
      G.z.runes.push(iid)
      log(`Channeled ${def(iid).name}`)
    }
  }

  // ------------------------------------------------------------ setup
  function newGame(deck, opts) {
    G = { deckId: deck.id, deckName: deck.name, seq: 1, turn: 0, first: opts.first, mePts: 0, oppPts: 0, phase: 'mulligan', cards: {}, log: [],
      z: { deck: [], hand: [], base: [], trash: [], banish: [], runeDeck: [], runes: [], legend: [], champ: [], bfA: [], bfB: [] },
      bf: { A: { id: opts.bf || null, ctrl: 'none', enemy: 0 }, B: { id: opts.oppBf || null, ctrl: 'none', enemy: 0 } } }
    undo = []
    mullSel = new Set()
    if (deck.legend) G.z.legend.push(newCard(deck.legend))
    if (deck.champion) G.z.champ.push(newCard(deck.champion))
    for (const [id, q] of Object.entries(deck.main)) for (let i = 0; i < q; i++) G.z.deck.push(newCard(id))
    for (const [id, q] of Object.entries(deck.runes)) for (let i = 0; i < q; i++) G.z.runeDeck.push(newCard(id))
    RB.shuffle(G.z.deck)
    RB.shuffle(G.z.runeDeck)
    G.log.push({ t: 0, m: `New game with ${deck.name}. You go ${opts.first ? 'first' : 'second'}.` })
    draw(4, true)
    log(`Opening hand: ${G.z.hand.map((i) => def(i).name).join(', ')}`)
    save()
    render()
  }

  function openSetup(preselect) {
    const decks = RB.Store.list().map((d) => RB.normalizeDeck(d))
    if (!decks.length) {
      RB.modal(`<h2>No saved decks yet</h2><p class="muted">Build or import a deck in the deckbuilder first. Decks are saved in this browser and show up here automatically.</p>
        <div class="row"><a class="btn primary" href="deckbuilder.html">Open the deckbuilder</a></div>`)
      return
    }
    const allBfs = RB.playable.filter((c) => c.type === 'Battlefield').sort((a, b) => a.name.localeCompare(b.name))
    let sel = decks.find((d) => d.id === preselect) || decks[0]
    RB.modal(`<h2>New game</h2><div class="setup-grid">
      <span class="label">Deck</span><select class="ctl" id="s-deck">${decks.map((d) => `<option value="${esc(d.id)}" ${d.id === sel.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
      <span class="label">Rules check</span><div id="s-issues" class="small"></div>
      <span class="label">Your battlefield</span><select class="ctl" id="s-bf"></select>
      <span class="label">Opponent’s battlefield</span><select class="ctl" id="s-obf"><option value="">None / unknown</option>${allBfs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
      <span class="label">Turn order</span><div class="row"><label><input type="radio" name="first" value="1" checked> Go first</label><label><input type="radio" name="first" value="0"> Go second (channel 3 on turn 1)</label><label><input type="radio" name="first" value="r"> Random</label></div>
      </div><div class="row" style="margin-top:14px"><button class="btn gold" id="s-go">Shuffle up and draw 4</button></div>`, (m, close) => {
      const fill = () => {
        sel = decks.find((d) => d.id === m.querySelector('#s-deck').value)
        const issues = RB.validate(sel).filter((i) => i.level !== 'ok')
        m.querySelector('#s-issues').innerHTML = issues.length
          ? `<span style="color:var(--warn)">${issues.length} rule issue${issues.length > 1 ? 's' : ''} (you can still play):</span> ${issues.slice(0, 3).map((i) => esc(i.msg)).join(' ')}`
          : '<span style="color:var(--good)">Legal deck.</span>'
        m.querySelector('#s-bf').innerHTML = `<option value="random">Random from the deck’s 3</option>` + sel.bf.map((id) => `<option value="${id}">${esc(byId[id].name)}</option>`).join('') + (sel.bf.length ? '' : '<option value="">None</option>')
      }
      fill()
      m.querySelector('#s-deck').onchange = fill
      m.querySelector('#s-go').onclick = () => {
        let bf = m.querySelector('#s-bf').value
        if (bf === 'random') bf = sel.bf.length ? sel.bf[Math.floor(Math.random() * sel.bf.length)] : null
        let first = m.querySelector('input[name=first]:checked').value
        first = first === 'r' ? Math.random() < 0.5 : first === '1'
        close()
        history.replaceState(null, '', '#' + sel.id)
        newGame(sel, { bf, oppBf: m.querySelector('#s-obf').value || null, first })
      }
    })
  }

  function confirmMulligan() {
    act(() => {
      const chosen = [...mullSel]
      for (const iid of chosen) G.z.hand = G.z.hand.filter((x) => x !== iid)
      draw(chosen.length, true)
      for (const iid of RB.shuffle(chosen)) G.z.deck.push(iid)
      log(chosen.length ? `Mulliganed ${chosen.length}: ${chosen.map((i) => def(i).name).join(', ')} (to the bottom). Hand: ${G.z.hand.map((i) => def(i).name).join(', ')}` : 'Kept the opening hand.')
      G.phase = 'play'
      mullSel = new Set()
    })
  }

  function nextTurn() {
    act(() => {
      if (G.phase === 'mulligan') { // keeping by starting the turn
        G.phase = 'play'
        mullSel = new Set()
        log('Kept the opening hand.')
      }
      G.turn++
      G.log.push({ t: G.turn, m: `— Turn ${G.turn} —`, head: true })
      for (const iid of Object.keys(G.cards)) { const c = G.cards[iid]; if (c.ex) c.ex = false }
      log('Awaken: readied all your cards.')
      if ($('#auto-hold').checked) {
        for (const k of ['A', 'B']) if (G.bf[k].ctrl === 'me') { G.mePts++; log(`Held ${G.bf[k].id ? byId[G.bf[k].id].name : 'a battlefield'}: +1 point.`) }
      }
      channel(G.turn === 1 && !G.first ? 3 : 2)
      draw(1)
    })
  }

  function endTurnCleanup() {
    act(() => {
      for (const c of Object.values(G.cards)) { c.dmg = 0; c.mod = 0 }
      log('End of turn: cleared damage and this-turn might changes.')
    })
  }

  // ------------------------------------------------------------ rendering
  function boardCard(iid, extraCls) {
    const c = card(iid)
    const d = byId[c.id]
    const zone = zoneOf(iid)
    const faceDown = c.fd && zone !== 'hand'
    const might = d.might != null ? d.might + c.mod + (c.buff ? 1 : 0) : null
    const extra = (c.dmg ? `<span class="dmg">${c.dmg}</span>` : '') +
      (c.mod ? `<span class="mod ${c.mod < 0 ? 'neg' : ''}">${c.mod > 0 ? '+' : ''}${c.mod}⚔</span>` : '') +
      (c.buff ? '<span class="buff">BUFF</span>' : '') + (c.token ? '<span class="tok">TOKEN</span>' : '')
    const cls = [extraCls || '', c.ex ? 'ex' : '', mullSel.has(iid) ? 'sel' : '', d.type === 'Battlefield' ? 'landscape' : ''].join(' ')
    if (faceDown) return `<div class="card back ${cls}" data-iid="${iid}" draggable="true" title="Facedown (${esc(d.name)})">${extra}</div>`
    return RB.cardHtml(d, { cls, attrs: `data-iid="${iid}" draggable="true" title="${might != null ? esc(d.name) + ' · ' + might + ' might' : esc(d.name)}"`, extra })
  }
  const unitMight = (list) => list.reduce((a, iid) => { const c = card(iid); const d = byId[c.id]; return a + (d.might != null && !c.fd && d.types.includes('Unit') ? Math.max(0, d.might + c.mod + (c.buff ? 1 : 0)) : 0) }, 0)

  function pileHtml(zone, label, opts = {}) {
    const list = G.z[zone]
    const top = list.length ? (opts.faceUp ? boardCard(list[list.length - 1]) : '<div class="card back"></div>') : '<div class="empty"></div>'
    return `<div class="pile zone" data-zone="${zone}" data-pile="${zone}"><div class="zl" style="justify-content:center">${label}</div>${top}<div class="n num">${list.length}</div></div>`
  }

  function render() {
    $('#images').checked = RB.showImages
    if (!G) {
      $('#bfs').innerHTML = ''
      $('#deck-title').textContent = ''
      for (const z of ['legend', 'champ', 'base', 'runes', 'hand']) $('#z-' + z).innerHTML = ''
      $('#piles').innerHTML = ''
      $('#log').innerHTML = '<li class="muted">Click <b>New game</b> to start.</li>'
      return
    }
    $('#deck-title').textContent = G.deckName
    $('#nav-builder').href = 'deckbuilder.html#' + G.deckId
    $('#turn').textContent = G.turn || '–'
    $('#pts-me').textContent = G.mePts
    $('#pts-opp').textContent = G.oppPts
    $('#pts-me').classList.toggle('win', G.mePts >= 8)
    $('#goal').innerHTML = G.mePts >= 8 ? '<b class="win">You reached 8 points!</b>' : G.oppPts >= 8 ? '<b style="color:var(--bad)">Opponent reached 8 points.</b>' : `First to 8 points wins. You go ${G.first ? 'first' : 'second'}.`

    $('#bfs').innerHTML = ['A', 'B'].map((k) => {
      const b = G.bf[k]
      const bc = b.id ? byId[b.id] : null
      const z = 'bf' + k
      const mine = unitMight(G.z[z])
      return `<div class="zone bf ${b.ctrl}" data-zone="${z}"><div class="bf-card">${bc ? RB.cardHtml(bc, { cls: 'landscape' }) : '<div class="muted small">No battlefield</div>'}
        <div class="ctrl">${['me', 'none', 'opp'].map((v) => `<button class="btn sm ${b.ctrl === v ? 'primary' : ''}" data-ctrl="${k}:${v}">${{ me: 'Mine', none: 'Open', opp: 'Theirs' }[v]}</button>`).join('')}</div>
        <div class="might">Your might <b>${mine}</b><br>Enemy might <input class="ctl small num" type="number" min="0" value="${b.enemy}" data-enemy="${k}"></div>
        <div class="ctrl"><button class="btn sm" data-score="${k}:conquer" title="Conquer: take control and score 1">Conquer +1</button></div></div>
        <div><div class="zl">${k === 'A' ? 'Your battlefield' : 'Opponent’s battlefield'}${bc ? ' · ' + esc(bc.name) : ''}</div><div class="zc">${G.z[z].map((i) => boardCard(i)).join('')}</div></div></div>`
    }).join('')

    for (const z of ['legend', 'champ', 'base', 'hand', 'runes']) $('#z-' + z).innerHTML = G.z[z].map((i) => boardCard(i)).join('')
    $('#base-info').textContent = G.z.base.length ? `· ${unitMight(G.z.base)} might` : ''
    const ready = G.z.runes.filter((i) => !card(i).ex)
    const byDom = {}
    for (const i of ready) { const d = def(i).dom[0] || 'Colorless'; byDom[d] = (byDom[d] || 0) + 1 }
    $('#rune-info').innerHTML = `· <b>${ready.length}</b> ready of ${G.z.runes.length}` + (Object.keys(byDom).length ? ' (' + Object.entries(byDom).map(([d, n]) => `<i class="dot" style="background:${RB.DOMAIN_COLORS[d]}"></i> ${n}`).join(' ') + ')' : '') + ' · click a rune to exhaust it for energy'
    $('#hand-info').textContent = `· ${G.z.hand.length} card${G.z.hand.length === 1 ? '' : 's'}`
    $('#mull-bar').innerHTML = G.phase === 'mulligan'
      ? `<span class="mull">Mulligan: click up to 2 cards to set aside (${mullSel.size}/2) <button class="btn sm gold" id="btn-mull">${mullSel.size ? 'Mulligan ' + mullSel.size : 'Keep hand'}</button></span>` : ''
    $('#piles').innerHTML = pileHtml('runeDeck', 'Rune deck') + pileHtml('deck', 'Main deck') + pileHtml('trash', 'Trash', { faceUp: true }) + pileHtml('banish', 'Banished', { faceUp: true })

    let html = ''
    for (const e of G.log.slice(-120)) html += e.head ? `<li class="t">${esc(e.m)}</li>` : `<li>${esc(e.m)}</li>`
    $('#log').innerHTML = html
    const lp = $('.log-panel')
    lp.scrollTop = lp.scrollHeight
    $('#btn-undo').disabled = !undo.length
  }

  // ------------------------------------------------------------ card menu
  function menuItems(iid) {
    const z = zoneOf(iid)
    const c = card(iid)
    const d = def(iid)
    const I = []
    const add = (label, fn) => I.push({ label, fn })
    const sep = () => I.push(null)
    const onBoard = ['base', 'bfA', 'bfB'].includes(z)
    if (z === 'hand') {
      if (d.type === 'Rune') add('Put into play (runes)', () => move(iid, 'runes'))
      if (d.types.includes('Spell')) add('Cast (resolve, then trash)', () => { move(iid, 'trash', 'end', true); log(`Cast ${d.name}`) })
      add('Play to base', () => move(iid, 'base'))
      add('Play to your battlefield', () => move(iid, 'bfA'))
      add('Play to opponent’s battlefield', () => move(iid, 'bfB'))
      add('Hide facedown at your battlefield', () => { c.fd = true; move(iid, 'bfA') })
      sep()
      add('Discard (trash)', () => move(iid, 'trash'))
      add('Recycle (bottom of deck)', () => move(iid, 'deck', 'bottom'))
      add('Put on top of deck', () => move(iid, 'deck', 'top'))
      add('Banish', () => move(iid, 'banish'))
    } else if (z === 'runes') {
      add(c.ex ? 'Ready' : 'Exhaust (gain 1 energy)', () => { c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${d.name}`) })
      add('Recycle (pay power, bottom of rune deck)', () => move(iid, 'runeDeck', 'bottom'))
      add('Kill / to trash', () => move(iid, 'trash'))
    } else if (z === 'legend') {
      add(c.ex ? 'Ready legend' : 'Exhaust legend', () => { c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${d.name}`) })
    } else if (z === 'champ') {
      add('Play to base', () => move(iid, 'base'))
      add('Play to your battlefield', () => move(iid, 'bfA'))
      add('Play to opponent’s battlefield', () => move(iid, 'bfB'))
      add('Put into hand', () => move(iid, 'hand'))
    } else if (onBoard) {
      add(c.ex ? 'Ready' : 'Exhaust', () => { c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${nm(iid)}`) })
      if (c.fd) add('Reveal (turn face up)', () => { c.fd = false; log(`Revealed ${d.name}`) })
      else add('Turn facedown', () => { c.fd = true })
      sep()
      if (z !== 'base') add('Move to base', () => move(iid, 'base'))
      if (z !== 'bfA') add('Move to your battlefield', () => move(iid, 'bfA'))
      if (z !== 'bfB') add('Move to opponent’s battlefield', () => move(iid, 'bfB'))
      sep()
      add('+1 damage', () => { c.dmg++ })
      if (c.dmg) add('−1 damage', () => { c.dmg-- })
      add('+1 might this turn', () => { c.mod++ })
      add('−1 might this turn', () => { c.mod-- })
      add(c.buff ? 'Remove buff' : 'Buff (+1 might)', () => { c.buff = !c.buff; log(`${c.buff ? 'Buffed' : 'Removed buff from'} ${d.name}`) })
      sep()
      add('Kill (trash)', () => move(iid, 'trash'))
      add('Return to hand', () => move(iid, 'hand'))
      add('Banish', () => move(iid, 'banish'))
      add('Recycle (bottom of deck)', () => move(iid, 'deck', 'bottom'))
      add('Put on top of deck', () => move(iid, 'deck', 'top'))
      if (d.id === (G.z.champ[0] && card(G.z.champ[0]).id) || /Champion/.test(d.super)) add('Return to champion zone', () => move(iid, 'champ'))
    }
    return { title: c.fd && z !== 'hand' ? `Facedown: ${d.name}` : d.name, items: I }
  }

  function openMenu(iid, x, y) {
    const { title, items } = menuItems(iid)
    if (!items.length) return
    const m = $('#menu')
    m.innerHTML = `<div class="mh">${esc(title)}</div>` + items.map((it, i) => (it ? `<button data-i="${i}">${esc(it.label)}</button>` : '<div class="sep"></div>')).join('')
    m.classList.remove('hidden')
    const r = m.getBoundingClientRect()
    m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px'
    m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px'
    m.onclick = (e) => {
      const b = e.target.closest('[data-i]')
      if (!b) return
      closeMenu()
      act(items[+b.dataset.i].fn)
    }
  }
  function closeMenu() { $('#menu').classList.add('hidden') }
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) closeMenu() })

  // ------------------------------------------------------------ pile viewer (trash, banish, search, look at top)
  function openViewer(title, iids, actions, note) {
    let closeFn
    const draw_ = (m) => {
      const list = iids()
      m.querySelector('#v-list').innerHTML = list.length ? list.map((iid) => `<div class="item">${RB.cardHtml(def(iid), { attrs: `data-iid="${iid}"` })}<div class="row">${actions.map((a, i) => `<button class="btn sm" data-a="${i}" data-iid="${iid}">${esc(a.label)}</button>`).join('')}</div></div>`).join('') : '<span class="muted">Empty.</span>'
    }
    closeFn = RB.modal(`<h2>${esc(title)}</h2>${note ? `<p class="small muted">${note}</p>` : ''}<div class="viewer" id="v-list"></div>`, (m) => {
      draw_(m)
      m.addEventListener('click', (e) => {
        const b = e.target.closest('[data-a]')
        if (!b) return
        act(() => actions[+b.dataset.a].fn(b.dataset.iid))
        if (!iids().length) closeFn()
        else draw_(m)
      })
    })
    return closeFn
  }
  const pileActions = (exclude) => [
    { label: 'Hand', fn: (i) => move(i, 'hand') },
    { label: 'Base', fn: (i) => move(i, 'base') },
    { label: 'Top', fn: (i) => move(i, 'deck', 'top') },
    { label: 'Bottom', fn: (i) => move(i, 'deck', 'bottom') },
    { label: 'Trash', fn: (i) => move(i, 'trash') },
    { label: 'Banish', fn: (i) => move(i, 'banish') },
  ].filter((a) => a.label.toLowerCase() !== exclude)

  function viewPile(zone) {
    if (!G) return
    if (zone === 'deck') return searchDeck()
    if (zone === 'runeDeck') return act(() => channel(1))
    openViewer(zone === 'trash' ? 'Trash' : 'Banished', () => G.z[zone].slice().reverse(), pileActions(zone === 'trash' ? 'trash' : 'banish'))
  }
  function searchDeck() {
    if (!G) return
    act(() => log('Searched the main deck.'))
    openViewer('Search main deck', () => G.z.deck.slice().sort((a, b) => RB.cmpCards(def(a), def(b))), pileActions('xx').filter((a) => !['Top', 'Bottom'].includes(a.label)),
      'Sorted by type and cost, not deck order. Shuffle afterwards if the effect says so.')
  }
  function peekTop() {
    if (!G) return
    RB.modal(`<h2>Look at the top of the deck</h2><div class="row"><input class="ctl num" type="number" id="n" value="1" min="1" max="20" style="width:80px"><button class="btn primary" id="go">Look</button></div>`, (m, close) => {
      const go = () => {
        const n = Math.max(1, +m.querySelector('#n').value || 1)
        close()
        act(() => log(`Looked at the top ${n}.`))
        const snapshotTop = G.z.deck.slice(0, n)
        openViewer(`Top ${n} of the main deck`, () => snapshotTop.filter((i) => G.z.deck.includes(i) && G.z.deck.indexOf(i) < n + 20), [
          { label: 'Hand', fn: (i) => move(i, 'hand') },
          { label: 'Bottom', fn: (i) => move(i, 'deck', 'bottom') },
          { label: 'Trash', fn: (i) => move(i, 'trash') },
          { label: 'Base', fn: (i) => move(i, 'base') },
        ], 'Shown in order, top card first. Cards you leave stay on top in this order.')
      }
      m.querySelector('#go').onclick = go
      m.querySelector('#n').onkeydown = (e) => { if (e.key === 'Enter') go() }
      m.querySelector('#n').select()
    })
  }
  function createToken() {
    if (!G) return
    const seen = new Set()
    const toks = RB.tokens.map((t) => ({ t, name: t.name.split(' // ')[0] })).filter(({ name }) => !seen.has(name) && seen.add(name))
    RB.modal(`<h2>Create a token</h2><div class="row" style="margin-bottom:10px"><label>Where <select class="ctl" id="where"><option value="base">Base</option><option value="bfA">Your battlefield</option><option value="bfB">Opponent’s battlefield</option></select></label>
      <label>How many <input class="ctl num" type="number" id="n" value="1" min="1" max="10" style="width:64px"></label></div>
      <div class="viewer">${toks.map(({ t, name }) => `<div class="item">${RB.cardHtml(t, { attrs: `data-tok="${t.id}"` })}<div class="small">${esc(name)}${t.might != null ? ' · ' + t.might + '⚔' : ''}</div></div>`).join('')}</div>`, (m, close) => {
      m.addEventListener('click', (e) => {
        const el = e.target.closest('[data-tok]')
        if (!el) return
        const where = m.querySelector('#where').value
        const n = Math.max(1, Math.min(10, +m.querySelector('#n').value || 1))
        close()
        act(() => {
          for (let i = 0; i < n; i++) G.z[where].push(newCard(el.dataset.tok, { token: true }))
          log(`Created ${n} ${byId[el.dataset.tok].name.split(' // ')[0]} token${n > 1 ? 's' : ''} in ${ZONE_NAMES[where]}`)
        })
      })
    })
  }

  // ------------------------------------------------------------ events
  const table = $('#table')
  let menuTimer = null
  table.addEventListener('click', (e) => {
    if (!G) return
    const pile = e.target.closest('[data-pile]')
    if (pile) {
      if (pile.dataset.pile === 'deck' && !e.shiftKey) return act(() => draw(1))
      return viewPile(e.shiftKey ? 'deck' : pile.dataset.pile)
    }
    const el = e.target.closest('[data-iid]')
    if (el) {
      const iid = el.dataset.iid
      const z = zoneOf(iid)
      if (G.phase === 'mulligan' && z === 'hand') {
        if (mullSel.has(iid)) mullSel.delete(iid)
        else if (mullSel.size < 2) mullSel.add(iid)
        render()
        return
      }
      if (z === 'runes' && !e.altKey) return act(() => { const c = card(iid); c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${def(iid).name}`) })
      // Wait briefly so a double-click (exhaust / play) doesn't also open the menu.
      clearTimeout(menuTimer)
      const x = e.clientX
      const y = e.clientY
      menuTimer = setTimeout(() => openMenu(iid, x, y), e.detail > 1 ? 1e9 : 230)
      return
    }
    const ctrl = e.target.closest('[data-ctrl]')
    if (ctrl) { const [k, v] = ctrl.dataset.ctrl.split(':'); return act(() => { G.bf[k].ctrl = v; log(`${k === 'A' ? 'Your' : 'Opponent’s'} battlefield is now ${{ me: 'controlled by you', none: 'uncontrolled', opp: 'controlled by the opponent' }[v]}.`) }) }
    const sc = e.target.closest('[data-score]')
    if (sc) { const [k] = sc.dataset.score.split(':'); return act(() => { G.bf[k].ctrl = 'me'; G.mePts++; log(`Conquered ${G.bf[k].id ? byId[G.bf[k].id].name : 'a battlefield'}: +1 point.`) }) }
    if (e.target.id === 'btn-mull') return confirmMulligan()
  })
  table.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('[data-iid]')
    if (!el || !G) return
    e.preventDefault()
    openMenu(el.dataset.iid, e.clientX, e.clientY)
  })
  table.addEventListener('dblclick', (e) => {
    const el = e.target.closest('[data-iid]')
    clearTimeout(menuTimer)
    if (!el || !G || G.phase === 'mulligan') return
    closeMenu()
    const iid = el.dataset.iid
    const z = zoneOf(iid)
    if (z === 'hand') act(() => { const t = def(iid).type; if (t === 'Spell') { move(iid, 'trash', 'end', true); log(`Cast ${def(iid).name}`) } else move(iid, t === 'Rune' ? 'runes' : 'base') })
    else if (['base', 'bfA', 'bfB', 'legend'].includes(z)) act(() => { const c = card(iid); c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${nm(iid)}`) })
  })
  table.addEventListener('change', (e) => {
    const k = e.target.dataset.enemy
    if (k) act(() => { G.bf[k].enemy = Math.max(0, +e.target.value || 0) })
  })

  // Drag and drop between zones. Dropping on the main deck pile puts the card on top.
  let dragIid = null
  table.addEventListener('dragstart', (e) => {
    const el = e.target.closest('[data-iid]')
    if (!el) return
    dragIid = el.dataset.iid
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', dragIid)
    closeMenu()
  })
  table.addEventListener('dragover', (e) => {
    const z = e.target.closest('[data-zone]')
    if (!z || !dragIid) return
    e.preventDefault()
    document.querySelectorAll('.zone.drop').forEach((x) => x !== z && x.classList.remove('drop'))
    z.classList.add('drop')
  })
  table.addEventListener('dragleave', (e) => { const z = e.target.closest('[data-zone]'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('drop') })
  table.addEventListener('drop', (e) => {
    const z = e.target.closest('[data-zone]')
    document.querySelectorAll('.zone.drop').forEach((x) => x.classList.remove('drop'))
    if (!z || !dragIid || !G) return
    e.preventDefault()
    const to = z.dataset.zone
    const iid = dragIid
    dragIid = null
    if (zoneOf(iid) === to) return
    act(() => move(iid, to, ['deck', 'runeDeck'].includes(to) ? (to === 'runeDeck' ? 'bottom' : 'top') : 'end'))
  })
  table.addEventListener('dragend', () => { dragIid = null; document.querySelectorAll('.zone.drop').forEach((x) => x.classList.remove('drop')) })

  $('.sidebar').addEventListener('click', (e) => {
    const p = e.target.closest('[data-pts]')
    if (!p || !G) return
    const [who, d] = p.dataset.pts.split(':')
    act(() => { const k = who === 'me' ? 'mePts' : 'oppPts'; G[k] = Math.max(0, G[k] + +d); log(`${who === 'me' ? 'Your' : 'Opponent’s'} points: ${G[k]}`) })
  })
  $('#btn-newgame').onclick = () => openSetup(location.hash.slice(1) || (G && G.deckId))
  $('#btn-next').onclick = () => G && nextTurn()
  $('#btn-draw').onclick = () => act(() => draw(1))
  $('#btn-channel').onclick = () => act(() => channel(1))
  $('#btn-shuffle').onclick = () => act(() => { RB.shuffle(G.z.deck); log('Shuffled the main deck.') })
  $('#btn-peek').onclick = peekTop
  $('#btn-search').onclick = searchDeck
  $('#btn-token').onclick = createToken
  $('#btn-endturn').onclick = endTurnCleanup
  $('#btn-ready-runes').onclick = () => act(() => { for (const i of G.z.runes) card(i).ex = false; log('Readied all runes.') })
  $('#btn-undo').onclick = doUndo
  $('#images').onchange = (e) => { RB.setImages(e.target.checked); render() }
  function doUndo() { if (!undo.length) return; G = JSON.parse(undo.pop()); mullSel = new Set(); save(); render() }

  document.addEventListener('keydown', (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.querySelector('.modal-bg')) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return doUndo() }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const k = e.key.toLowerCase()
    if (k === 'd') act(() => draw(1))
    else if (k === 'c') act(() => channel(1))
    else if (k === 'n' && G) nextTurn()
    else if (k === 'z') doUndo()
    else if (k === 'escape') closeMenu()
  })

  // ------------------------------------------------------------ boot
  RB.installPreview(document.body)
  try { G = JSON.parse(localStorage.getItem(GAME_KEY) || 'null') } catch (e) { G = null }
  if (G && (!G.z || !G.cards || Object.values(G.cards).some((c) => !byId[c.id]))) G = null
  const want = location.hash.slice(1)
  render()
  if (want && (!G || G.deckId !== want)) {
    const d = RB.Store.get(want)
    if (d) openSetup(want)
  } else if (!G) openSetup()
})()
