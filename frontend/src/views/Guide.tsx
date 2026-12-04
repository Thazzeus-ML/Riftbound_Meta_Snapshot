import { useEffect, useMemo, useState } from 'react'
import { useApi } from '../api/client'
import type { GuideBattlefieldRow, GuideOpponent, GuideResp, GuideSideboardRow } from '../api/types'
import { Chart } from '../components/Chart'
import { DataTable, type Column } from '../components/DataTable'
import { TypeFilter, useTypeFiltered } from '../components/TypeFilter'
import { BannedBadge, DomainDots, Empty, ErrorBox, LegendAvatar, Loading, Panel } from '../components/ui'
import { esc, num, pct, pct100, record, shortLegend, signed } from '../lib/format'
import { useFilters } from '../lib/filters'
import { C, baseAxis, divColor, legendBase, tooltipBase } from '../lib/theme'

const VERDICT_TONE: Record<string, string> = {
  'Bring in': C.good, 'Favors you': C.good, Flex: C.muted, Neutral: C.muted, 'Leave out': C.bad, 'Favors them': C.bad,
}

function Verdict({ v }: { v: string }) {
  const c = VERDICT_TONE[v] ?? C.muted
  const icon = v === 'Bring in' || v === 'Favors you' ? '▲' : v === 'Leave out' || v === 'Favors them' ? '▼' : '●'
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold text-ink"
      style={{ background: `${c}1f`, boxShadow: `inset 0 0 0 1px ${c}40` }}>
      <span style={{ color: c }} aria-hidden className="text-[9px]">{icon}</span>{v}
    </span>
  )
}

/** 0–1 fit meter with a tick at the neutral 0.5 point. */
function FitBar({ fit }: { fit: number }) {
  return (
    <span className="inline-flex items-center gap-2" title={`Matchup fit ${Math.round(fit * 100)} / 100`}>
      <span className="relative h-1.5 w-16 rounded-full bg-[#262626]">
        <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${fit * 100}%`, background: divColor(fit, 0.1, 0.9) }} />
        <span className="absolute -top-0.5 h-2.5 w-px bg-white/40" style={{ left: '50%' }} />
      </span>
      <span className="num text-xs text-muted">{Math.round(fit * 100)}</span>
    </span>
  )
}

function WrBar({ wr, lo, hi, dim }: { wr: number | null; lo: number | null; hi: number | null; dim?: boolean }) {
  if (wr === null) return <span className="text-xs text-muted">no games</span>
  return (
    <span className="relative block h-2 w-full rounded-full bg-[#22252c]">
      <span className="absolute inset-y-0 rounded-full bg-white/10" style={{ left: `${(lo ?? 0) * 100}%`, width: `${((hi ?? 0) - (lo ?? 0)) * 100}%` }} />
      <span className="absolute -top-[3px] h-3.5 w-1 rounded-full" style={{ left: `calc(${wr * 100}% - 2px)`, background: dim ? C.rest : divColor(wr) }} />
      <span className="absolute -top-0.5 h-3 w-px bg-white/30" style={{ left: '50%' }} />
    </span>
  )
}

const lift = (v: number | null) => (v === null ? '–' : signed(v, 1, ' pp'))

export function Guide() {
  const { filters, nav } = useFilters()
  const [legend, setLegend] = useState<string | undefined>(nav.legend)
  const [opponent, setOpponent] = useState<string | undefined>(nav.opponent)
  useEffect(() => { if (nav.legend) setLegend(nav.legend); if (nav.opponent) setOpponent(nav.opponent) }, [nav.legend, nav.opponent])
  const { data, error, isLoading, isFetching } = useApi<GuideResp>('matchup-guide', filters, { legend, opponent })

  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading what="matchup guide" />
  if (!data.legend || !data.opponent || data.error)
    return <Empty>{data.error ?? 'No decklists in this window.'} Card-level data exists only where decklists were scraped (Set 5 Post-Ban in the current export).</Empty>
  const A = data.legend, B = data.opponent
  const pick = (l: string) => setOpponent(l)

  return (
    <div className={`space-y-4 transition-opacity ${isFetching ? 'opacity-70' : ''}`}>
      <div className="panel flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5"><span className="label">Your legend</span>
          <select className="ctl w-72" value={A} onChange={(e) => setLegend(e.target.value)}>
            {data.legends.map((l) => <option key={l.legend} value={l.legend}>{l.legend} ({l.lists} lists)</option>)}
          </select>
        </label>
        <button className="btn mb-px" onClick={() => { setLegend(B); setOpponent(A) }} title="Swap sides">⇄ Swap</button>
        <label className="flex flex-col gap-1.5"><span className="label">Opponent</span>
          <select className="ctl w-72" value={B} onChange={(e) => setOpponent(e.target.value)}>
            {data.legends.filter((l) => l.legend !== A).map((l) => {
              const o = data.opponents.find((x) => x.legend === l.legend)
              return <option key={l.legend} value={l.legend}>{l.legend}{o ? ` · ${o.n} games` : ' · no matchup data'}</option>
            })}
          </select>
        </label>
        <span className="ml-auto text-xs text-muted">Based on {data.lists.legend} {shortLegend(A)} lists and {data.lists.opponent} {shortLegend(B)} lists</span>
      </div>

      <Hero data={data} />

      <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
        <OpponentList rows={data.opponents} legend={A} selected={B} onPick={pick} minGames={filters.min_games} />
        <div className="min-w-0 space-y-4">
          <Battlefields data={data} />
          <Sideboard data={data} />
          <Profile data={data} />
        </div>
      </div>
      <Method data={data} />
    </div>
  )
}

function Hero({ data }: { data: GuideResp }) {
  const m = data.matchup, A = data.legend!, B = data.opponent!
  const verdict = m.n === 0 ? 'No recorded games' : m.lo !== null && m.lo > 0.5 ? 'Favored' : m.hi !== null && m.hi < 0.5 ? 'Unfavored' : 'Close / uncertain'
  const tone = verdict === 'Favored' ? C.good : verdict === 'Unfavored' ? C.bad : C.muted
  const conf = { High: C.good, Medium: C.warn, Low: C.bad }[data.confidence]
  const side = (l: string, doms: string[], lists: number, align: 'left' | 'right') => (
    <div className={`flex items-center gap-4 ${align === 'right' ? 'flex-row-reverse text-right' : ''}`}>
      <LegendAvatar legend={l} domains={doms} size={64} />
      <div className="min-w-0">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{align === 'left' ? 'You' : 'Opponent'}</div>
        <div className="truncate text-lg font-bold leading-tight">{shortLegend(l)}</div>
        <div className="truncate text-xs text-muted">{l.split(',').slice(1).join(',').trim()}</div>
        <div className={`mt-1 flex ${align === 'right' ? 'justify-end' : ''}`}><DomainDots domains={doms} /></div>
        <div className="mt-1 text-[11px] text-muted num">{lists} decklists</div>
      </div>
    </div>
  )
  return (
    <section className="panel relative overflow-hidden">
      <div className="pointer-events-none absolute -left-16 -top-16 h-48 w-48 rounded-full opacity-20 blur-3xl" style={{ background: C.s1 }} />
      <div className="pointer-events-none absolute -bottom-16 -right-16 h-48 w-48 rounded-full opacity-20 blur-3xl" style={{ background: C.s2 }} />
      <div className="grid items-center gap-6 md:grid-cols-[1fr_minmax(260px,360px)_1fr]">
        {side(A, data.domains.legend, data.lists.legend, 'left')}
        <div className="text-center">
          <div className="label">Match win rate for {shortLegend(A)}</div>
          <div className="mt-1 text-5xl font-extrabold tracking-tight num">{m.n ? pct(m.wr, 0) : '–'}</div>
          <div className="mt-1 text-xs text-muted num">{m.n ? <>{record(m.wins, m.losses, m.draws)} · n = {m.n} · 95% CI {pct(m.lo, 0)}–{pct(m.hi, 0)}</> : 'No head-to-head games in this window'}</div>
          {m.n > 0 && <div className="mx-auto mt-3 max-w-[300px]"><WrBar wr={m.wr} lo={m.lo} hi={m.hi} dim={m.low_sample} /></div>}
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: `${tone}1f`, boxShadow: `inset 0 0 0 1px ${tone}40` }}>{verdict}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: `${conf}1a`, boxShadow: `inset 0 0 0 1px ${conf}40` }}
              title="Based on head-to-head games and the number of decklists on each side">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: conf }} />{data.confidence} confidence
            </span>
          </div>
        </div>
        {side(B, data.domains.opponent, data.lists.opponent, 'right')}
      </div>
    </section>
  )
}

function OpponentList({ rows, legend, selected, onPick, minGames }: { rows: GuideOpponent[]; legend: string; selected: string; onPick: (l: string) => void; minGames: number }) {
  const [sort, setSort] = useState<'n' | 'wr'>('n')
  const sorted = useMemo(() => [...rows].sort((a, b) => (sort === 'n' ? b.n - a.n : (b.wr ?? -1) - (a.wr ?? -1))), [rows, sort])
  return (
    <Panel title={`${shortLegend(legend)} vs the field`} sub={`Every opponent with head-to-head data. Grey markers have fewer than ${minGames} games. Click one to load its guide.`}
      right={<select className="ctl text-xs" value={sort} onChange={(e) => setSort(e.target.value as 'n' | 'wr')}><option value="n">Most games</option><option value="wr">Best win rate</option></select>}>
      {rows.length === 0 ? <Empty>No head-to-head data for {shortLegend(legend)} in this window.</Empty> : (
        <ul className="-mx-1 max-h-[1120px] space-y-0.5 overflow-auto pr-1">
          {sorted.map((o) => (
            <li key={o.legend}>
              <button onClick={() => o.lists > 0 && onPick(o.legend)} disabled={o.lists === 0}
                title={o.lists === 0 ? 'No decklists for this legend in the window' : `${o.legend}: ${record(o.wins, o.losses, o.draws)}, 95% CI ${pct(o.lo, 0)}–${pct(o.hi, 0)}`}
                className={`grid w-full grid-cols-[28px_minmax(0,1fr)_90px_44px] items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors disabled:opacity-40 ${o.legend === selected ? 'bg-accent/15 shadow-[inset_0_0_0_1px_rgba(51,140,237,0.45)]' : 'hover:bg-white/[0.04]'}`}>
                <LegendAvatar legend={o.legend} domains={o.domains} size={26} />
                <span className="min-w-0"><span className="block truncate text-sm font-medium">{shortLegend(o.legend)}</span><span className="block truncate text-[11px] text-muted num">{o.legend.split(',').slice(1).join(',').trim()} · n = {o.n}</span></span>
                <WrBar wr={o.wr} lo={o.lo} hi={o.hi} dim={o.low_sample} />
                <span className="text-right text-sm font-semibold num">{pct(o.wr, 0)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function Battlefields({ data }: { data: GuideResp }) {
  const { filters } = useFilters()
  const rows = data.battlefields.filter((r) => !(filters.banned === 'exclude' && r.is_banned))
  const best = rows[0]
  const ob = shortLegend(data.opponent!)
  const cols: Column<GuideBattlefieldRow>[] = [
    { key: 'card', label: 'Battlefield', render: (r) => <span className="font-medium">{r.card}{filters.banned !== 'include' && r.is_banned && <BannedBadge />}</span> },
    { key: 'verdict', label: 'Matchup', value: (r) => r.fit, render: (r) => <Verdict v={r.verdict} /> },
    { key: 'fit', label: 'Fit', align: 'right', render: (r) => <FitBar fit={r.fit} />, title: 'How much the battlefield text favors your deck shape over theirs (50 = neutral)' },
    { key: 'pick_pct', label: 'In lists', align: 'right', render: (r) => pct100(r.pick_pct, 0), title: `Share of ${shortLegend(data.legend!)} lists that register it` },
    { key: 'lift_pp', label: 'WR lift', align: 'right', render: (r) => lift(r.lift_pp), title: 'Match win rate of lists with it minus lists without it (all opponents)' },
    { key: 'score', label: 'Score', align: 'right', render: (r) => num(r.score * 100) },
    { key: 'why', label: 'Why', render: (r) => <span className="block min-w-[280px] whitespace-normal text-xs text-muted">{r.why}</span> },
  ]
  return (
    <Panel title="Starting battlefield" sub={`Game 1: each player picks one of their three battlefields, and both are revealed together. Ranked from ${shortLegend(data.legend!)}'s registered battlefields.`}>
      {!best ? <Empty>No {shortLegend(data.legend!)} battlefields appear in at least {data.lists.min_card_decks} lists.</Empty> : (
        <>
          <div className="mb-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
            <div className="relative overflow-hidden rounded-xl border border-gold/30 bg-gradient-to-br from-gold/[0.12] to-transparent p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-gold">Suggested start vs {ob}</div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">{best.card}<Verdict v={best.verdict} /></div>
              <p className="mt-1 text-sm text-ink/80">{best.why}</p>
              <div className="mt-2 flex gap-4 text-xs text-muted num"><span>In {pct100(best.pick_pct, 0)} of lists</span><span>WR lift {lift(best.lift_pp)}</span><span>Fit {Math.round(best.fit * 100)}</span></div>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
              <div className="label">What {ob} usually registers</div>
              <ul className="mt-2 space-y-1.5">
                {data.opponent_battlefields.map((b) => (
                  <li key={b.card} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{b.card}</span>
                    <span className="h-1.5 w-20 rounded-full bg-[#262626]"><span className="block h-1.5 rounded-full" style={{ width: `${b.pick_pct ?? 0}%`, background: C.s2 }} /></span>
                    <span className="w-9 text-right text-xs text-muted num">{pct100(b.pick_pct, 0)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <DataTable rows={rows} columns={cols} rowKey={(r) => r.card} initialSort={{ key: 'score', desc: true }} pageSize={10} />
        </>
      )}
    </Panel>
  )
}

function Sideboard({ data }: { data: GuideResp }) {
  const { filters, go } = useFilters()
  const base = useMemo(() => data.sideboard.filter((r) => !(filters.banned === 'exclude' && r.is_banned)), [data, filters.banned])
  const rows = useTypeFiltered(base)
  const cuts = useTypeFiltered(data.cuts)
  const ob = shortLegend(data.opponent!)
  const bringIn = rows.filter((r) => r.verdict === 'Bring in').length
  const cols: Column<GuideSideboardRow>[] = [
    { key: 'verdict', label: 'Plan', value: (r) => r.fit, render: (r) => <Verdict v={r.verdict} /> },
    { key: 'card', label: 'Card', render: (r) => <span className="font-medium">{r.card}{filters.banned !== 'include' && r.is_banned && <BannedBadge />}</span> },
    { key: 'card_type', label: 'Type' },
    { key: 'domain_label', label: 'Domain', render: (r) => <DomainDots domains={r.domain_label} /> },
    { key: 'roles', label: 'Role', value: (r) => r.roles.join(', '), render: (r) => <span className="flex flex-wrap gap-1">{r.roles.length ? r.roles.map((x) => <span key={x} className="rounded bg-white/[0.06] px-1.5 py-px text-[11px] text-ink/80">{x}</span>) : <span className="text-xs text-muted">–</span>}</span> },
    { key: 'fit', label: 'Fit', align: 'right', render: (r) => <FitBar fit={r.fit} />, title: `How well the card's text lines up with ${ob}'s decklists (50 = neutral)` },
    { key: 'usage_pct', label: 'In lists', align: 'right', render: (r) => pct100(r.usage_pct, 0), title: `Share of ${shortLegend(data.legend!)} sideboards running it` },
    { key: 'lift_pp', label: 'WR lift', align: 'right', render: (r) => lift(r.lift_pp), title: 'Match win rate of lists with it minus lists without it (all opponents)' },
    { key: 'score', label: 'Score', align: 'right', render: (r) => num(r.score * 100) },
    { key: 'why', label: 'Why', render: (r) => <span className="block min-w-[280px] whitespace-normal text-xs text-muted">{r.why}</span> },
  ]
  return (
    <Panel title={`Sideboard plan vs ${ob}`} sub={`${shortLegend(data.legend!)} sideboard cards seen in at least ${data.lists.min_card_decks} lists, ranked by matchup fit (55%), how often players run it (30%) and win-rate lift (15%). Click a row for decklists.`}
      right={<span className="rounded-full bg-[#0aac23]/15 px-2.5 py-1 text-[11px] font-semibold text-ink ring-1 ring-inset ring-[#0aac23]/40 num">{bringIn} to bring in</span>}>
      <div className="mb-3"><TypeFilter rows={base} label="Card type" /></div>
      {rows.length === 0 ? <Empty>No sideboard cards match the selected types.</Empty> :
        <DataTable rows={rows} columns={cols} rowKey={(r) => r.card} initialSort={{ key: 'score', desc: true }} pageSize={12}
          search={(r) => `${r.card} ${r.card_type} ${r.roles.join(' ')} ${r.why}`} onRowClick={(r) => go({ tab: 'decks', legend: data.legend!, card: r.card })} />}
      {cuts.length > 0 && (
        <div className="mt-4 rounded-xl border border-bad/25 bg-bad/[0.06] p-3">
          <div className="label text-[#ff9b9b]">Consider siding out (main deck)</div>
          <ul className="mt-1.5 space-y-1 text-sm">
            {cuts.map((c) => <li key={c.card}><span className="font-medium">{c.card}</span> <span className="text-xs text-muted">· in {pct100(c.usage_pct, 0)} of lists · {c.why}</span></li>)}
          </ul>
        </div>
      )}
    </Panel>
  )
}

function Profile({ data }: { data: GuideResp }) {
  const A = shortLegend(data.legend!), B = shortLegend(data.opponent!)
  const shares = data.profile.filter((p) => p.feature !== 'avg_cost')
  const cost = data.profile.find((p) => p.feature === 'avg_cost')
  const option = useMemo(() => {
    const cats = shares.map((p) => p.label)
    return {
      grid: { left: 150, right: 24, top: 30, bottom: 28 },
      legend: { ...legendBase, data: [A, B, 'Field average'] },
      tooltip: {
        ...tooltipBase, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.04)' } },
        formatter: (ps: { dataIndex: number }[]) => { const p = shares[ps[0].dataIndex]; return `<b>${esc(p.label)}</b><br/>${esc(A)}: <b>${pct(p.legend, 0)}</b><br/>${esc(B)}: <b>${pct(p.opponent, 0)}</b><br/>Field: ${pct(p.field, 0)}` },
      },
      xAxis: { type: 'value', ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${Math.round(v * 100)}%` } },
      yAxis: { type: 'category', data: cats, inverse: true, ...baseAxis, splitLine: { show: false } },
      series: [
        { name: A, type: 'bar', data: shares.map((p) => p.legend), barWidth: 7, barGap: '40%', itemStyle: { color: C.s1, borderRadius: [0, 4, 4, 0] } },
        { name: B, type: 'bar', data: shares.map((p) => p.opponent), barWidth: 7, itemStyle: { color: C.s2, borderRadius: [0, 4, 4, 0] } },
        { name: 'Field average', type: 'scatter', data: shares.map((p) => p.field), symbol: 'rect', symbolSize: [2, 18], itemStyle: { color: C.ink, opacity: 0.7 }, z: 5 },
      ],
    }
  }, [shares, A, B])
  return (
    <Panel title="Deck shape: who has what" sub="Pooled over each legend's main decks (copies weighted). These numbers drive the matchup fit for sideboard cards and battlefields."
      right={cost && <span className="text-xs text-muted num">Avg energy cost: <b className="text-ink">{A} {num(cost.legend, 1)}</b> · <b className="text-ink">{B} {num(cost.opponent, 1)}</b> · field {num(cost.field, 1)}</span>}>
      <Chart option={option} height={shares.length * 34 + 70} />
    </Panel>
  )
}

function Method({ data }: { data: GuideResp }) {
  return (
    <Panel title="How this guide is built" sub="Read this before trusting a single row">
      <ul className="grid gap-x-8 gap-y-2 text-sm text-ink/80 md:grid-cols-2">
        <li><b>Win rate</b> comes from head-to-head aggregates ({data.sources.join('; ') || 'none in this window'}), with a 95% Wilson interval.</li>
        <li><b>No game-level card data exists.</b> The export has no per-game record of which sideboard card or battlefield was used against whom, so nothing here is a measured per-matchup result.</li>
        <li><b>Matchup fit</b> reads each card's rules text (gear removal, counters, sweepers, Decrees that only hit one domain…) and scores it against the opponent's real decklists, compared with the field.</li>
        <li><b>Battlefields</b> affect both players, so fit compares your deck shape with theirs: a battlefield that buffs units favors whoever runs more units.</li>
        <li><b>In lists</b> and <b>WR lift</b> describe how {shortLegend(data.legend!)} players use the card across all opponents. Lift is noisy (about 6 games per deck) and is shrunk toward zero.</li>
        <li><b>Confidence</b> is {data.confidence.toLowerCase()}: {data.matchup.n} head-to-head games, {data.lists.legend} and {data.lists.opponent} decklists. Treat recommendations as a starting point to test, not a solved answer.</li>
      </ul>
    </Panel>
  )
}
