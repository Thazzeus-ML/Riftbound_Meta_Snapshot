import { useMemo } from 'react'
import { useApi } from '../api/client'
import type { LegendRow, LegendsResp } from '../api/types'
import { Chart } from '../components/Chart'
import { DataTable, type Column } from '../components/DataTable'
import { DomainDots, Empty, ErrorBox, Loading, Panel, Stat, TierBadge } from '../components/ui'
import { esc, num, pct, record, shortLegend, xm } from '../lib/format'
import { useFilters } from '../lib/filters'
import { C, baseAxis, tooltipBase } from '../lib/theme'
import { errorBarSeries } from '../lib/charts'

export function Overview() {
  const { filters, go } = useFilters()
  const { data, error, isLoading, isFetching } = useApi<LegendsResp>('legends', filters)
  const rows = useMemo(() => (data?.legends ?? []).filter((l) => !l.below_min), [data])
  const top = rows.slice(0, 20)

  const option = useMemo(() => {
    const cats = top.map((r) => r.legend).reverse()
    const rr = [...top].reverse()
    return {
      grid: { left: 150, right: 60, top: 24, bottom: 28 },
      tooltip: {
        ...tooltipBase, trigger: 'item',
        formatter: (p: { dataIndex: number }) => {
          const r = rr[p.dataIndex]; if (!r) return ''
          return `<b>${esc(r.legend)}</b><br/><b>${pct(r.share)}</b> meta share · ${r.decks} decks<br/>Top-8: <b>${r.top8}</b> (${pct(r.top8_rate)}) · conv ${xm(r.conv_x)}<br/>Match WR <b>${pct(r.match_wr)}</b> [${pct(r.wr_lo)}–${pct(r.wr_hi)}]`
        },
      },
      xAxis: { type: 'value', ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
      yAxis: { type: 'category', data: cats.map(shortLegend), ...baseAxis, splitLine: { show: false } },
      series: [{
        type: 'bar', data: rr.map((r) => r.share), barMaxWidth: 14,
        itemStyle: { color: C.s1, borderRadius: [0, 4, 4, 0] },
        label: { show: true, position: 'right', color: C.muted, fontSize: 10, formatter: (p: { value: number }) => pct(p.value) },
        emphasis: { itemStyle: { borderColor: '#fff', borderWidth: 1 } },
      }],
    }
  }, [top])

  const wrOption = useMemo(() => {
    const rr = [...top].reverse()
    return {
      grid: { left: 150, right: 16, top: 24, bottom: 28 },
      tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: { dataIndex: number }) => { const r = rr[p.dataIndex]; return r ? `<b>${esc(r.legend)}</b><br/>Match WR <b>${pct(r.match_wr)}</b><br/>95% Wilson ${pct(r.wr_lo)}–${pct(r.wr_hi)}<br/>${record(r.wins, r.losses, r.draws)}` : '' } },
      xAxis: { type: 'value', min: (v: { min: number }) => Math.floor(v.min * 10) / 10, max: (v: { max: number }) => Math.ceil(v.max * 10) / 10, ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
      yAxis: { type: 'category', data: rr.map((r) => shortLegend(r.legend)), ...baseAxis, splitLine: { show: false } },
      series: [
        errorBarSeries('95% CI', rr.map((r, i) => [r.wr_lo ?? 0, r.wr_hi ?? 0, i] as [number, number, number]), C.muted),
        { type: 'scatter', data: rr.map((r) => r.match_wr), symbolSize: 9, itemStyle: { color: C.s1, borderColor: C.surface, borderWidth: 2 },
          markLine: { silent: true, symbol: 'none', data: [{ xAxis: 0.5 }], lineStyle: { color: C.axis, type: 'dashed' }, label: { show: false } } },
      ],
    }
  }, [top])

  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading />
  const cols: Column<LegendRow>[] = [
    { key: 'legend', label: 'Legend', render: (r) => <span className="font-medium">{r.legend}</span> },
    { key: 'domains', label: 'Domains', render: (r) => <DomainDots domains={r.domains} />, value: (r) => r.domains.join('/') },
    { key: 'decks', label: 'Decks', align: 'right' },
    { key: 'share', label: 'Meta share', align: 'right', render: (r) => pct(r.share) },
    { key: 'top8', label: 'Top-8', align: 'right' },
    { key: 'top8_rate', label: 'Top-8 rate', align: 'right', render: (r) => pct(r.top8_rate) },
    { key: 'conv_x', label: 'Conv. x', align: 'right', render: (r) => xm(r.conv_x), title: 'Legend Top-8 rate / field Top-8 rate' },
    { key: 'tier', label: 'Tier', render: (r) => <TierBadge tier={r.tier} /> },
    { key: 'match_wr', label: 'Match WR', align: 'right', render: (r) => pct(r.match_wr) },
    { key: 'wr_ci', label: '95% Wilson', align: 'right', value: (r) => r.wr_lo, render: (r) => `${pct(r.wr_lo)}–${pct(r.wr_hi)}` },
    { key: 'record', label: 'W-L-D', align: 'right', value: (r) => r.wins, render: (r) => record(r.wins, r.losses, r.draws) },
  ]
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Decks" value={data.total_decks.toLocaleString()} hint={`${data.tournaments} tournaments`} />
        <Stat label="Decklists with cards" value={data.decks_with_lists.toLocaleString()} hint={data.decks_with_lists === 0 ? 'Card views need decklists' : `${pct(data.decks_with_lists / Math.max(1, data.total_decks), 0)} of decks`} />
        <Stat label="Field Top-8 rate" value={pct(data.field_top8_rate)} hint="Baseline for conversion multipliers" />
        <Stat label="Legends ≥ min decks" value={rows.length} hint={`of ${data.legends.length} played`} />
      </div>
      {rows.length === 0 ? <Empty>No legends meet the minimum deck count for this window.</Empty> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Meta share" sub="Top 20 legends by deck count. Click a bar to open the Legend explorer.">
            <Chart option={option} height={480} dimmed={isFetching} onClick={(p) => go({ tab: 'explorer', legend: [...top].reverse()[p.dataIndex]?.legend })} />
          </Panel>
          <Panel title="Match win rate with 95% Wilson interval" sub="Dot = match WR (draws count as half), whiskers = Wilson score interval.">
            <Chart option={wrOption} height={480} dimmed={isFetching} />
          </Panel>
        </div>
      )}
      <Panel title="Legend table" sub={`Legends below ${filters.min_decks} decks are hidden. Click a row to open its decklists.`}>
        <DataTable rows={rows} columns={cols} rowKey={(r) => r.legend} initialSort={{ key: 'decks', desc: true }}
          search={(r) => r.legend} onRowClick={(r) => go({ tab: 'decks', legend: r.legend })} />
        <p className="mt-2 text-xs text-muted">{num(data.legends.length - rows.length)} legends hidden by the minimum sample filter.</p>
      </Panel>
    </div>
  )
}
