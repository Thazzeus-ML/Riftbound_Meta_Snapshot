// Deck-rule checks for the local deckbuilder. Run: node --test sandbox/tests/rules.test.js
const test = require('node:test')
const assert = require('node:assert')
const path = require('node:path')

global.window = {}
global.localStorage = { getItem: () => null, setItem() {} }
require(path.join(__dirname, '../data/rb-data.js'))
require(path.join(__dirname, '../assets/common.js'))
const RB = window.RB

const errors = (d) => RB.validate(d).filter((i) => i.level === 'error').map((i) => i.msg)
const legalDeck = () => {
  const m = RB.DATA.metaDecks.find((x) => !errors(RB.metaToDeck(x)).length)
  return RB.metaToDeck(m)
}

test('real tournament top-8 lists pass the rules check', () => {
  const decks = RB.DATA.metaDecks
  const legal = decks.filter((m) => !errors(RB.metaToDeck(m)).length)
  assert.ok(decks.length > 20)
  assert.ok(legal.length / decks.length > 0.95, `${legal.length}/${decks.length} legal`)
})

test('text export round-trips', () => {
  const d = legalDeck()
  const { deck, unknown } = RB.textToDeck(RB.deckToText(d))
  assert.deepStrictEqual(unknown, [])
  for (const k of ['legend', 'champion']) assert.strictEqual(deck[k], d[k])
  for (const k of ['main', 'side', 'runes']) assert.deepStrictEqual(deck[k], d[k])
  assert.deepStrictEqual(deck.bf.slice().sort(), d.bf.slice().sort())
})

test('flags each broken rule', () => {
  const has = (d, re) => assert.ok(errors(d).some((m) => re.test(m)), `expected ${re} in ${JSON.stringify(errors(d))}`)
  const legend = RB.byId[legalDeck().legend]

  let d = legalDeck(); const id = Object.keys(d.main)[0]; d.main[id] = 4; has(d, /More than 3 copies/)
  d = legalDeck(); const off = RB.playable.find((c) => c.type === 'Unit' && c.dom.length && !c.dom.some((x) => legend.dom.includes(x)))
  d.main[off.id] = 1; has(d, /Outside/)
  d = legalDeck(); const r = Object.keys(d.runes)[0]; d.runes[r]--; has(d, /Rune deck has 11\/12/)
  d = legalDeck(); d.bf = [d.bf[0], d.bf[0], d.bf[1]]; has(d, /must all be different/)
  d = legalDeck(); d.bf.pop(); has(d, /Pick 3 battlefields/)
  d = legalDeck(); const ban = RB.playable.find((c) => c.banned && c.type === 'Battlefield'); d.bf[0] = ban.id; has(d, /Banned/)
  d = legalDeck(); d.champion = null; has(d, /chosen champion/)
  d = legalDeck(); const notChamp = RB.playable.find((c) => /Champion/.test(c.super) && c.type === 'Unit' && !c.tags.includes(RB.champTag(legend))); d.champion = notChamp.id; has(d, /can’t be the chosen champion/)
  d = legalDeck(); d.side = {}; for (const c of RB.playable.filter((x) => x.type === 'Spell' && RB.inIdentity(x, legend) && !/Signature/.test(x.super)).slice(0, 11)) d.side[c.id] = 1; has(d, /Sideboard has 1[1-9]/)
  d = legalDeck(); const wrongSig = RB.playable.find((c) => /Signature/.test(c.super) && !c.tags.includes(RB.champTag(legend))); d.main[wrongSig.id] = 1; has(d, /Signature cards must belong/)
  d = legalDeck(); d.main[RB.legends[0].id] = 1; has(d, /Not allowed in the main deck/)
})
