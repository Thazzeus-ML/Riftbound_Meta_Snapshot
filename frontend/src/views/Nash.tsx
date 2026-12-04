import { useEffect, useMemo, useState } from 'react'
import { STATIC_MODE, useApi } from '../api/client'
import type { NashResp, NashRow, ThinCells } from '../api/types'
import { Chart } from '../components/Chart'
import { DataTable, type Column } from '../components/DataTable'
import { Empty, ErrorBox, LegendName, Loading, Panel, Segmented, Slider } from '../components/ui'
import { errorBarSeries } from '../lib/charts'
import { esc, pct, shortLegend, signed } from '../lib/format'
import { useFilters } from '../lib/filters'
import { C, baseAxis, legendBase, tooltipBase } from '../lib/theme'

const WATCH = ['Vex, Gloomist', 'Irelia, Blade Dancer', 'Lillia, Bashful Bloom', 'Akali, Rogue Assassin', 'Riven, The Exile', "Evelynn, Agony's Embrace"]
const STATUS_ICON: Record<string, [string, string]> = {
  Overplayed: ['▲', C.bad], Underplayed: ['▼', C.s1], 'High stability': ['●', C.good], Unstable: ['◐', C.warn], 'Rarely in equilibrium': ['○', C.muted],
}

export function Nash() {
  const { filters } = useFilters()
  const [topN, setTopN] = useState(16)
  const [minLegendGames, setMinLegendGames] = useState(30)
  const [iterations, setIterations] = useState(200)
  const [seed, setSeed] = useState(7)
  const [thin, setThin] = useState<ThinCells>('strength')
  const [chosen, setChosen] = useState<string[] | null>(null) // null = auto (top N)
  const [draft, setDraft] = useState({ topN, minLegendGames, iterations })
  useEffect(() => { const t = setTimeout(() => { setTopN(draft.topN); setMinLegendGames(draft.minLegendGames); setIterations(draft.iterations) }, 300); return () => clearTimeout(t) }, [draft])

  const { data, error, isLoading, isFetching } = useApi<NashResp>('nash', filters, { legends: chosen ?? [], top_n: topN, min_legend_games: minLegendGames, iterations, seed, thin_cells: thin })
  const rows = data?.legends ?? []
  const active = new Set(data?.matrix_legends ?? [])

  const chart = useMemo(() => {
    const rr = [...rows].reverse()
    return {
      grid: { left: 130, right: 20, top: 30, bottom: 28 },
      legend: { ...legendBase, data: ['Point Nash share', 'Bootstrap mean', 'Meta share'] },
      tooltip: {
        ...tooltipBase, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.04)' } },
        formatter: (ps: { dataIndex: number }[]) => {
          const r = rr[ps[0]?.dataIndex]; if (!r) return ''
          return `<b>${esc(r.legend)}</b><br/>Point Nash <b>${pct(r.nash_share)}</b><br/>Bootstrap mean <b>${pct(r.boot_mean)}</b> ± ${pct(r.boot_std)}<br/>5th–95th: ${pct(r.p5)} – ${pct(r.p95)}<br/>In equilibrium: <b>${pct(r.inclusion, 0)}</b> of resamples<br/>Meta share <b>${pct(r.meta_share)}</b> (${signed((r.delta_vs_meta) * 100, 1, ' pp')} vs mean)<br/>Status: ${esc(r.status)}`
        },
      },
      xAxis: { type: 'value', ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
      yAxis: { type: 'category', data: rr.map((r) => shortLegend(r.legend) + (WATCH.includes(r.legend) ? ' ★' : '')), ...baseAxis, splitLine: { show: false } },
      series: [
        { type: 'bar', name: 'Bootstrap mean', data: rr.map((r) => r.boot_mean), barMaxWidth: 12, itemStyle: { color: C.s1, borderRadius: [0, 4, 4, 0] } },
        errorBarSeries('5th–95th pct', rr.map((r, i) => [r.p5, r.p95, i] as [number, number, number]), C.ink),
        { type: 'scatter', name: 'Point Nash share', data: rr.map((r) => r.nash_share), symbol: 'diamond', symbolSize: 10, itemStyle: { color: C.s3, borderColor: C.surface, borderWidth: 2 } },
        { type: 'scatter', name: 'Meta share', data: rr.map((r) => r.meta_share), symbolSize: 9, itemStyle: { color: C.s2, borderColor: C.surface, borderWidth: 2 } },
      ],
    }
  }, [rows])

  const incl = useMemo(() => {
    const rr = [...rows].sort((a, b) => a.inclusion - b.inclusion)
    return {
      grid: { left: 130, right: 40, top: 10, bottom: 28 },
      tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: { dataIndex: number }) => { const r = rr[p.dataIndex]; return r ? `<b>${esc(r.legend)}</b><br/>In equilibrium in <b>${pct(r.inclusion, 0)}</b> of ${data?.iterations ?? 0} resamples` : '' } },
      xAxis: { type: 'value', max: 1, ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${v * 100}%` } },
      yAxis: { type: 'category', data: rr.map((r) => shortLegend(r.legend)), ...baseAxis, splitLine: { show: false } },
      series: [{ type: 'bar', data: rr.map((r) => r.inclusion), barMaxWidth: 12, itemStyle: { color: C.s1, borderRadius: [0, 4, 4, 0] },
        label: { show: true, position: 'right', color: C.muted, fontSize: 10, formatter: (p: { value: number }) => pct(p.value, 0) } }],
    }
  }, [rows, data?.iterations])

  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading what="Nash equilibrium" />

  const cols: Column<NashRow>[] = [
    { key: 'legend', label: 'Legend', render: (r) => <span className="inline-flex items-center gap-1"><LegendName legend={r.legend} />{WATCH.includes(r.legend) && <span className="ml-1 text-gold" title="Watchlist legend">★</span>}</span> },
    { key: 'status', label: 'Status', render: (r) => { const [i, c] = STATUS_ICON[r.status] ?? ['·', C.muted]; return <span className="inline-flex items-center gap-1 text-xs"><span style={{ color: c }}>{i}</span>{r.status}</span> } },
    { key: 'nash_share', label: 'Point Nash', align: 'right', render: (r) => pct(r.nash_share) },
    { key: 'boot_mean', label: 'Boot mean', align: 'right', render: (r) => pct(r.boot_mean) },
    { key: 'boot_std', label: 'Std dev', align: 'right', render: (r) => pct(r.boot_std) },
    { key: 'p5', label: 'P5', align: 'right', render: (r) => pct(r.p5) },
    { key: 'p95', label: 'P95', align: 'right', render: (r) => pct(r.p95) },
    { key: 'inclusion', label: '% in eq.', align: 'right', render: (r) => pct(r.inclusion, 0) },
    { key: 'meta_share', label: 'Meta share', align: 'right', render: (r) => pct(r.meta_share) },
    { key: 'delta_vs_meta', label: 'Meta − Nash', align: 'right', render: (r) => signed(r.delta_vs_meta * 100, 1, ' pp') },
  ]
  const toggle = (l: string) => {
    const base = chosen ?? data.matrix_legends ?? []
    setChosen(base.includes(l) ? base.filter((x) => x !== l) : [...base, l])
  }

  return (
    <div className="space-y-4">
      <Panel title="Nash equilibrium solver" sub={`Symmetric zero-sum metagame over the active matchup matrix, solved with linear programming (${STATIC_MODE ? "in-browser simplex" : "SciPy HiGHS dual simplex"}). ${thin === 'strength' ? 'Cells below the min-games filter use each legend’s overall strength (log5), blended with the few games they have, so rarely played legends no longer win the equilibrium by default.' : 'Cells below the min-games filter are treated as 50%.'}`}
        right={<div className="flex flex-wrap items-end gap-4">
          <Slider label="Auto-pick top legends" value={draft.topN} min={3} max={40} onChange={(v) => setDraft({ ...draft, topN: v })} />
          <Slider label="Min legend games" value={draft.minLegendGames} min={0} max={300} step={10} onChange={(v) => setDraft({ ...draft, minLegendGames: v })} />
          <Slider label="Bootstrap resamples" value={draft.iterations} min={0} max={1000} step={50} onChange={(v) => setDraft({ ...draft, iterations: v })} />
          <label className="flex flex-col gap-1.5"><span className="label">Thin matchups</span>
            <Segmented value={thin} onChange={setThin} options={[{ value: 'strength', label: 'Strength prior' }, { value: 'coin', label: '50/50' }]} /></label>
          <button className="btn" onClick={() => setSeed(Math.floor(Math.random() * 1e6))}>New seed ({seed})</button>
        </div>}>
        {data.error ? <Empty>{data.error} Matchup aggregates exist only for: Set 5 Post-Ban.</Empty> : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <span className="label mr-1">Legends in matrix{chosen ? ' (manual)' : ' (auto)'}:</span>
              {(data.candidates ?? []).slice(0, 40).map((c) => (
                <button key={c.legend} onClick={() => toggle(c.legend)} title={`${c.games} matchup games`}
                  className={`chip ${active.has(c.legend) ? 'chip-on' : 'chip-off'}`}>
                  {shortLegend(c.legend)} <span className="num text-muted">{c.games}</span>
                </button>
              ))}
              {chosen && <button className="btn ml-2 text-xs" onClick={() => setChosen(null)}>Reset to auto</button>}
            </div>
            <div className="mb-2 text-xs text-muted">
              Game value vs 50%: <b className="text-ink num">{signed((data.value ?? 0) * 100, 2, ' pp')}</b> · {data.matrix_legends?.length} legends · {data.low_sample_cells} of {(data.matrix_legends?.length ?? 0) * ((data.matrix_legends?.length ?? 1) - 1)} cells below the {filters.min_games}-game minimum · {isFetching ? 'solving…' : 'solved'}
            </div>
            <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div>
                <div className="label mb-1">Bootstrap stability: mean share with 5th–95th percentile, point solution and meta share</div>
                <Chart option={chart} height={Math.max(360, rows.length * 26 + 60)} dimmed={isFetching} />
              </div>
              <div>
                <div className="label mb-1">Inclusion rate (% of resamples with share &gt; 0.1%)</div>
                <Chart option={incl} height={Math.max(360, rows.length * 26 + 60)} dimmed={isFetching} />
              </div>
            </div>
          </>
        )}
      </Panel>
      {rows.length > 0 && (
        <Panel title="Equilibrium vs. meta" sub="Overplayed = meta share above the bootstrap 95th percentile. Underplayed = below the 5th. High stability = in equilibrium in ≥ 80% of resamples with low relative spread. ★ = watchlist legend.">
          <DataTable rows={rows} columns={cols} rowKey={(r) => r.legend} initialSort={{ key: 'boot_mean', desc: true }} search={(r) => r.legend} />
        </Panel>
      )}
    </div>
  )
}
