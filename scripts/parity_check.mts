// Parity check: TypeScript engine (static site) vs Python API on the same data.
// Start the API first, then from the repo root: npx tsx scripts/parity_check.mts
import { readFileSync } from 'node:fs'
import { Engine } from '../frontend/src/engine/analytics.ts'
const snap = JSON.parse(readFileSync(new URL('../frontend/public/data/snapshot.json', import.meta.url), 'utf8'))
const e = new Engine(snap)
const API = (process.env.API_URL ?? 'http://127.0.0.1:8000') + '/api/'
const qs = (p: Record<string, any>) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(p)) (Array.isArray(v) ? v : [v]).forEach((x) => u.append(k, String(x))); return u.toString() }
let fails = 0, checks = 0
function cmp(a: any, b: any, path: string, ignore: Set<string>, unordered: boolean): void {
  checks++
  if (typeof a === 'number' && typeof b === 'number') { if (Math.abs(a - b) > 1e-4 * Math.max(1, Math.abs(b))) { fail(path, a, b) } return }
  if (a === null || b === null || typeof a !== 'object') { if (a !== b && !(a == null && b == null)) fail(path, a, b); return }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return fail(path + '.length', a?.length, b?.length)
    if (unordered && a.length && typeof a[0] === 'object' && a[0] !== null) {
      const key = (x: any) => JSON.stringify([x.legend ?? x.card ?? x.a, x.zone ?? x.b ?? x.bucket ?? x.domain_label, x.legend !== undefined ? x.card ?? x.opponent : undefined])
      const bm = new Map(b.map((x: any) => [key(x), x]))
      a.forEach((x: any) => { const y = bm.get(key(x)); if (!y) fail(path + key(x), 'present', 'missing'); else cmp(x, y, path + key(x), ignore, unordered) })
    } else a.forEach((x, i) => cmp(x, b[i], `${path}[${i}]`, ignore, unordered))
    return
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { if (ignore.has(k)) continue; cmp(a[k], b[k], `${path}.${k}`, ignore, unordered) }
}
function fail(path: string, a: any, b: any) { if (fails++ < 25) console.log('DIFF', path, 'ts=', JSON.stringify(a)?.slice(0, 120), 'py=', JSON.stringify(b)?.slice(0, 120)) }
const filterSets = [
  { era: 'post' }, { era: 'pre' }, { era: 'all_set5', top8: 'cut_or_rank', min_decks: 2 },
  { era: 'post', normalize: false, banned: 'exclude', min_decks: 20, min_games: 25 },
  { era: 'custom', date_from: '2026-11-01', date_to: '2026-11-29', formats: ['Set 5 Post-Ban', 'Set 5 Pre-Ban'] },
]
const endpoints: [string, Record<string, any>, string[]?][] = [
  ['legends', {}], ['matchups', { top_n: 18, min_legend_games: 20 }], ['shift', {}],
  ['explorer', {}], ['explorer', { legend: 'Vex, Gloomist' }], ['explorer', { domain: 'Calm', curve_zones: ['main', 'sideboard'] }],
  ['explorer', { legend: 'Lillia, Bashful Bloom', domain: 'Colorless' }],
  ['domain-leaders', { per_domain: 5 }], ['sideboard', {}, ['top_legends']], ['staples', { min_legends: 3 }, ['top_legends']],
  ['decks', { legend: 'Vex, Gloomist', sort: 'rank' }], ['decks', { card: 'Yi, Honed' }], ['decks', { card: 'Defy', top8_only: true, sort: 'wins' }],
  ['decks/2735', {}], ['matchup-guide', {}], ['matchup-guide', { legend: 'Diana, Scorn of the Moon', opponent: 'Rengar, Pridestalker' }],
  ['matchup-guide', { legend: 'Nasus, Curator of the Sands', opponent: 'Vex, Gloomist' }], ['matchup-guide', { legend: 'Kennen, Heart of the Tempest' }], ['legend-snapshot', {}], ['nash', { iterations: 0, thin_cells: 'coin' }, ['nash_share', 'boot_mean', 'boot_std', 'p5', 'p95', 'inclusion', 'delta_vs_meta', 'status', 'value']], ['nash', { iterations: 0 }, ['nash_share', 'boot_mean', 'boot_std', 'p5', 'p95', 'inclusion', 'delta_vs_meta', 'status', 'value']],
]
for (const fs of filterSets) for (const [ep, extra, ign] of endpoints) {
  const params = { ...fs, ...extra }
  const py = await (await fetch(API + ep + '?' + qs(params))).json()
  const ts = JSON.parse(JSON.stringify(e.handle(ep, params)))
  const before = fails
  cmp(ts, py, `${ep}?${qs(params)}`, new Set(ign ?? []), !ep.startsWith('decks'))
  if (fails > before) console.log('  ^ in', ep, JSON.stringify(params))
}
console.log(`${checks} comparisons, ${fails} differences`)
process.exitCode = fails > 5 ? 1 : 0
