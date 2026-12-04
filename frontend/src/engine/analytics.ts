// In-browser port of backend/app/analytics.py. Every function returns the same JSON
// shape as the matching FastAPI route, so the UI code is identical in both modes.
// scripts/parity_check.mjs compares the two on real data.
import type { Snapshot } from './snapshot'
import { bootstrap, buildMatrix, solveNash, type Cells } from './nash'
import { clean, mean, normKey, percentile, std, tier, wilson } from './stats'

type Primitive = string | number | boolean | undefined | null
export type Params = Record<string, Primitive | Primitive[]>

export interface F {
  era: 'post' | 'pre' | 'all_set5' | 'custom'
  date_from?: string; date_to?: string; formats: string[]
  min_decks: number; min_games: number; normalize: boolean
  banned: 'include' | 'flag' | 'exclude'; top8: 'cut' | 'cut_or_rank'
}

interface Deck {
  row: number; deck_id: number; legend: string; player: string | null; final_rank: number | null
  wins: number; losses: number; draws: number; made_top_cut: number; top8_cut: boolean; top8_rank: boolean
  date: string | null; era: string; format_tag: string | null; has_list: boolean; legality: 'legal' | 'banned' | 'unknown'
  banned_cards: string[]; public_path: string | null; event_name: string | null; region: string | null; player_count: number | null
  tournament_id: number; legend_domains: string[]
}
interface DC { deck: Deck; name: number; zone: string; qty: number }
interface CardMeta { card_type: string | null; domain_label: string | null; domains: string[] | null; energy_cost: number | null }

const bool = (v: Primitive | Primitive[], d: boolean) => (v === undefined || v === null ? d : v === true || v === 'true' || v === '1' || v === 1)
const int = (v: Primitive | Primitive[], d: number) => (v === undefined || v === null || v === '' ? d : Number(v))
const arr = (v: Primitive | Primitive[]) => (v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]).filter((x) => x !== '' && x !== null && x !== undefined).map(String))
const str = (v: Primitive | Primitive[]) => (v === undefined || v === null || v === '' ? undefined : String(v))

export function parseFilters(p: Params): F {
  return {
    era: (str(p.era) as F['era']) ?? 'post', date_from: str(p.date_from), date_to: str(p.date_to), formats: arr(p.formats),
    min_decks: int(p.min_decks, 5), min_games: int(p.min_games, 10), normalize: bool(p.normalize, true),
    banned: (str(p.banned) as F['banned']) ?? 'flag', top8: (str(p.top8) as F['top8']) ?? 'cut',
  }
}

const groupBy = <T, K>(xs: T[], key: (x: T) => K) => {
  const m = new Map<K, T[]>()
  for (const x of xs) { const k = key(x); const a = m.get(k); if (a) a.push(x); else m.set(k, [x]) }
  return m
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

export class Engine {
  readonly s: Snapshot
  readonly decks: Deck[]
  readonly byId = new Map<number, Deck>()
  readonly cardsOf: DC[][]
  readonly allDC: DC[]
  readonly nameBanned: boolean[]
  readonly legendDomains = new Map<string, string[]>()
  private readonly PRE: string
  private readonly POST: string

  constructor(s: Snapshot) {
    this.s = s
    this.PRE = s.config.era_pre; this.POST = s.config.era_post
    s.legends.forEach((l, i) => this.legendDomains.set(l, s.legend_domains[i]))
    const D = s.decks, T = s.tournaments
    this.decks = D.deck_id.map((id, i) => ({
      row: i, deck_id: id, legend: s.legends[D.legend[i]], player: D.player[i], final_rank: D.final_rank[i],
      wins: D.wins[i], losses: D.losses[i], draws: D.draws[i], made_top_cut: D.made_top_cut[i],
      top8_cut: D.made_top_cut[i] === 1, top8_rank: D.top8_rank[i] === 1, date: D.date[i],
      era: D.era[i] >= 0 ? s.eras[D.era[i]] : 'Unknown', format_tag: D.format_tag[i] >= 0 ? s.formats[D.format_tag[i]] : null,
      has_list: D.has_list[i] === 1, legality: s.legality[D.legality[i]], banned_cards: s.banned_cards[String(id)] ?? [],
      public_path: D.public_path[i], event_name: T.event_name[D.t[i]], region: T.region[D.t[i]], player_count: T.player_count[D.t[i]],
      tournament_id: T.tournament_id[D.t[i]], legend_domains: s.legend_domains[D.legend[i]],
    }))
    this.decks.forEach((d) => this.byId.set(d.deck_id, d))
    this.cardsOf = this.decks.map(() => [])
    const C = s.deck_cards
    this.allDC = C.deck.map((r, i) => {
      const row: DC = { deck: this.decks[r], name: C.name[i], zone: s.zones[C.zone[i]], qty: C.qty[i] }
      this.cardsOf[r].push(row)
      return row
    })
    const bk = new Set(s.banned_keys)
    this.nameBanned = s.names.key.map((k) => bk.has(k))
  }

  // ------------------------------------------------------------------ helpers
  private top8(d: Deck, f: F) { return f.top8 === 'cut' ? d.top8_cut : d.top8_rank }
  private cardName(n: number, f: F) { return f.normalize ? this.s.names.canonical[n] : this.s.names.raw[n] }
  private meta(n: number): CardMeta {
    const c = this.s.names.card[n]
    if (c < 0) return { card_type: null, domain_label: null, domains: null, energy_cost: null }
    const K = this.s.catalog
    return { card_type: K.card_type[c], domain_label: K.domain_label[c], domains: K.domains[c], energy_cost: K.energy_cost[c] }
  }
  private eras(f: F): string[] | null {
    return f.era === 'post' ? [this.POST] : f.era === 'pre' ? [this.PRE] : f.era === 'all_set5' ? [this.PRE, this.POST] : null
  }
  legendDom(l: string) { return this.legendDomains.get(l) ?? [] }

  filterDecks(f: F): Deck[] {
    const eras = this.eras(f)
    return this.decks.filter((d) => {
      if (eras) { if (!eras.includes(d.era)) return false }
      else if (f.formats.length && !(f.formats.includes(d.era) || (d.format_tag !== null && f.formats.includes(d.format_tag)))) return false
      if (f.date_from && !(d.date && d.date >= f.date_from)) return false
      if (f.date_to && !(d.date && d.date <= f.date_to)) return false
      if (f.banned === 'exclude' && d.legality === 'banned') return false
      return true
    })
  }
  private dcOf(decks: Deck[]): DC[] { return decks.flatMap((d) => this.cardsOf[d.row]) }
  private domainOk(m: CardMeta, domain?: string) {
    if (!domain) return true
    if (domain === 'Colorless') return !m.domains || m.domains.length === 0 || (m.domains.length === 1 && m.domains[0] === 'Colorless')
    return !!m.domains && m.domains.includes(domain)
  }

  // ------------------------------------------------------------------ legends
  legendStats(decks: Deck[], f: F) {
    if (!decks.length) return []
    const field = mean(decks.map((d) => (this.top8(d, f) ? 1 : 0)))
    const rows = [...groupBy(decks, (d) => d.legend)].map(([legend, ds]) => {
      const n = ds.length, top8 = ds.filter((d) => this.top8(d, f)).length
      const wins = sum(ds.map((d) => d.wins)), losses = sum(ds.map((d) => d.losses)), draws = sum(ds.map((d) => d.draws))
      const [p, lo, hi] = wilson(wins + 0.5 * draws, wins + losses + draws)
      const rate = top8 / n, conv = field ? rate / field : NaN
      return { legend, decks: n, top8, wins, losses, draws, with_list: ds.filter((d) => d.has_list).length, share: n / decks.length,
        top8_rate: rate, conv_x: conv, match_wr: p, wr_lo: lo, wr_hi: hi, tier: tier(conv) }
    })
    return rows.sort((a, b) => b.decks - a.decks || a.legend.localeCompare(b.legend))
  }

  legends(f: F) {
    const d = this.filterDecks(f)
    const g = this.legendStats(d, f).map((r) => ({ ...r, share: clean(r.share), top8_rate: clean(r.top8_rate), conv_x: clean(r.conv_x),
      match_wr: clean(r.match_wr), wr_lo: clean(r.wr_lo), wr_hi: clean(r.wr_hi), domains: this.legendDom(r.legend), below_min: r.decks < f.min_decks }))
    return { total_decks: d.length, decks_with_lists: d.filter((x) => x.has_list).length, tournaments: new Set(d.map((x) => x.tournament_id)).size,
      field_top8_rate: d.length ? clean(mean(d.map((x) => (this.top8(x, f) ? 1 : 0)))) : null, legends: g }
  }

  // ------------------------------------------------------------------ matchups
  private matchupCells(f: F): { cells: Map<string, [number, number, number]>; sources: string[] } {
    const eras = this.eras(f) ?? (f.formats.length ? f.formats : [this.PRE, this.POST])
    const cells = new Map<string, [number, number, number]>()
    const sources: string[] = []
    const ma = this.s.matchups.filter((r) => eras.includes(r.format_tag))
    if (ma.length) {
      const fmts = [...new Set(ma.map((r) => r.format_tag))].sort().join(', ')
      const dates = [...new Set(ma.map((r) => r.scraped_date))].sort().join(', ')
      sources.push(`matchup_aggregates (${fmts}, scraped ${dates})`)
    }
    for (const r of ma) {
      if (r.a === r.b) continue
      const k = `${r.a}||${r.b}`
      if (cells.has(k)) continue
      cells.set(k, [r.wins, r.losses, r.draws || 0])
      const rk = `${r.b}||${r.a}`
      if (!cells.has(rk)) cells.set(rk, [r.losses, r.wins, r.draws || 0])
    }
    if (this.s.matches.length) {
      const ok = new Map(this.filterDecks(f).map((d) => [d.deck_id, d.legend]))
      const ms = this.s.matches.filter((m) => ok.has(m.p1) && ok.has(m.p2))
      if (ms.length) sources.push(`matches (${ms.length} rows)`)
      for (const m of ms) {
        const a = ok.get(m.p1)!, b = ok.get(m.p2)!
        if (a === b) continue
        const res: [number, number, number] = m.is_draw ? [0, 0, 1] : m.winner === m.p1 ? [1, 0, 0] : [0, 1, 0]
        for (const [k, v] of [[`${a}||${b}`, res], [`${b}||${a}`, [res[1], res[0], res[2]]]] as [string, number[]][]) {
          const c = cells.get(k) ?? [0, 0, 0]
          cells.set(k, [c[0] + v[0], c[1] + v[1], c[2] + v[2]])
        }
      }
    }
    return { cells, sources }
  }

  matchups(f: F, topN = 20, minLegendGames = 30) {
    const { cells, sources } = this.matchupCells(f)
    const totals = new Map<string, number>()
    for (const [k, [w, l, d]] of cells) { const a = k.split('||')[0]; totals.set(a, (totals.get(a) ?? 0) + w + l + d) }
    const ordered = [...totals].sort((x, y) => y[1] - x[1])
    const legends = ordered.filter(([, n]) => n >= minLegendGames).slice(0, topN).map(([a]) => a)
    const rows = []
    for (const a of legends) for (const b of legends) {
      if (a === b) continue
      const [w, l, d] = cells.get(`${a}||${b}`) ?? [0, 0, 0]
      const n = w + l + d
      const [p, lo, hi] = wilson(w + 0.5 * d, n)
      rows.push({ a, b, wins: w, losses: l, draws: d, n, wr: clean(p), lo: clean(lo), hi: clean(hi), low_sample: n < f.min_games })
    }
    const summary = legends.map((a) => {
      let w = 0, l = 0, d = 0
      for (const b of totals.keys()) { if (b === a) continue; const c = cells.get(`${a}||${b}`); if (c) { w += c[0]; l += c[1]; d += c[2] } }
      const [p, lo, hi] = wilson(w + 0.5 * d, w + l + d)
      return { legend: a, games: w + l + d, wr: clean(p), lo: clean(lo), hi: clean(hi) }
    })
    return { legends, cells: rows, summary, sources, available_legends: ordered.map(([legend, games]) => ({ legend, games })) }
  }

  nash(f: F, legendsIn: string[], minLegendGames: number, topN: number, iterations: number, seed: number) {
    const { cells, sources } = this.matchupCells(f)
    const mt = this.matchups(f, topN, minLegendGames)
    const haveA = new Set([...cells.keys()].map((k) => k.split('||')[0]))
    const chosen = (legendsIn.length ? legendsIn : mt.legends).filter((l) => haveA.has(l))
    if (chosen.length < 2) return { legends: [], value: null, sources, error: 'Need at least two legends with matchup data.' }
    const score: Cells = new Map([...cells].map(([k, v]) => [k, [v[0] + 0.5 * v[2], v[0] + v[1] + v[2]]]))
    const P = buildMatrix(chosen, score, f.min_games)
    const { x, value } = solveNash(P)
    const boots = iterations > 0 ? bootstrap(chosen, score, f.min_games, iterations, seed) : []
    const d = this.filterDecks(f).filter((r) => chosen.includes(r.legend))
    const counts = new Map<string, number>()
    d.forEach((r) => counts.set(r.legend, (counts.get(r.legend) ?? 0) + 1))
    const out = chosen.map((leg, i) => {
      const b = boots.length ? boots.map((r) => r[i]) : [x[i]]
      const ms = d.length ? (counts.get(leg) ?? 0) / d.length : 0
      const m = mean(b), p5 = percentile(b, 5), p95 = percentile(b, 95), incl = mean(b.map((v) => (v > 0 ? 1 : 0))), sd = std(b)
      const status = ms > p95 && ms - m > 0.02 ? 'Overplayed' : ms < p5 && m - ms > 0.02 ? 'Underplayed'
        : incl >= 0.8 && m > 0 && sd / m <= 0.6 ? 'High stability' : incl < 0.2 ? 'Rarely in equilibrium' : 'Unstable'
      return { legend: leg, nash_share: clean(x[i]), boot_mean: clean(m), boot_std: clean(sd), p5: clean(p5), p95: clean(p95),
        inclusion: clean(incl), meta_share: clean(ms), delta_vs_meta: clean(ms - m), status }
    }).sort((a, b) => (b.boot_mean ?? 0) - (a.boot_mean ?? 0))
    let low = 0
    chosen.forEach((a, i) => chosen.forEach((b, j) => { if (i !== j && (score.get(`${a}||${b}`)?.[1] ?? 0) < Math.max(f.min_games, 1)) low++ }))
    return { legends: out, value: clean(value), iterations, sources, candidates: mt.available_legends, matrix_legends: chosen, low_sample_cells: low }
  }

  // ------------------------------------------------------------------ shift
  shift(f: F) {
    const side = (era: 'pre' | 'post') => {
      const d = this.filterDecks({ ...f, era })
      return { rows: new Map(this.legendStats(d, f).map((r) => [r.legend, r])), n: d.length, field: d.length ? mean(d.map((x) => (this.top8(x, f) ? 1 : 0))) : NaN }
    }
    const pre = side('pre'), post = side('post')
    const legends = [...new Set([...pre.rows.keys(), ...post.rows.keys()])].sort()
    const rows = []
    for (const leg of legends) {
      const a = pre.rows.get(leg), b = post.rows.get(leg)
      const pn = a?.decks ?? 0, qn = b?.decks ?? 0
      if (Math.max(pn, qn) < f.min_decks) continue
      const reliable = pn >= f.min_decks && qn >= f.min_decks
      const aConv = a ? a.conv_x : NaN, bConv = b ? b.conv_x : NaN
      rows.push({ legend: leg, domains: this.legendDom(leg), pre_decks: pn, post_decks: qn,
        pre_share: clean(a?.share ?? 0), post_share: clean(b?.share ?? 0), share_delta_pp: clean(((b?.share ?? 0) - (a?.share ?? 0)) * 100),
        pre_conv_x: clean(aConv), post_conv_x: clean(bConv), conv_x_delta: reliable ? clean(bConv - aConv) : null,
        pre_top8: a?.top8 ?? 0, post_top8: b?.top8 ?? 0, pre_wr: clean(a?.match_wr), post_wr: clean(b?.match_wr), reliable })
    }
    rows.sort((x, y) => (y.share_delta_pp ?? 0) - (x.share_delta_pp ?? 0))
    return { pre: { decks: pre.n, field_top8_rate: clean(pre.field) }, post: { decks: post.n, field_top8_rate: clean(post.field) }, legends: rows }
  }

  // ------------------------------------------------------------------ cards
  /** Port of card_conversion: rows grouped by (card[, zone]) over per-deck totals. */
  private conversion(f: F, decks: Deck[], dc: DC[], baseline: number, groupZone = true) {
    const per = new Map<string, { card: string; zone: string; deck: Deck; qty: number; name: number; banned: boolean }>()
    for (const r of dc) {
      const card = this.cardName(r.name, f)
      const k = `${card}\u0000${groupZone ? r.zone : ''}\u0000${r.deck.deck_id}`
      const e = per.get(k)
      if (e) { e.qty += r.qty; e.banned ||= this.nameBanned[r.name] }
      else per.set(k, { card, zone: r.zone, deck: r.deck, qty: r.qty, name: r.name, banned: this.nameBanned[r.name] })
    }
    const groups = groupBy([...per.values()], (e) => `${e.card}\u0000${groupZone ? e.zone : ''}`)
    const n = decks.length
    return [...groups.values()].map((es) => {
      const nd = new Set(es.map((e) => e.deck.deck_id)).size
      const t8 = es.filter((e) => this.top8(e.deck, f)).length
      const wins = sum(es.map((e) => e.deck.wins)), losses = sum(es.map((e) => e.deck.losses)), draws = sum(es.map((e) => e.deck.draws))
      const games = wins + losses + draws
      const rate = t8 / nd, conv = baseline ? rate / baseline : NaN
      const m = this.meta(es[0].name)
      return { card: es[0].card, zone: groupZone ? es[0].zone : undefined, decks_playing: nd, top8_decks: t8, avg_qty: mean(es.map((e) => e.qty)),
        wins, losses, draws, legends: new Set(es.map((e) => e.deck.legend)).size, is_banned: es.some((e) => e.banned),
        inclusion_pct: (nd / n) * 100, top8_rate: rate, conv_x: conv, match_wr_pct: games ? ((wins + 0.5 * draws) / games) * 100 : NaN,
        tier: tier(conv), ...m, _name: es[0].name }
    })
  }
  private cardOut<T extends { [k: string]: unknown }>(r: T, keys: string[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const o: Record<string, any> = {}
    for (const k of keys) { const v = r[k]; o[k] = typeof v === 'number' ? clean(v) : v ?? null }
    return o
  }

  explorer(f: F, legend: string | undefined, domain: string | undefined, curveZones: string[]) {
    const decks = this.filterDecks(f).filter((d) => d.has_list)
    const field = decks.length ? mean(decks.map((d) => (this.top8(d, f) ? 1 : 0))) : NaN
    const scope = legend ? decks.filter((d) => d.legend === legend) : decks
    const base = scope.length ? mean(scope.map((d) => (this.top8(d, f) ? 1 : 0))) : NaN
    let dc = this.dcOf(scope)
    if (f.banned === 'exclude') dc = dc.filter((r) => !this.nameBanned[r.name])
    const nTop = scope.filter((d) => this.top8(d, f)).length, nRest = scope.length - nTop
    const avgBy = (rows: { top: boolean; bucket: string; qty: number }[], order: string[]) => {
      const tot = new Map<string, number>()
      rows.forEach((r) => tot.set(`${r.top}|${r.bucket}`, (tot.get(`${r.top}|${r.bucket}`) ?? 0) + r.qty))
      return order.map((c) => ({ bucket: c, top8: nTop ? clean((tot.get(`true|${c}`) ?? 0) / nTop) : null, non_top8: nRest ? clean((tot.get(`false|${c}`) ?? 0) / nRest) : null }))
    }
    const withMeta = dc.map((r) => ({ r, m: this.meta(r.name), top: this.top8(r.deck, f) }))
    const curve = withMeta.filter(({ r, m }) => curveZones.includes(r.zone) && m.energy_cost !== null && ['Unit', 'Spell', 'Gear'].includes(m.card_type ?? '') && this.domainOk(m, domain))
      .map(({ r, m, top }) => ({ top, qty: r.qty, bucket: (m.energy_cost as number) >= 7 ? '7+' : String(Math.trunc(m.energy_cost as number)) }))
    const zones = avgBy(withMeta.map(({ r, top }) => ({ top, qty: r.qty, bucket: r.zone })), ['main', 'sideboard', 'battlefield', 'rune', 'chosen_champion'])
    const types = avgBy(withMeta.filter(({ r, m }) => curveZones.includes(r.zone) && this.domainOk(m, domain)).map(({ r, m, top }) => ({ top, qty: r.qty, bucket: m.card_type ?? 'Unknown' })),
      ['Unit', 'Spell', 'Gear', 'Battlefield', 'Unknown']).filter((t) => (t.top8 ?? 0) + (t.non_top8 ?? 0) > 0 || ['Unit', 'Spell', 'Gear'].includes(t.bucket))
    const conv = this.conversion(f, scope, dc, base)
      .filter((c) => this.domainOk(c, domain) && c.decks_playing >= f.min_decks && c.zone !== 'rune')
      .sort((a, b) => b.decks_playing - a.decks_playing)
    const cols = ['card', 'zone', 'card_type', 'domain_label', 'energy_cost', 'decks_playing', 'inclusion_pct', 'top8_decks', 'top8_rate', 'conv_x', 'tier', 'match_wr_pct', 'avg_qty', 'legends', 'is_banned']
    return {
      legend: legend ?? null, domain: domain ?? null,
      baseline: { label: legend ? `${legend} Top-8 rate` : 'Field Top-8 rate', decks: scope.length, top8: nTop, rate: clean(base), field_rate: clean(field),
        legend_conv_x: legend && field ? clean(base / field) : null },
      energy_curve: avgBy(curve, ['0', '1', '2', '3', '4', '5', '6', '7+']), zones, types,
      cards: conv.map((c) => this.cardOut(c, cols)),
    }
  }

  domainLeaders(f: F, perDomain: number) {
    const decks = this.filterDecks(f).filter((d) => d.has_list)
    if (!decks.length) return []
    const conv = this.conversion(f, decks, this.dcOf(decks), mean(decks.map((d) => (this.top8(d, f) ? 1 : 0))))
      .filter((c) => c.zone !== 'rune' && c.zone !== 'chosen_champion' && c.decks_playing >= f.min_decks)
      .sort((a, b) => (a.domain_label ?? '').localeCompare(b.domain_label ?? '') || b.inclusion_pct - a.inclusion_pct)
    const rank = new Map<string, number>()
    const cols = ['domain_label', 'rank_in_domain', 'card', 'zone', 'inclusion_pct', 'decks_playing', 'conv_x', 'tier', 'match_wr_pct', 'avg_qty', 'card_type']
    return conv.map((c) => { const r = (rank.get(c.domain_label ?? '') ?? 0) + 1; rank.set(c.domain_label ?? '', r); return { ...c, rank_in_domain: r } })
      .filter((c) => c.rank_in_domain <= perDomain).map((c) => this.cardOut(c, cols))
  }

  sideboard(f: F) {
    const decks = this.filterDecks(f).filter((d) => d.has_list)
    const top = decks.filter((d) => this.top8(d, f))
    const dcAll = this.dcOf(decks)
    const sbAll = dcAll.filter((r) => r.zone === 'sideboard')
    const conv = new Map(this.conversion(f, decks, sbAll, decks.length ? mean(decks.map((d) => (this.top8(d, f) ? 1 : 0))) : NaN).map((c) => [c.card, c]))
    const topIds = new Set(top.map((d) => d.deck_id))
    const sb = sbAll.filter((r) => topIds.has(r.deck.deck_id))
    if (!sb.length || !conv.size) return { top8_decks: top.length, cards: [] }
    const rows = [...groupBy(sb, (r) => this.cardName(r.name, f))].map(([card, rs]) => {
      const c = conv.get(card)!
      const byLeg = [...groupBy(rs, (r) => r.deck.legend)].map(([legend, x]) => ({ legend, decks: new Set(x.map((r) => r.deck.deck_id)).size }))
        .sort((a, b) => b.decks - a.decks)
      const t8 = new Set(rs.map((r) => r.deck.deck_id)).size
      return { card, top8_decks: t8, avg_copies: clean(mean(rs.map((r) => r.qty))), legends: new Set(rs.map((r) => r.deck.legend)).size,
        top8_inclusion_pct: clean((t8 / top.length) * 100), decks_playing: c.decks_playing, inclusion_pct: clean(c.inclusion_pct), conv_x: clean(c.conv_x),
        tier: c.tier, match_wr_pct: clean(c.match_wr_pct), card_type: c.card_type, domain_label: c.domain_label, energy_cost: c.energy_cost,
        is_banned: c.is_banned, top_legends: byLeg.slice(0, 5) }
    }).filter((r) => r.decks_playing >= f.min_decks).sort((a, b) => (b.top8_inclusion_pct ?? 0) - (a.top8_inclusion_pct ?? 0))
    return { top8_decks: top.length, cards: rows }
  }

  staples(f: F, minLegends: number, minConv: number, minIncl: number) {
    const decks = this.filterDecks(f).filter((d) => d.has_list)
    if (!decks.length) return { cards: [] }
    const dc = this.dcOf(decks).filter((r) => r.zone === 'main' || r.zone === 'sideboard')
    const conv = this.conversion(f, decks, dc, mean(decks.map((d) => (this.top8(d, f) ? 1 : 0))), false)
    const perCard = new Map<string, Map<number, Deck>>()
    for (const r of dc) { const c = this.cardName(r.name, f); if (!perCard.has(c)) perCard.set(c, new Map()); perCard.get(c)!.set(r.deck.deck_id, r.deck) }
    const cols = ['card', 'card_type', 'domain_label', 'energy_cost', 'decks_playing', 'inclusion_pct', 'conv_x', 'tier', 'match_wr_pct', 'avg_qty', 'legends', 'legend_domains', 'high_conv', 'high_inclusion', 'is_staple', 'is_banned']
    return {
      cards: conv.filter((c) => c.decks_playing >= f.min_decks && c.legends >= minLegends).map((c) => {
        const ds = [...perCard.get(c.card)!.values()]
        const doms = new Set(ds.flatMap((d) => d.legend_domains))
        const counts = [...groupBy(ds, (d) => d.legend)].map(([legend, x]) => ({ legend, decks: x.length })).sort((a, b) => b.decks - a.decks).slice(0, 6)
        const high_conv = Number.isFinite(c.conv_x) && c.conv_x >= minConv, high_inclusion = c.inclusion_pct >= minIncl
        return Object.assign(this.cardOut({ ...c, legend_domains: doms.size, high_conv, high_inclusion, is_staple: high_conv || high_inclusion }, cols), { top_legends: counts })
      }).sort((a, b) => Number(b.is_staple) - Number(a.is_staple) || (b.legends as number) - (a.legends as number) || (b.inclusion_pct as number) - (a.inclusion_pct as number)),
    }
  }

  // ------------------------------------------------------------------ decks
  deckSearch(f: F, legend?: string, card?: string, top8Only = false, legality?: string, q?: string, sort = 'date', limit = 50, offset = 0) {
    let d = this.filterDecks(f)
    if (legend) d = d.filter((x) => x.legend === legend)
    if (card) {
      const N = this.s.names
      const ids = new Set<number>()
      if (f.normalize) {
        const k = normKey(card)
        const keys = new Set<string>()
        N.raw_key.forEach((rk, i) => { if (rk === k || N.canonical_key[i] === k) keys.add(N.key[i]) })
        if (!keys.size) keys.add(k)
        this.allDC.forEach((r) => { if (keys.has(N.key[r.name])) ids.add(r.deck.deck_id) })
      } else this.allDC.forEach((r) => { if (N.raw[r.name] === card) ids.add(r.deck.deck_id) })
      d = d.filter((x) => ids.has(x.deck_id))
    }
    if (top8Only) d = d.filter((x) => this.top8(x, f))
    if (legality) d = d.filter((x) => x.legality === legality)
    if (q) { const ql = q.toLowerCase(); d = d.filter((x) => (x.player ?? '').toLowerCase().includes(ql) || (x.event_name ?? '').toLowerCase().includes(ql)) }
    const W = sum(d.map((x) => x.wins)), L = sum(d.map((x) => x.losses)), Dr = sum(d.map((x) => x.draws))
    const summary = { decks: d.length, top8: d.filter((x) => this.top8(x, f)).length, wins: W, losses: L, draws: Dr,
      match_wr: W + L + Dr ? clean((W + 0.5 * Dr) / (W + L + Dr)) : null, with_lists: d.filter((x) => x.has_list).length }
    const rank = (x: Deck) => x.final_rank ?? Infinity
    const cmp: Record<string, (a: Deck, b: Deck) => number> = {
      date: (a, b) => (b.date ?? '').localeCompare(a.date ?? '') || rank(a) - rank(b),
      rank: (a, b) => rank(a) - rank(b),
      wins: (a, b) => b.wins - a.wins || rank(a) - rank(b),
      event: (a, b) => (a.event_name ?? '').localeCompare(b.event_name ?? '') || rank(a) - rank(b),
    }
    const page = [...d].sort(cmp[sort] ?? cmp.date).slice(offset, offset + limit)
    return { total: d.length, summary, decks: page.map((x) => ({ deck_id: x.deck_id, event_name: x.event_name, date: x.date, era: x.era, region: x.region,
      player_name: x.player, legend_name: x.legend, final_rank: x.final_rank, wins: x.wins, losses: x.losses, draws: x.draws, made_top_cut: x.made_top_cut,
      is_top8: this.top8(x, f), has_list: x.has_list, legality: x.legality, player_count: x.player_count, public_path: x.public_path, banned_cards: x.banned_cards })) }
  }

  deckDetail(f: F, id: number) {
    const x = this.byId.get(id)
    if (!x) return null
    const rows = this.cardsOf[x.row].map((r) => ({ zone: r.zone, card: this.cardName(r.name, f), card_raw: this.s.names.raw[r.name], quantity: r.qty, ...this.meta(r.name), is_banned: this.nameBanned[r.name] }))
      .sort((a, b) => a.zone.localeCompare(b.zone) || (a.energy_cost ?? Infinity) - (b.energy_cost ?? Infinity) || a.card.localeCompare(b.card))
    const zones: Record<string, unknown[]> = {}
    for (const r of rows) (zones[r.zone] ??= []).push({ card: r.card, card_raw: r.card_raw, quantity: r.quantity, card_type: r.card_type, domain_label: r.domain_label, energy_cost: r.energy_cost, is_banned: r.is_banned })
    return { deck_id: x.deck_id, player_name: x.player, legend_name: x.legend, event_name: x.event_name, date: x.date, final_rank: x.final_rank,
      wins: x.wins, losses: x.losses, draws: x.draws, is_top8: this.top8(x, f), legality: x.legality, banned_cards: x.banned_cards,
      public_path: x.public_path, domains: x.legend_domains, zones }
  }

  // ------------------------------------------------------------------ matchup guide (mirrors analytics.matchup_guide)
  matchupGuide(f: F, legendIn?: string, opponentIn?: string) {
    const K = this.s.catalog, G = this.s.guide
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
    const short = (l: string) => l.split(',')[0].trim()
    const pct = (v: number) => `${Math.floor(v * 100 + 0.5)}%`
    const fmtFeat = (k: string, v: number) => (k === 'avg_cost' ? (Math.floor(v * 10 + 0.5) / 10).toFixed(1) : pct(v))
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    const decks = this.filterDecks(f)
    const lists = decks.filter((d) => d.has_list)
    const cnt = new Map<string, number>()
    for (const d of lists) cnt.set(d.legend, (cnt.get(d.legend) ?? 0) + 1)
    const counts = [...cnt].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))
    const legends = counts.map(([legend, n]) => ({ legend, lists: n }))
    const { cells, sources } = this.matchupCells(f)
    let legend = legendIn && cnt.has(legendIn) ? legendIn : counts.length ? counts[0][0] : null
    if (legend === null) return { legend: null, opponent: null, legends: [], opponents: [], error: 'No decklists match the current filters.' }
    const shareN = new Map<string, number>()
    for (const d of decks) shareN.set(d.legend, (shareN.get(d.legend) ?? 0) + 1)
    const opps = []
    for (const [k, [w, l, dr]] of cells) {
      const [a, b] = k.split('||')
      if (a !== legend) continue
      const n = w + l + dr
      const [p, lo, hi] = wilson(w + 0.5 * dr, n)
      opps.push({ legend: b, wins: w, losses: l, draws: dr, n, wr: clean(p), lo: clean(lo), hi: clean(hi), low_sample: n < f.min_games,
        share: clean(decks.length ? (shareN.get(b) ?? 0) / decks.length : 0), lists: cnt.get(b) ?? 0, domains: this.legendDom(b) })
    }
    opps.sort((x, y) => y.n - x.n || cmp(x.legend, y.legend))
    let opponent: string | null = opponentIn && opponentIn !== legend && cnt.has(opponentIn) ? opponentIn : null
    if (!opponent) {
      const wl = opps.filter((o) => o.lists > 0)
      opponent = wl.length ? wl[0].legend : (counts.find(([l]) => l !== legend)?.[0] ?? null)
    }
    if (opponent === null) return { legend, opponent: null, legends, opponents: opps, error: 'Need a second legend with decklists.' }

    type Row = { deck: Deck; zone: string; qty: number; card: string; c: number; banned: boolean }
    let dc: Row[] = this.dcOf(lists).map((r) => ({ deck: r.deck, zone: r.zone, qty: r.qty, card: this.cardName(r.name, f), c: this.s.names.card[r.name], banned: this.nameBanned[r.name] }))
    if (f.banned === 'exclude') dc = dc.filter((r) => !r.banned)
    const byLegend = groupBy(dc, (r) => r.deck.legend)
    const ctype = (c: number) => (c >= 0 ? K.card_type[c] : null)
    const profile = (rows: Row[]) => {
      let tot = 0, uq = 0, sq = 0, gq = 0, kq = 0, small = 0, mighty = 0, champ = 0, amb = 0, hid = 0, cq = 0, cost = 0
      for (const r of rows) {
        if (r.zone !== 'main' && r.zone !== 'chosen_champion') continue
        const t = ctype(r.c)
        if (t !== 'Unit' && t !== 'Spell' && t !== 'Gear') continue
        const q = r.qty
        tot += q
        if (t === 'Unit') {
          uq += q
          if (K.champion[r.c]) champ += q
          const m = K.might[r.c]
          if (m !== null) { kq += q; if (m <= 2) small += q; if (m >= 5) mighty += q }
        } else if (t === 'Spell') sq += q
        else gq += q
        if (K.flags[r.c].includes('ambush')) amb += q
        if (K.flags[r.c].includes('hidden')) hid += q
        const e = K.energy_cost[r.c]
        if (e !== null) { cq += q; cost += e * q }
      }
      const sh = (a: number, b: number) => (b ? a / b : 0)
      return { unit_share: sh(uq, tot), spell_share: sh(sq, tot), gear_share: sh(gq, tot), permanent_share: sh(tot - sq, tot),
        small_unit_share: sh(small, kq), mighty_share: sh(mighty, kq), champion_share: sh(champ, uq),
        ambush_share: sh(amb, tot), hidden_share: sh(hid, tot), avg_cost: sh(cost, cq) } as Record<string, number>
    }
    const eligible = counts.filter(([, n]) => n >= f.min_decks).map(([l]) => l)
    const profiles = new Map<string, Record<string, number>>()
    for (const l of new Set([...eligible, legend, opponent])) profiles.set(l, profile(byLegend.get(l) ?? []))
    const feats = G.profile_features
    const pool = eligible.length ? [...eligible].sort(cmp).map((l) => profiles.get(l)!) : [profiles.get(legend)!, profiles.get(opponent)!]
    const fmean: Record<string, number> = {}, fsd: Record<string, number> = {}
    for (const k of feats) { const xs = pool.map((p) => p[k]); fmean[k] = mean(xs); fsd[k] = Math.sqrt(mean(xs.map((x) => (x - fmean[k]) ** 2))) }
    const z = (k: string, v: number) => (fsd[k] > 1e-9 ? v / fsd[k] : 0)
    const A = profiles.get(legend)!, B = profiles.get(opponent)!
    const bDoms = this.legendDom(opponent)
    const ob = short(opponent)

    const aLists = lists.filter((d) => d.legend === legend)
    const nA = aLists.length
    const minDk = Math.max(2, Math.ceil(0.05 * nA))
    const aDC = byLegend.get(legend) ?? []
    const recordLift = (withIds: Set<number>): [number | null, number] => {
      let w1 = 0, l1 = 0, d1 = 0, w0 = 0, l0 = 0, d0 = 0
      for (const d of aLists) { if (withIds.has(d.deck_id)) { w1 += d.wins; l1 += d.losses; d1 += d.draws } else { w0 += d.wins; l0 += d.losses; d0 += d.draws } }
      const g1 = w1 + l1 + d1, g0 = w0 + l0 + d0
      if (!g1 || !g0) return [null, 0.5]
      const lift = (w1 + 0.5 * d1) / g1 - (w0 + 0.5 * d0) / g0
      return [lift, 0.5 + clamp((lift * g1) / (g1 + 100) / 0.08, -0.5, 0.5)]
    }
    const cardRows = (zone: string) => {
      const out = []
      for (const [card, rs] of groupBy(aDC.filter((r) => r.zone === zone), (r) => r.card)) {
        const ids = new Set(rs.map((r) => r.deck.deck_id))
        if (ids.size < minDk) continue
        const c = rs[0].c
        const [lift, perf] = recordLift(ids)
        out.push({ card, c, decks: ids.size, avg_qty: mean(rs.map((r) => r.qty)), banned: rs.some((r) => r.banned), lift, perf, usage: ids.size / nA })
      }
      return out.sort((x, y) => cmp(x.card, y.card))
    }
    const roleFit = (r: string): [number, string] => {
      if (r.startsWith('dom:')) {
        const d = r.slice(4)
        return bDoms.includes(d) ? [1, `Only hits ${d} cards, and ${ob} is ${d}`] : [0, `Only hits ${d} cards, and ${ob} has no ${d}`]
      }
      const m = G.role_meta[r], k = m.feature
      if (!k) return [0.5, m.why.replace('{opp}', ob)]
      const fit = clamp(0.5 + 0.2 * z(k, B[k] - fmean[k]), 0.05, 0.95)
      return [fit, m.why.replace('{opp}', ob).replace('{pct}', fmtFeat(k, B[k])).replace('{avg}', fmtFeat(k, fmean[k]))]
    }
    const roleLabel = (r: string) => (r.startsWith('dom:') ? `${r.slice(4)} hate` : G.role_meta[r].label)
    const meta = (c: number) => (c >= 0 ? { card_type: K.card_type[c], domain_label: K.domain_label[c], energy_cost: K.energy_cost[c] } : { card_type: null, domain_label: null, energy_cost: null })

    const sbRows = []
    {
      const g = cardRows('sideboard')
      const top = Math.max(0, ...g.map((r) => r.usage))
      for (const r of g) {
        const rl = r.c >= 0 ? K.roles[r.c] : []
        const dom = rl.filter((x) => x.startsWith('dom:'))
        const scored = (dom.length ? dom : rl).map(roleFit)
        let [fit, why] = [0.5, `No matchup-specific text; ranked on how often ${short(legend)} players run it`]
        if (scored.length) [fit, why] = scored.reduce((best, x) => (x[0] > best[0] ? x : best))
        const score = 0.55 * fit + 0.3 * (r.usage / top) + 0.15 * r.perf
        sbRows.push({ card: r.card, ...meta(r.c), decks: r.decks, usage_pct: clean(r.usage * 100), avg_qty: clean(r.avg_qty),
          lift_pp: r.lift === null ? null : clean(r.lift * 100), fit: clean(fit), score: clean(score), roles: rl.map(roleLabel), why,
          is_banned: r.banned, verdict: fit >= 0.6 ? 'Bring in' : fit <= 0.2 ? 'Leave out' : 'Flex' })
      }
      sbRows.sort((x, y) => (y.score ?? 0) - (x.score ?? 0) || cmp(x.card, y.card))
    }
    const cuts = []
    for (const r of cardRows('main')) {
      const dom = (r.c >= 0 ? K.roles[r.c] : []).filter((x) => x.startsWith('dom:')).map((x) => x.slice(4))
      if (dom.length && !dom.some((d) => bDoms.includes(d)))
        cuts.push({ card: r.card, card_type: meta(r.c).card_type, decks: r.decks, usage_pct: clean(r.usage * 100), avg_qty: clean(r.avg_qty), why: `Only hits ${dom.join('/')} cards, and ${ob} has none`, is_banned: r.banned })
    }
    cuts.sort((x, y) => y.decks - x.decks || cmp(x.card, y.card))
    const bfRows = []
    {
      const g = cardRows('battlefield')
      const top = Math.max(0, ...g.map((r) => r.usage))
      for (const r of g) {
        const parts = (r.c >= 0 ? K.bf_rules[r.c] : []).map(([feat, w, why]) => [w * z(feat, A[feat] - B[feat]), feat, why] as [number, string, string])
        const total = sum(parts.map((p) => p[0]))
        const fit = clamp(0.5 + 0.15 * total, 0.05, 0.95)
        let why = 'No matchup-dependent text; ranked on pick rate and results'
        if (parts.length) {
          const [, feat, w0] = parts.reduce((best, x) => (Math.abs(x[0]) > Math.abs(best[0]) ? x : best))
          why = `${w0} (${G.feature_labels[feat]}: you ${fmtFeat(feat, A[feat])}, ${ob} ${fmtFeat(feat, B[feat])})`
        }
        const score = 0.5 * fit + 0.3 * (r.usage / top) + 0.2 * r.perf
        bfRows.push({ card: r.card, decks: r.decks, pick_pct: clean(r.usage * 100), lift_pp: r.lift === null ? null : clean(r.lift * 100),
          fit: clean(fit), score: clean(score), why, is_banned: r.banned, verdict: fit >= 0.6 ? 'Favors you' : fit <= 0.4 ? 'Favors them' : 'Neutral' })
      }
      bfRows.sort((x, y) => (y.score ?? 0) - (x.score ?? 0) || cmp(x.card, y.card))
    }
    const bLists = lists.filter((d) => d.legend === opponent)
    const bbf = new Map<string, Set<number>>()
    for (const r of byLegend.get(opponent) ?? []) if (r.zone === 'battlefield') { const s = bbf.get(r.card) ?? new Set(); s.add(r.deck.deck_id); bbf.set(r.card, s) }
    const oppBf = [...bbf].map(([card, s]) => [card, s.size] as [string, number]).sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, 5)
      .map(([card, n]) => ({ card, pick_pct: bLists.length ? clean((n / bLists.length) * 100) : null, decks: n }))

    const [w, l, dr] = cells.get(`${legend}||${opponent}`) ?? [0, 0, 0]
    const n = w + l + dr
    const [p, lo, hi] = wilson(w + 0.5 * dr, n)
    const level = n >= 100 && nA >= 40 && bLists.length >= 40 ? 'High' : n >= 30 && nA >= 15 && bLists.length >= 15 ? 'Medium' : 'Low'
    return {
      legend, opponent, legends, opponents: opps, sources,
      matchup: { wins: w, losses: l, draws: dr, n, wr: clean(p), lo: clean(lo), hi: clean(hi), low_sample: n < f.min_games },
      domains: { legend: this.legendDom(legend), opponent: bDoms },
      lists: { legend: nA, opponent: bLists.length, min_card_decks: minDk },
      profile: feats.map((k) => ({ feature: k, label: G.feature_labels[k], legend: clean(A[k]), opponent: clean(B[k]), field: clean(fmean[k]) })),
      sideboard: sbRows, cuts, battlefields: bfRows, opponent_battlefields: oppBf, confidence: level,
    }
  }

  // ------------------------------------------------------------------ router
  handle(path: string, p: Params): unknown {
    const f = parseFilters(p)
    switch (path) {
      case 'meta': return this.s.meta
      case 'audit': return this.s.audit
      case 'legends': return this.legends(f)
      case 'matchups': return this.matchups(f, int(p.top_n, 20), int(p.min_legend_games, 30))
      case 'nash': return this.nash(f, arr(p.legends), int(p.min_legend_games, 30), int(p.top_n, 20), int(p.iterations, 200), int(p.seed, 7))
      case 'shift': return this.shift(f)
      case 'explorer': return this.explorer(f, str(p.legend), str(p.domain), arr(p.curve_zones).length ? arr(p.curve_zones) : ['main'])
      case 'domain-leaders': return this.domainLeaders(f, int(p.per_domain, 5))
      case 'sideboard': return this.sideboard(f)
      case 'staples': return this.staples(f, int(p.min_legends, 3), Number(p.min_conv ?? 1.15), Number(p.min_inclusion ?? 10))
      case 'matchup-guide': return this.matchupGuide(f, str(p.legend), str(p.opponent))
      case 'decks': return this.deckSearch(f, str(p.legend), str(p.card), bool(p.top8_only, false), str(p.legality), str(p.q), str(p.sort) ?? 'date', int(p.limit, 50), int(p.offset, 0))
      default: {
        const m = path.match(/^decks\/(\d+)$/)
        if (m) { const r = this.deckDetail(f, Number(m[1])); if (!r) throw new Error('404 deck not found'); return r }
        throw new Error(`404 unknown endpoint ${path}`)
      }
    }
  }
}
