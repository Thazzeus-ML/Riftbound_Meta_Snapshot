import { useMemo, useState } from 'react'
import { useApi } from '../api/client'
import type { Cell, MatchupsResp } from '../api/types'
import { Chart } from '../components/Chart'
import { Empty, ErrorBox, Loading, Panel, Slider } from '../components/ui'
import { errorBarSeries } from '../lib/charts'
import { esc, pct, record, shortLegend } from '../lib/format'
import { useFilters } from '../lib/filters'
import { C, baseAxis, divColor, tooltipBase } from '../lib/theme'

export function Matchups() {
  const { filters, go } = useFilters()
  const [topN, setTopN] = useState(16)
  const [minLegendGames, setMinLegendGames] = useState(30)
  const [sel, setSel] = useState<{ a: string; b: string } | null>(null)
  const { data, error, isLoading, isFetching } = useApi<MatchupsResp>('matchups', filters, { top_n: topN, min_legend_games: minLegendGames })

  const cellMap = useMemo(() => new Map((data?.cells ?? []).map((c) => [`${c.a}||${c.b}`, c])), [data])
  const legends = data?.legends ?? []

  const heat = useMemo(() => {
    const items: { value: [number, number, number | null]; cell?: Cell; itemStyle: Record<string, unknown>; label?: Record<string, unknown> }[] = []
    legends.forEach((a, i) => legends.forEach((b, j) => {
      if (a === b) { items.push({ value: [j, i, null], itemStyle: { color: '#202020', borderColor: C.surface, borderWidth: 2 } }); return }
      const c = cellMap.get(`${a}||${b}`)
      const low = !c || c.low_sample
      const selected = sel && (sel.a === a) && (sel.b === b)
      const inRow = sel && (sel.a === a)
      items.push({
        value: [j, i, c?.wr ?? null], cell: c,
        itemStyle: {
          color: low ? '#262626' : divColor(c!.wr),
          borderColor: selected ? '#ffffff' : inRow ? 'rgba(255,255,255,0.45)' : C.surface,
          borderWidth: selected ? 2.5 : 2,
          opacity: sel && !inRow && !(sel.b === a && sel.a === b) ? 0.55 : 1,
        },
        label: { color: low ? '#6b6b6b' : '#ffffff' },
      })
    }))
    return {
      grid: { left: 120, right: 16, top: 90, bottom: 8 },
      tooltip: {
        ...tooltipBase,
        formatter: (p: { data: { cell?: Cell } }) => {
          const c = p.data.cell
          if (!c) return 'No games recorded'
          return `<b>${esc(c.a)}</b> vs <b>${esc(c.b)}</b><br/>Win rate <b>${pct(c.wr)}</b> · n = <b>${c.n}</b><br/>Record ${record(c.wins, c.losses, c.draws)}<br/>95% Wilson ${pct(c.lo)}–${pct(c.hi)}${c.low_sample ? `<br/><span style="color:#fbb315">Below ${filters.min_games}-game minimum</span>` : ''}`
        },
      },
      xAxis: { type: 'category', data: legends.map(shortLegend), position: 'top', ...baseAxis, axisLabel: { ...baseAxis.axisLabel, rotate: 50, interval: 0 }, splitLine: { show: false } },
      yAxis: { type: 'category', data: legends.map(shortLegend), inverse: true, ...baseAxis, axisLabel: { ...baseAxis.axisLabel, interval: 0 }, splitLine: { show: false } },
      series: [{
        type: 'heatmap', data: items,
        label: { show: legends.length <= 22, fontSize: 10, formatter: (p: { data: { cell?: Cell } }) => (p.data.cell && p.data.cell.n ? `${Math.round((p.data.cell.wr ?? 0) * 100)}` : '') },
        emphasis: { itemStyle: { borderColor: '#fff', borderWidth: 2 } },
      }],
    }
  }, [legends, cellMap, sel, filters.min_games])

  const spread = useMemo(() => {
    if (!sel || !data) return null
    const rows = legends.filter((b) => b !== sel.a).map((b) => cellMap.get(`${sel.a}||${b}`)).filter((c): c is Cell => !!c && c.n > 0)
      .sort((x, y) => (y.wr ?? 0) - (x.wr ?? 0)).reverse()
    return {
      rows,
      option: {
        grid: { left: 110, right: 16, top: 10, bottom: 28 },
        tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: { dataIndex: number }) => { const c = rows[p.dataIndex]; return c ? `vs <b>${esc(c.b)}</b><br/>WR <b>${pct(c.wr)}</b> · n=${c.n}<br/>95% Wilson ${pct(c.lo)}–${pct(c.hi)}` : '' } },
        xAxis: { type: 'value', min: 0, max: 1, ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${v * 100}%` } },
        yAxis: { type: 'category', data: rows.map((c) => shortLegend(c.b)), ...baseAxis, splitLine: { show: false } },
        series: [
          errorBarSeries('CI', rows.map((c, i) => [c.lo ?? 0, c.hi ?? 0, i] as [number, number, number]), C.muted),
          { type: 'scatter', symbolSize: 9, data: rows.map((c) => ({ value: c.wr, itemStyle: { color: c.b === sel.b ? '#ffffff' : c.low_sample ? '#6b6b6b' : divColor(c.wr), borderColor: C.surface, borderWidth: 2 } })),
            markLine: { silent: true, symbol: 'none', data: [{ xAxis: 0.5 }], lineStyle: { color: C.axis, type: 'dashed' }, label: { show: false } } },
        ],
      },
    }
  }, [sel, data, legends, cellMap])

  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading what="matchups" />
  const selCell = sel ? cellMap.get(`${sel.a}||${sel.b}`) : undefined
  const mirror = sel ? cellMap.get(`${sel.b}||${sel.a}`) : undefined
  const sumA = sel ? data.summary.find((s) => s.legend === sel.a) : undefined

  return (
    <div className="space-y-4">
      <Panel title="Legend matchup matrix" sub={`Row legend's win rate vs column legend. Grey cells have fewer than ${filters.min_games} games. Source: ${data.sources.join('; ') || 'none'}`}
        right={<div className="flex gap-4"><Slider label="Legends shown" value={topN} min={4} max={40} onChange={setTopN} /><Slider label="Min legend games" value={minLegendGames} min={0} max={300} step={10} onChange={setMinLegendGames} /></div>}>
        {legends.length < 2 ? (
          <Empty>No matchup data for this window. The export only has matchup aggregates for: {data.sources.length ? data.sources.join(', ') : 'Set 5 Post-Ban'}. Switch to Set 5 Post-Ban or All Set 5, or fill the <code>matches</code> table.</Empty>
        ) : (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div>
              <Chart option={heat} height={Math.max(420, legends.length * 30 + 110)} dimmed={isFetching}
                onClick={(p) => { const c = (p.data as { cell?: Cell }).cell; if (c) setSel({ a: c.a, b: c.b }) }} />
              <div className="mt-2 flex items-center gap-2 text-xs text-muted">
                <span>Win rate</span><span>30%</span>
                <span className="h-2 w-40 rounded" style={{ background: `linear-gradient(90deg, ${divColor(0.3)}, ${divColor(0.5)}, ${divColor(0.7)})` }} />
                <span>70%</span><span className="ml-3 inline-block h-2 w-3 rounded bg-[#262626]" /> low sample / no games
              </div>
            </div>
            <div className="space-y-3">
              {!sel || !selCell ? <Empty>Click any cell to inspect the head-to-head record and the row legend's matchup spread.</Empty> : (
                <>
                  <div className="rounded-lg border border-white/10 bg-raised p-3">
                    <div className="label">Head to head</div>
                    <div className="mt-1 text-sm"><b>{sel.a}</b> vs <b>{sel.b}</b></div>
                    <div className="mt-2 flex items-baseline gap-3">
                      <span className="text-3xl font-semibold">{pct(selCell.wr)}</span>
                      <span className="text-sm text-muted num">n = {selCell.n} · {record(selCell.wins, selCell.losses, selCell.draws)}</span>
                    </div>
                    <div className="mt-1 text-xs text-muted">95% Wilson interval {pct(selCell.lo)} – {pct(selCell.hi)}{selCell.low_sample && <span className="ml-1 text-warn">· ⚠ below minimum games</span>}</div>
                    <div className="relative mt-3 h-3 rounded bg-[#262626]">
                      <div className="absolute top-0 h-3 rounded bg-accent/40" style={{ left: `${(selCell.lo ?? 0) * 100}%`, width: `${((selCell.hi ?? 0) - (selCell.lo ?? 0)) * 100}%` }} />
                      <div className="absolute top-[-3px] h-[18px] w-[3px] rounded bg-white" style={{ left: `calc(${(selCell.wr ?? 0) * 100}% - 1px)` }} />
                      <div className="absolute top-[-2px] h-4 w-px bg-axis" style={{ left: '50%' }} />
                    </div>
                    {mirror && <div className="mt-2 text-xs text-muted">Mirror view: {sel.b} wins {pct(mirror.wr)} ({record(mirror.wins, mirror.losses, mirror.draws)})</div>}
                    {sumA && <div className="mt-1 text-xs text-muted">{sel.a} overall vs field shown: {pct(sumA.wr)} over {sumA.games} games ({pct(sumA.lo)}–{pct(sumA.hi)})</div>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button className="btn text-xs" onClick={() => setSel({ a: sel.b, b: sel.a })}>Swap perspective</button>
                      <button className="btn-primary text-xs" onClick={() => go({ tab: 'guide', legend: sel.a, opponent: sel.b })}>Open matchup guide →</button>
                    </div>
                  </div>
                  {spread && (
                    <div>
                      <div className="label mb-1">{shortLegend(sel.a)}'s matchup spread (white = selected)</div>
                      <Chart option={spread.option} height={Math.max(220, spread.rows.length * 20 + 40)} />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </Panel>
    </div>
  )
}
