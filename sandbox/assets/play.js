/* Sandbox: play a saved deck solo (goldfish) or against a second deck, hotseat style (you play both sides).
   Game state lives in localStorage so a refresh resumes the game. */
(function () {
  'use strict'
  const { byId, esc } = RB
  const $ = (s) => document.querySelector(s)
  const GAME_KEY = 'riftbound.sandbox.game.v2'
  const ZONES = ['deck', 'hand', 'base', 'trash', 'banish', 'runeDeck', 'runes', 'legend', 'champ', 'bfA', 'bfB']
  const BOARD = ['base', 'bfA', 'bfB', 'champ', 'legend', 'runes']
  const ZONE_NAMES = { deck: 'main deck', hand: 'hand', base: 'base', trash: 'trash', banish: 'banishment', runeDeck: 'rune deck', runes: 'runes in play',
    legend: 'legend zone', champ: 'champion zone' }

  let G = null
  let undo = []
  const mullSel = [new Set(), new Set()]

  // ------------------------------------------------------------ state helpers
  function save() { try { localStorage.setItem(GAME_KEY, JSON.stringify(G)) } catch (e) { /* storage full: ignore */ } }
  function snapshot() { undo.push(JSON.stringify(G)); if (undo.length > 150) undo.shift() }
  function act(fn) { if (!G) return; snapshot(); fn(); save(); render() }
  function log(msg, head) { G.log.push({ t: G.turn, m: msg, head: !!head }); if (G.log.length > 500) G.log.shift() }
  const card = (iid) => G.cards[iid]
  const def = (iid) => byId[G.cards[iid].id]
  const P = (pl) => G.p[pl]
  const other = (pl) => 1 - pl
  const pname = (pl) => P(pl).name
  const bfOf = (pl) => (pl === 0 ? 'bfA' : 'bfB')
  const bfName = (k) => (G.bf[k].id ? byId[G.bf[k].id].name : k === 'A' ? 'your battlefield' : 'the opponent’s battlefield')
  const zoneLabel = (pl, z) => (z === 'bfA' ? bfName('A') : z === 'bfB' ? bfName('B') : `${G.vs ? pname(pl) + '’s ' : ''}${ZONE_NAMES[z]}`)
  function locate(iid) {
    for (const pl of [0, 1]) for (const z of ZONES) if (P(pl).z[z].includes(iid)) return { pl, z }
    return null
  }
  const hiddenHand = (pl) => pl === 1 && G.vs && $('#hide-opp').checked
  const nm = (iid) => { const l = locate(iid); return card(iid).fd && l && l.z !== 'hand' ? 'a facedown card' : def(iid).name }
  function newCard(id, owner, extra) { const iid = 'c' + (G.seq++); G.cards[iid] = Object.assign({ iid, id, owner, ex: false, dmg: 0, mod: 0, buff: false, fd: false }, extra || {}); return iid }

  /** Move a card to player pl's zone z. Cards leaving play go to their owner's zones. pos: 'top' | 'bottom' | 'end'. Tokens that leave play cease to exist. */
  function move(iid, pl, z, pos, quiet) {
    const from = locate(iid)
    if (!from) return
    const c = card(iid)
    if (!BOARD.includes(z)) pl = c.owner
    const label = nm(iid)
    P(from.pl).z[from.z] = P(from.pl).z[from.z].filter((x) => x !== iid)
    if (c.token && !BOARD.includes(z)) { log(`${def(iid).name} token removed`); delete G.cards[iid]; return }
    if (!BOARD.includes(z) || z === 'champ') { c.ex = false; c.dmg = 0; c.mod = 0; c.buff = false; c.fd = false }
    if (pos === 'top') P(pl).z[z].unshift(iid)
    else P(pl).z[z].push(iid)
    if (!quiet) {
      const where = (pos === 'top' ? 'top of ' : pos === 'bottom' ? 'bottom of ' : '') + zoneLabel(pl, z)
      const secret = from.z === 'hand' && hiddenHand(from.pl) && !BOARD.includes(z) && z !== 'trash' && z !== 'banish'
      log(`${secret ? 'A card' : label}: ${zoneLabel(from.pl, from.z)} → ${where}${from.pl !== pl && BOARD.includes(z) && BOARD.includes(from.z) ? ` (now controlled by ${pname(pl)})` : ''}`)
    }
  }

  function draw(pl, n, quiet) {
    const p = P(pl)
    for (let i = 0; i < n; i++) {
      if (!p.z.deck.length) {
        // Burn out: shuffle the trash into the deck; the opponent scores a point.
        if (!p.z.trash.length) { log(`${pname(pl)}: main deck and trash are empty, nothing to draw.`); return }
        p.z.deck = RB.shuffle(p.z.trash.splice(0))
        P(other(pl)).pts++
        log(`${pname(pl)} burns out! Trash shuffled into the main deck, ${pname(other(pl))} scores 1.`)
      }
      const iid = p.z.deck.shift()
      p.z.hand.push(iid)
      if (!quiet) log(hiddenHand(pl) ? `${pname(pl)} drew a card` : `${G.vs ? pname(pl) + ' drew' : 'Drew'} ${def(iid).name}`)
    }
  }
  function channel(pl, n) {
    const p = P(pl)
    for (let i = 0; i < n; i++) {
      if (!p.z.runeDeck.length) { log(`${pname(pl)}: rune deck is empty.`); return }
      const iid = p.z.runeDeck.shift()
      p.z.runes.push(iid)
      log(`${G.vs ? pname(pl) + ' channeled' : 'Channeled'} ${def(iid).name}`)
    }
  }

  // ------------------------------------------------------------ setup
  function emptyZones() { return Object.fromEntries(ZONES.map((z) => [z, []])) }
  function loadDeck(pl, deck) {
    const p = P(pl)
    if (deck.legend) p.z.legend.push(newCard(deck.legend, pl))
    if (deck.champion) p.z.champ.push(newCard(deck.champion, pl))
    for (const [id, q] of Object.entries(deck.main)) for (let i = 0; i < q; i++) p.z.deck.push(newCard(id, pl))
    for (const [id, q] of Object.entries(deck.runes)) for (let i = 0; i < q; i++) p.z.runeDeck.push(newCard(id, pl))
    RB.shuffle(p.z.deck)
    RB.shuffle(p.z.runeDeck)
    draw(pl, 4, true)
  }
  function newGame(me, opp, opts) {
    // Players are named after their legends ("Viktor", "Lillia"), so the log reads naturally.
    const short = (d) => (d && byId[d.legend] ? byId[d.legend].name.split(',')[0] : null)
    let names = [short(me) || 'You', short(opp) || 'Opponent']
    if (!opp) names = [names[0], 'Opponent']
    else if (names[0] === names[1]) names = [names[0] + ' (you)', names[1] + ' (opp)']
    G = { v: 2, seq: 1, turn: 0, active: opts.first, acting: 0, first: opts.first, vs: !!opp, phase: 'mulligan', mulled: [false, !opp], cards: {}, log: [],
      p: [{ name: names[0], deckId: me.id, deckName: me.name, pts: 0, turns: 0, z: emptyZones() },
        { name: names[1], deckId: opp ? opp.id : null, deckName: opp ? opp.name : '', pts: 0, turns: 0, z: emptyZones() }],
      bf: { A: { id: opts.bf || null, ctrl: null, enemy: 0 }, B: { id: opts.oppBf || null, ctrl: null, enemy: 0 } } }
    undo = []
    mullSel[0].clear(); mullSel[1].clear()
    log(opp ? `New game: ${me.name} vs ${opp.name}. ${pname(opts.first)} goes first.` : `New game with ${me.name}. You go ${opts.first === 0 ? 'first' : 'second'}.`)
    loadDeck(0, me)
    if (opp) loadDeck(1, opp)
    log(`Your opening hand: ${P(0).z.hand.map((i) => def(i).name).join(', ')}`)
    if (opp) log(hiddenHand(1) ? 'Opponent drew 4.' : `Opponent’s opening hand: ${P(1).z.hand.map((i) => def(i).name).join(', ')}`)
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
    const metas = RB.DATA.metaDecks
    const allBfs = RB.playable.filter((c) => c.type === 'Battlefield').sort((a, b) => a.name.localeCompare(b.name))
    const deckFor = (v) => (!v ? null : v.startsWith('s:') ? decks.find((d) => d.id === v.slice(2)) : RB.metaToDeck(metas.find((m) => m.id === v.slice(2))))
    const issuesHtml = (d) => {
      const issues = RB.validate(d).filter((i) => i.level !== 'ok')
      return issues.length ? `<span style="color:var(--warn)">${issues.length} rule issue${issues.length > 1 ? 's' : ''} (you can still play):</span> ${issues.slice(0, 2).map((i) => esc(i.msg)).join(' ')}` : '<span style="color:var(--good)">Legal deck.</span>'
    }
    const anyBf = `<optgroup label="Any battlefield">${allBfs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</optgroup>`
    const bfOptions = (d, none) => (d && d.bf.length ? `<option value="random">Random from the deck’s ${d.bf.length}</option>` + d.bf.map((id) => `<option value="${id}">${esc(byId[id].name)}</option>`).join('') : `<option value="">${none}</option>`) + anyBf
    const sel0 = decks.find((d) => d.id === preselect) || decks[0]
    const metaOpts = metas.map((m) => `<option value="m:${esc(m.id)}">${esc(byId[m.legend].name)} · ${esc(m.player || '?')} #${m.rank ?? '?'} (${esc(m.date)})</option>`).join('')
    const goldfishNote = 'Goldfish: no opponent cards, just an enemy might number on each battlefield.'
    RB.modal(`<h2>New game</h2><div class="setup-grid">
      <span class="label">Your deck</span><select class="ctl" id="s-deck">${decks.map((d) => `<option value="s:${esc(d.id)}" ${d.id === sel0.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
      <span class="label">Rules check</span><div id="s-issues" class="small"></div>
      <span class="label">Your battlefield</span><select class="ctl" id="s-bf"></select>
      <span class="label">Opponent</span><select class="ctl" id="s-opp"><option value="">No opponent deck (goldfish)</option>
        <optgroup label="Your saved decks">${decks.map((d) => `<option value="s:${esc(d.id)}">${esc(d.name)}</option>`).join('')}</optgroup>
        <optgroup label="Tournament Top-8 lists">${metaOpts}</optgroup></select>
      <span class="label">Opponent check</span><div id="s-oissues" class="small muted"></div>
      <span class="label">Opponent’s battlefield</span><select class="ctl" id="s-obf"></select>
      <span class="label">Turn order</span><div class="row"><label><input type="radio" name="first" value="0" checked> You go first</label><label><input type="radio" name="first" value="1"> Opponent goes first</label><label><input type="radio" name="first" value="r"> Random</label></div>
      </div><p class="small muted">Against a deck you play both sides on this screen. The player going second channels 3 runes on their first turn.</p>
      <div class="row" style="margin-top:10px"><button class="btn gold" id="s-go">Shuffle up and draw 4</button></div>`, (m, close) => {
      const fillMe = () => {
        const d0 = deckFor(m.querySelector('#s-deck').value)
        m.querySelector('#s-issues').innerHTML = issuesHtml(d0)
        m.querySelector('#s-bf').innerHTML = bfOptions(d0, 'None')
      }
      const fillOpp = () => {
        const d1 = deckFor(m.querySelector('#s-opp').value)
        m.querySelector('#s-oissues').innerHTML = d1 ? issuesHtml(d1) : goldfishNote
        m.querySelector('#s-obf').innerHTML = bfOptions(d1, 'None / unknown')
      }
      fillMe(); fillOpp()
      m.querySelector('#s-deck').onchange = fillMe
      m.querySelector('#s-opp').onchange = fillOpp
      m.querySelector('#s-go').onclick = () => {
        const d0 = deckFor(m.querySelector('#s-deck').value)
        const d1 = deckFor(m.querySelector('#s-opp').value)
        const pickBf = (v, d) => (v === 'random' ? (d && d.bf.length ? d.bf[Math.floor(Math.random() * d.bf.length)] : null) : v || null)
        let first = m.querySelector('input[name=first]:checked').value
        first = first === 'r' ? (Math.random() < 0.5 ? 0 : 1) : +first
        const bf = pickBf(m.querySelector('#s-bf').value, d0)
        const oppBf = pickBf(m.querySelector('#s-obf').value, d1)
        close()
        history.replaceState(null, '', '#' + d0.id)
        newGame(d0, d1, { bf, oppBf, first })
      }
    })
  }

  function confirmMulligan(pl) {
    act(() => {
      const p = P(pl)
      const chosen = [...mullSel[pl]]
      for (const iid of chosen) p.z.hand = p.z.hand.filter((x) => x !== iid)
      draw(pl, chosen.length, true)
      for (const iid of RB.shuffle(chosen)) p.z.deck.push(iid)
      const who = G.vs ? pname(pl) + ' ' : ''
      if (hiddenHand(pl)) log(chosen.length ? `${who}mulliganed ${chosen.length}.` : `${who}kept.`)
      else log(chosen.length ? `${who}${G.vs ? 'mulliganed' : 'Mulliganed'} ${chosen.length}: ${chosen.map((i) => def(i).name).join(', ')} (to the bottom). Hand: ${p.z.hand.map((i) => def(i).name).join(', ')}` : `${who}${G.vs ? 'kept' : 'Kept'} the opening hand.`)
      G.mulled[pl] = true
      mullSel[pl].clear()
      if (G.mulled[0] && G.mulled[1]) G.phase = 'play'
    })
  }

  function startTurn(pl) {
    const p = P(pl)
    G.turn++
    G.active = pl
    G.acting = pl
    p.turns++
    log(G.vs ? `— Turn ${G.turn} · ${pname(pl)} —` : `— Turn ${G.turn} —`, true)
    for (const z of BOARD) for (const iid of p.z[z]) card(iid).ex = false
    log(`${G.vs ? pname(pl) + ' awakens' : 'Awaken'}: readied all ${G.vs ? 'their' : 'your'} cards.`)
    if ($('#auto-hold').checked) {
      for (const k of ['A', 'B']) {
        if (G.bf[k].ctrl === pl) { p.pts++; log(`${pname(pl)} held ${bfName(k)}: +1 point.`) }
      }
    }
    channel(pl, p.turns === 1 && pl !== G.first ? 3 : 2)
    draw(pl, 1)
  }

  function clearEndOfTurn() { for (const c of Object.values(G.cards)) { c.dmg = 0; c.mod = 0 } }

  function nextTurn() {
    act(() => {
      if (G.phase === 'mulligan') { // starting the game keeps any hand not yet mulliganed
        for (const pl of [0, 1]) if (!G.mulled[pl]) { G.mulled[pl] = true; mullSel[pl].clear(); log(`${G.vs ? pname(pl) + ' kept' : 'Kept'} the opening hand.`) }
        G.phase = 'play'
      }
      if (G.turn > 0) clearEndOfTurn()
      if (!G.vs) startTurn(0)
      else startTurn(G.turn === 0 ? G.first : other(G.active))
    })
  }

  // ------------------------------------------------------------ rendering
  function boardCard(iid) {
    const c = card(iid)
    const d = byId[c.id]
    const loc = locate(iid)
    const inHand = loc && loc.z === 'hand'
    const faceDown = (c.fd && !inHand) || (inHand && hiddenHand(loc.pl))
    const might = d.might != null ? d.might + c.mod + (c.buff ? 1 : 0) : null
    const extra = (c.dmg ? `<span class="dmg">${c.dmg}</span>` : '') +
      (c.mod ? `<span class="mod ${c.mod < 0 ? 'neg' : ''}">${c.mod > 0 ? '+' : ''}${c.mod}⚔</span>` : '') +
      (c.buff ? '<span class="buff">BUFF</span>' : '') + (c.token ? '<span class="tok">TOKEN</span>' : '')
    const sel = loc && mullSel[loc.pl].has(iid)
    const cls = [c.ex ? 'ex' : '', sel ? 'sel' : '', d.type === 'Battlefield' ? 'landscape' : ''].join(' ')
    if (faceDown) return `<div class="card back ${cls}" data-iid="${iid}" draggable="true" title="${inHand ? 'Card in hand' : 'Facedown card'}">${inHand ? '' : extra}</div>`
    return RB.cardHtml(d, { cls, attrs: `data-iid="${iid}" draggable="true" title="${might != null ? esc(d.name) + ' · ' + might + ' might' : esc(d.name)}"`, extra })
  }
  const unitMight = (list) => list.reduce((a, iid) => { const c = card(iid); const d = byId[c.id]; return a + (d.might != null && !c.fd && d.types.includes('Unit') ? Math.max(0, d.might + c.mod + (c.buff ? 1 : 0)) : 0) }, 0)

  function pileHtml(pl, zone, label, faceUp) {
    const list = P(pl).z[zone]
    const top = list.length ? (faceUp ? boardCard(list[list.length - 1]) : '<div class="card back"></div>') : '<div class="empty"></div>'
    return `<div class="pile zone" data-zone="${pl}:${zone}" data-pile="${pl}:${zone}"><div class="zl" style="justify-content:center">${label}</div>${top}<div class="n num">${list.length}</div></div>`
  }
  const zoneHtml = (pl, z, label, cls, info) => `<div class="zone ${cls || ''}" data-zone="${pl}:${z}"><div class="zl">${label}${info ? ` <span class="muted">${info}</span>` : ''}</div><div class="zc">${P(pl).z[z].map((i) => boardCard(i)).join('')}</div></div>`

  function areaHtml(pl) {
    const p = P(pl)
    const ready = p.z.runes.filter((i) => !card(i).ex)
    const byDom = {}
    for (const i of ready) { const d = def(i).dom[0] || 'Colorless'; byDom[d] = (byDom[d] || 0) + 1 }
    const runeInfo = `· <b>${ready.length}</b> ready of ${p.z.runes.length}` + (Object.keys(byDom).length ? ' (' + Object.entries(byDom).map(([d, n]) => `<i class="dot" style="background:${RB.DOMAIN_COLORS[d]}"></i> ${n}`).join(' ') + ')' : '') + (pl === 0 ? ' · click a rune to exhaust it for energy' : '')
    const mull = G.phase === 'mulligan' && !G.mulled[pl]
      ? `<span class="mull">Mulligan: click up to 2 cards to set aside (${mullSel[pl].size}/2) <button class="btn sm gold" data-mull="${pl}">${mullSel[pl].size ? 'Mulligan ' + mullSel[pl].size : 'Keep hand'}</button></span>` : ''
    const head = G.vs ? `<div class="area-head" data-acting="${pl}" style="cursor:pointer" title="Click to act as this player"><span>${esc(pname(pl))}${pl === 0 ? ' (you)' : ''}</span><span class="muted small">${esc(p.deckName)} · ${p.pts} pts</span>${G.turn && G.active === pl ? '<span class="turnflag">● their turn</span>' : ''}${G.acting === pl ? '<span class="who">(buttons act for this player)</span>' : ''}</div>` : ''
    const zonesRow = `<div class="mid"><div class="side-zones">${zoneHtml(pl, 'legend', 'Legend', 'small-zone')}${zoneHtml(pl, 'champ', 'Champion zone', 'small-zone')}</div>${zoneHtml(pl, 'base', 'Base', 'base', p.z.base.length ? `· ${unitMight(p.z.base)} might` : '')}</div>`
    const runesRow = `<div class="lower"><div class="zone runes" data-zone="${pl}:runes"><div class="zl">Runes in play <span class="muted">${runeInfo}</span> <button class="btn sm" data-ready-runes="${pl}">Ready all</button></div><div class="zc">${p.z.runes.map((i) => boardCard(i)).join('')}</div></div>
      <div class="piles">${pileHtml(pl, 'runeDeck', 'Rune deck')}${pileHtml(pl, 'deck', 'Main deck')}${pileHtml(pl, 'trash', 'Trash', true)}${pileHtml(pl, 'banish', 'Banished', true)}</div></div>`
    const handRow = `<div class="zone hand" data-zone="${pl}:hand"><div class="zl">Hand <span class="muted">· ${p.z.hand.length} card${p.z.hand.length === 1 ? '' : 's'}</span> ${mull}</div><div class="zc">${p.z.hand.map((i) => boardCard(i)).join('')}</div></div>`
    return pl === 1 ? head + handRow + runesRow + zonesRow : head + zonesRow + runesRow + handRow
  }

  function render() {
    $('#images').checked = RB.showImages
    if (!G) {
      $('#bfs').innerHTML = ''
      $('#area-0').innerHTML = ''
      $('#area-1').innerHTML = ''
      $('#area-1').classList.add('hidden')
      $('#acting').classList.add('hidden')
      $('#hide-wrap').classList.add('hidden')
      $('#deck-title').textContent = ''
      $('#log').innerHTML = '<li class="muted">Click <b>New game</b> to start.</li>'
      return
    }
    const vs = G.vs
    $('#deck-title').textContent = vs ? `${P(0).deckName}  vs  ${P(1).deckName}` : P(0).deckName
    $('#nav-builder').href = 'deckbuilder.html#' + P(0).deckId
    $('#turn').textContent = G.turn || '–'
    for (const pl of [0, 1]) {
      $('#pts-' + pl).textContent = P(pl).pts
      $('#pts-' + pl).classList.toggle('win', P(pl).pts >= 8)
    }
    $('#name-0').textContent = vs ? `${pname(0)} (you)` : 'You'
    $('#name-1').textContent = vs ? pname(1) : 'Opponent'
    const winner = [0, 1].find((pl) => P(pl).pts >= 8)
    $('#goal').innerHTML = winner === 0 ? '<b class="win">You reached 8 points!</b>' : winner === 1 ? `<b style="color:var(--bad)">${esc(pname(1))} reached 8 points.</b>`
      : vs ? (G.turn ? `${esc(pname(G.active))}’s turn. First to 8 points wins.` : `${esc(pname(G.first))} goes first. First to 8 points wins.`) : `First to 8 points wins. You go ${G.first === 0 ? 'first' : 'second'}.`
    $('#btn-next').textContent = vs ? (G.turn ? `Pass turn to ${pname(other(G.active))}  (N)` : `Start ${pname(G.first)}’s first turn  (N)`) : 'Start next turn  (N)'
    $('#next-help').textContent = vs ? 'Clears damage and this-turn might, then the next player readies, scores battlefields they hold, channels 2 runes (3 on the second player’s first turn) and draws 1.'
      : 'Readies everything, scores battlefields you hold, channels 2 runes (3 on the second player’s first turn) and draws 1.'
    $('#acting').innerHTML = vs ? [0, 1].map((pl) => `<button class="btn sm ${G.acting === pl ? 'on' : ''}" data-acting="${pl}">Act as ${esc(pname(pl))}</button>`).join('') : ''
    $('#acting').classList.toggle('hidden', !vs)
    $('#hide-wrap').classList.toggle('hidden', !vs)

    $('#bfs').innerHTML = ['A', 'B'].map((k) => {
      const b = G.bf[k]
      const bc = b.id ? byId[b.id] : null
      const z = 'bf' + k
      const ctrlCls = b.ctrl === 0 ? 'me' : b.ctrl === 1 ? 'opp' : 'none'
      const ctrlBtns = [[0, vs ? pname(0) : 'Mine'], [null, 'Open'], [1, vs ? pname(1) : 'Theirs']].map(([v, l]) => `<button class="btn sm ${b.ctrl === v ? 'primary' : ''}" data-ctrl="${k}:${v}">${l}</button>`).join('')
      const sides = vs
        ? `<div class="sides"><div class="side s1 zone" data-zone="1:${z}"><div class="zl">${esc(pname(1))} · ${unitMight(P(1).z[z])} might</div><div class="zc">${P(1).z[z].map((i) => boardCard(i)).join('')}</div></div>
           <div class="side s0 zone" data-zone="0:${z}"><div class="zl">${esc(pname(0))} (you) · ${unitMight(P(0).z[z])} might</div><div class="zc">${P(0).z[z].map((i) => boardCard(i)).join('')}</div></div></div>`
        : `<div class="zone" data-zone="0:${z}" style="border:0;background:none;padding:0"><div class="zc">${P(0).z[z].map((i) => boardCard(i)).join('')}</div></div>`
      return `<div class="zone bf ${ctrlCls}"><div class="bf-card">${bc ? RB.cardHtml(bc, { cls: 'landscape' }) : '<div class="muted small">No battlefield</div>'}
        <div class="ctrl">${ctrlBtns}</div>
        ${vs ? '' : `<div class="might">Your might <b>${unitMight(P(0).z[z])}</b><br>Enemy might <input class="ctl small num" type="number" min="0" value="${b.enemy}" data-enemy="${k}"></div>`}
        <div class="ctrl"><button class="btn sm" data-score="${k}" title="${vs ? 'The acting player conquers' : 'Conquer'}: take control and score 1">Conquer +1</button></div></div>
        <div><div class="zl">${k === 'A' ? 'Your battlefield' : 'Opponent’s battlefield'}${bc ? ' · ' + esc(bc.name) : ''}</div>${sides}</div></div>`
    }).join('')

    $('#area-0').innerHTML = areaHtml(0)
    $('#area-1').innerHTML = vs ? areaHtml(1) : ''
    $('#area-1').classList.toggle('hidden', !vs)
    $('#area-0').classList.toggle('acting-on', vs && G.acting === 0)
    $('#area-1').classList.toggle('acting-on', vs && G.acting === 1)

    let html = ''
    for (const e of G.log.slice(-150)) html += e.head ? `<li class="t">${esc(e.m)}</li>` : `<li>${esc(e.m)}</li>`
    $('#log').innerHTML = html
    const lp = $('.log-panel')
    lp.scrollTop = lp.scrollHeight
    $('#btn-undo').disabled = !undo.length
  }

  // ------------------------------------------------------------ card menu
  function menuItems(iid) {
    const { pl, z } = locate(iid)
    const c = card(iid)
    const d = def(iid)
    const I = []
    const add = (label, fn) => I.push({ label, fn })
    const sep = () => I.push(null)
    const onBoard = ['base', 'bfA', 'bfB'].includes(z)
    const myBf = bfOf(pl)
    const who = G.vs ? pname(pl) + ' ' : ''
    const playTargets = () => {
      add('Play to base', () => move(iid, pl, 'base'))
      add(`Play to ${bfName('A')}`, () => move(iid, pl, 'bfA'))
      add(`Play to ${bfName('B')}`, () => move(iid, pl, 'bfB'))
    }
    if (z === 'hand') {
      if (d.type === 'Rune') add('Put into play (runes)', () => move(iid, pl, 'runes'))
      if (d.types.includes('Spell')) add('Cast (resolve, then trash)', () => { move(iid, pl, 'trash', 'end', true); log(`${G.vs ? who + 'cast' : 'Cast'} ${d.name}`) })
      playTargets()
      add(`Hide facedown at ${bfName(myBf.slice(2))}`, () => { move(iid, pl, myBf, 'end', true); c.fd = true; log(`${G.vs ? who + 'hid' : 'Hid'} a card at ${bfName(myBf.slice(2))}`) })
      sep()
      add('Discard (trash)', () => move(iid, pl, 'trash'))
      add('Recycle (bottom of deck)', () => move(iid, pl, 'deck', 'bottom'))
      add('Put on top of deck', () => move(iid, pl, 'deck', 'top'))
      add('Banish', () => move(iid, pl, 'banish'))
    } else if (z === 'runes') {
      add(c.ex ? 'Ready' : 'Exhaust (gain 1 energy)', () => { c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${d.name}`) })
      add('Recycle (pay power, bottom of rune deck)', () => move(iid, pl, 'runeDeck', 'bottom'))
      add('Kill / to trash', () => move(iid, pl, 'trash'))
    } else if (z === 'legend') {
      add(c.ex ? 'Ready legend' : 'Exhaust legend', () => { c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${d.name}`) })
    } else if (z === 'champ') {
      playTargets()
      add('Put into hand', () => move(iid, pl, 'hand'))
    } else if (onBoard) {
      add(c.ex ? 'Ready' : 'Exhaust', () => { c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${nm(iid)}`) })
      if (c.fd) add('Reveal (turn face up)', () => { c.fd = false; log(`Revealed ${d.name}`) })
      else add('Turn facedown', () => { c.fd = true })
      sep()
      if (z !== 'base') add('Move to base', () => move(iid, pl, 'base'))
      if (z !== 'bfA') add(`Move to ${bfName('A')}`, () => move(iid, pl, 'bfA'))
      if (z !== 'bfB') add(`Move to ${bfName('B')}`, () => move(iid, pl, 'bfB'))
      sep()
      add('+1 damage', () => { c.dmg++ })
      if (c.dmg) add('−1 damage', () => { c.dmg-- })
      add('+1 might this turn', () => { c.mod++ })
      add('−1 might this turn', () => { c.mod-- })
      add(c.buff ? 'Remove buff' : 'Buff (+1 might)', () => { c.buff = !c.buff; log(`${c.buff ? 'Buffed' : 'Removed buff from'} ${d.name}`) })
      sep()
      add('Kill (trash)', () => move(iid, pl, 'trash'))
      add('Return to hand', () => move(iid, pl, 'hand'))
      add('Banish', () => move(iid, pl, 'banish'))
      add('Recycle (bottom of deck)', () => move(iid, pl, 'deck', 'bottom'))
      add('Put on top of deck', () => move(iid, pl, 'deck', 'top'))
      if (/Champion/.test(d.super) && c.owner === pl) add('Return to champion zone', () => move(iid, pl, 'champ'))
      if (G.vs) add(`Give control to ${pname(other(pl))}`, () => move(iid, other(pl), z))
    }
    const hidden = (c.fd && z !== 'hand') || (z === 'hand' && hiddenHand(pl))
    return { title: (G.vs ? pname(pl) + ': ' : '') + (hidden ? (z === 'hand' ? 'card in hand' : `facedown ${d.name}`) : d.name), items: I }
  }

  function openMenu(iid, x, y) {
    if (!locate(iid)) return
    const { title, items } = menuItems(iid)
    if (!items.length) return
    const m = $('#menu')
    m.innerHTML = `<div class="mh">${esc(title)}</div>` + items.map((it, i) => (it ? `<button data-i="${i}">${esc(it.label)}</button>` : '<div class="sep"></div>')).join('')
    m.classList.remove('hidden')
    const r = m.getBoundingClientRect()
    m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px'
    m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px'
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
  const pileActions = (pl) => [
    { label: 'Hand', fn: (i) => move(i, pl, 'hand') },
    { label: 'Base', fn: (i) => move(i, pl, 'base') },
    { label: 'Top', fn: (i) => move(i, pl, 'deck', 'top') },
    { label: 'Bottom', fn: (i) => move(i, pl, 'deck', 'bottom') },
    { label: 'Trash', fn: (i) => move(i, pl, 'trash') },
    { label: 'Banish', fn: (i) => move(i, pl, 'banish') },
  ]
  const whose = (pl) => (G.vs ? `${pname(pl)}’s ` : '')

  function viewPile(pl, zone) {
    if (!G) return
    if (zone === 'deck') return searchDeck(pl)
    if (zone === 'runeDeck') return act(() => channel(pl, 1))
    openViewer(whose(pl) + (zone === 'trash' ? 'trash' : 'banished cards'), () => P(pl).z[zone].slice().reverse(), pileActions(pl).filter((a) => a.label.toLowerCase() !== (zone === 'trash' ? 'trash' : 'banish')))
  }
  function searchDeck(pl) {
    if (!G) return
    act(() => log(`${G.vs ? pname(pl) + ' searched' : 'Searched'} the main deck.`))
    openViewer(`Search ${whose(pl)}main deck`, () => P(pl).z.deck.slice().sort((a, b) => RB.cmpCards(def(a), def(b))), pileActions(pl).filter((a) => !['Top', 'Bottom'].includes(a.label)),
      'Sorted by type and cost, not deck order. Shuffle afterwards if the effect says so.')
  }
  function peekTop(pl) {
    if (!G) return
    RB.modal(`<h2>Look at the top of ${whose(pl) || 'the '}deck</h2><div class="row"><input class="ctl num" type="number" id="n" value="1" min="1" max="20" style="width:80px"><button class="btn primary" id="go">Look</button></div>`, (m, close) => {
      const go = () => {
        const n = Math.max(1, +m.querySelector('#n').value || 1)
        close()
        act(() => log(`${G.vs ? pname(pl) + ' looked' : 'Looked'} at the top ${n}.`))
        const top = P(pl).z.deck.slice(0, n)
        openViewer(`Top ${n} of ${whose(pl)}main deck`, () => top.filter((i) => P(pl).z.deck.includes(i)), [
          { label: 'Hand', fn: (i) => move(i, pl, 'hand') },
          { label: 'Bottom', fn: (i) => move(i, pl, 'deck', 'bottom') },
          { label: 'Trash', fn: (i) => move(i, pl, 'trash') },
          { label: 'Base', fn: (i) => move(i, pl, 'base') },
        ], 'Shown in order, top card first. Cards you leave stay on top in this order.')
      }
      m.querySelector('#go').onclick = go
      m.querySelector('#n').onkeydown = (e) => { if (e.key === 'Enter') go() }
      m.querySelector('#n').select()
    })
  }
  function createToken(pl) {
    if (!G) return
    const seen = new Set()
    const toks = RB.tokens.map((t) => ({ t, name: t.name.split(' // ')[0] })).filter(({ name }) => !seen.has(name) && seen.add(name))
    RB.modal(`<h2>Create a token${G.vs ? ' for ' + esc(pname(pl)) : ''}</h2><div class="row" style="margin-bottom:10px"><label>Where <select class="ctl" id="where"><option value="base">Base</option><option value="bfA">${esc(bfName('A'))}</option><option value="bfB">${esc(bfName('B'))}</option></select></label>
      <label>How many <input class="ctl num" type="number" id="n" value="1" min="1" max="10" style="width:64px"></label></div>
      <div class="viewer">${toks.map(({ t, name }) => `<div class="item">${RB.cardHtml(t, { attrs: `data-tok="${t.id}"` })}<div class="small">${esc(name)}${t.might != null ? ' · ' + t.might + '⚔' : ''}</div></div>`).join('')}</div>`, (m, close) => {
      m.addEventListener('click', (e) => {
        const el = e.target.closest('[data-tok]')
        if (!el) return
        const where = m.querySelector('#where').value
        const n = Math.max(1, Math.min(10, +m.querySelector('#n').value || 1))
        close()
        act(() => {
          for (let i = 0; i < n; i++) P(pl).z[where].push(newCard(el.dataset.tok, pl, { token: true }))
          log(`${G.vs ? pname(pl) + ' created' : 'Created'} ${n} ${byId[el.dataset.tok].name.split(' // ')[0]} token${n > 1 ? 's' : ''} in ${zoneLabel(pl, where)}`)
        })
      })
    })
  }

  // ------------------------------------------------------------ events
  const table = $('#table')
  let menuTimer = null
  const parseZone = (s) => { const [pl, z] = s.split(':'); return { pl: +pl, z } }
  const setActing = (pl) => { G.acting = pl; save(); render() }
  table.addEventListener('click', (e) => {
    if (!G) return
    const ac = e.target.closest('[data-acting]')
    if (ac) return setActing(+ac.dataset.acting)
    const mb = e.target.closest('[data-mull]')
    if (mb) return confirmMulligan(+mb.dataset.mull)
    const rr = e.target.closest('[data-ready-runes]')
    if (rr) { const pl = +rr.dataset.readyRunes; return act(() => { for (const i of P(pl).z.runes) card(i).ex = false; log(`${G.vs ? pname(pl) + ' readied' : 'Readied'} all runes.`) }) }
    const pile = e.target.closest('[data-pile]')
    if (pile) {
      const { pl, z } = parseZone(pile.dataset.pile)
      if (z === 'deck' && !e.shiftKey) return act(() => draw(pl, 1))
      return viewPile(pl, z)
    }
    const el = e.target.closest('[data-iid]')
    if (el) {
      const iid = el.dataset.iid
      const loc = locate(iid)
      if (!loc) return
      if (G.phase === 'mulligan' && loc.z === 'hand' && !G.mulled[loc.pl]) {
        const s = mullSel[loc.pl]
        if (s.has(iid)) s.delete(iid)
        else if (s.size < 2) s.add(iid)
        render()
        return
      }
      if (loc.z === 'runes' && !e.altKey) return act(() => { const c = card(iid); c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${def(iid).name}`) })
      // Wait briefly so a double-click (exhaust / play) doesn't also open the menu.
      clearTimeout(menuTimer)
      const x = e.clientX
      const y = e.clientY
      menuTimer = setTimeout(() => openMenu(iid, x, y), e.detail > 1 ? 1e9 : 230)
      return
    }
    const ctrl = e.target.closest('[data-ctrl]')
    if (ctrl) {
      const [k, v] = ctrl.dataset.ctrl.split(':')
      const val = v === 'null' ? null : +v
      return act(() => { G.bf[k].ctrl = val; log(`${bfName(k)} is now ${val === null ? 'uncontrolled' : 'controlled by ' + (G.vs ? pname(val) : val === 0 ? 'you' : 'the opponent')}.`) })
    }
    const sc = e.target.closest('[data-score]')
    if (sc) { const k = sc.dataset.score; const pl = G.vs ? G.acting : 0; return act(() => { G.bf[k].ctrl = pl; P(pl).pts++; log(`${pname(pl)} conquered ${bfName(k)}: +1 point.`) }) }
  })
  table.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('[data-iid]')
    if (!el || !G) return
    e.preventDefault()
    openMenu(el.dataset.iid, e.clientX, e.clientY)
  })
  table.addEventListener('dblclick', (e) => {
    clearTimeout(menuTimer)
    const el = e.target.closest('[data-iid]')
    if (!el || !G || G.phase === 'mulligan') return
    closeMenu()
    const iid = el.dataset.iid
    const loc = locate(iid)
    if (!loc) return
    const { pl, z } = loc
    if (z === 'hand') act(() => { const t = def(iid).type; if (t === 'Spell') { move(iid, pl, 'trash', 'end', true); log(`${G.vs ? pname(pl) + ' cast' : 'Cast'} ${def(iid).name}`) } else move(iid, pl, t === 'Rune' ? 'runes' : 'base') })
    else if (['base', 'bfA', 'bfB', 'legend'].includes(z)) act(() => { const c = card(iid); c.ex = !c.ex; log(`${c.ex ? 'Exhausted' : 'Readied'} ${nm(iid)}`) })
  })
  table.addEventListener('change', (e) => {
    const k = e.target.dataset.enemy
    if (k) act(() => { G.bf[k].enemy = Math.max(0, +e.target.value || 0) })
  })

  // Drag and drop between zones. Dropping on a main deck pile puts the card on top.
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
    const zEl = e.target.closest('[data-zone]')
    document.querySelectorAll('.zone.drop').forEach((x) => x.classList.remove('drop'))
    if (!zEl || !dragIid || !G) return
    e.preventDefault()
    const { pl, z } = parseZone(zEl.dataset.zone)
    const iid = dragIid
    dragIid = null
    const from = locate(iid)
    if (!from || (from.pl === pl && from.z === z)) return
    act(() => move(iid, pl, z, z === 'deck' ? 'top' : z === 'runeDeck' ? 'bottom' : 'end'))
  })
  table.addEventListener('dragend', () => { dragIid = null; document.querySelectorAll('.zone.drop').forEach((x) => x.classList.remove('drop')) })

  const actor = () => (G && G.vs ? G.acting : 0)
  $('.sidebar').addEventListener('click', (e) => {
    if (!G) return
    const ac = e.target.closest('[data-acting]')
    if (ac) return setActing(+ac.dataset.acting)
    const p = e.target.closest('[data-pts]')
    if (!p) return
    const [pl, d] = p.dataset.pts.split(':').map(Number)
    act(() => { P(pl).pts = Math.max(0, P(pl).pts + d); log(`${pname(pl)}’s points: ${P(pl).pts}`) })
  })
  $('#btn-newgame').onclick = () => openSetup(location.hash.slice(1) || (G && P(0).deckId))
  $('#btn-next').onclick = () => G && nextTurn()
  $('#btn-draw').onclick = () => act(() => draw(actor(), 1))
  $('#btn-channel').onclick = () => act(() => channel(actor(), 1))
  $('#btn-shuffle').onclick = () => act(() => { RB.shuffle(P(actor()).z.deck); log(`Shuffled ${G.vs ? pname(actor()) + '’s' : 'the'} main deck.`) })
  $('#btn-peek').onclick = () => G && peekTop(actor())
  $('#btn-search').onclick = () => G && searchDeck(actor())
  $('#btn-token').onclick = () => G && createToken(actor())
  $('#btn-endturn').onclick = () => act(() => { clearEndOfTurn(); log('End of turn: cleared damage and this-turn might changes.') })
  $('#btn-undo').onclick = doUndo
  $('#images').onchange = (e) => { RB.setImages(e.target.checked); e.target.blur(); render() }
  $('#auto-hold').onchange = (e) => e.target.blur()
  $('#hide-opp').checked = !!localStorage.getItem('riftbound.sandbox.hideOpp')
  $('#hide-opp').onchange = () => { $('#hide-opp').blur(); localStorage.setItem('riftbound.sandbox.hideOpp', $('#hide-opp').checked ? '1' : ''); render() }
  function doUndo() { if (!undo.length) return; G = JSON.parse(undo.pop()); mullSel[0].clear(); mullSel[1].clear(); save(); render() }

  document.addEventListener('keydown', (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.querySelector('.modal-bg')) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return doUndo() }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const k = e.key.toLowerCase()
    if (k === 'd') act(() => draw(actor(), 1))
    else if (k === 'c') act(() => channel(actor(), 1))
    else if (k === 'n' && G) nextTurn()
    else if (k === 'z') doUndo()
    else if (k === 'tab' && G && G.vs) { e.preventDefault(); setActing(other(G.acting)) }
    else if (k === 'escape') closeMenu()
  })

  // ------------------------------------------------------------ boot
  RB.installPreview(document.body)
  try { G = JSON.parse(localStorage.getItem(GAME_KEY) || 'null') } catch (e) { G = null }
  if (G && (G.v !== 2 || !G.p || Object.values(G.cards).some((c) => !byId[c.id]))) G = null
  const want = location.hash.slice(1)
  render()
  if (want && (!G || P(0).deckId !== want)) {
    if (RB.Store.get(want)) openSetup(want)
  } else if (!G) openSetup()
})()
