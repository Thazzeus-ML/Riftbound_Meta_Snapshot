import { useMemo } from 'react'
import { useApi } from '../api/client'
import type { ShiftResp, ShiftRow, Top8Mode } from '../api/types'
import { Chart } from '../components/Chart'
import { DataTable, type Column } from '../components/DataTable'
import { DomainDots, ErrorBox, LegendName, Loading, Panel, Segmented, Stat } from '../components/ui'
import { esc, pct, shortLegend, signed, xm } from '../lib/format'
import { useFilters } from '../lib/filters'
import { C, baseAxis, legendBase, tooltipBase } from '../lib/theme'

function diverging(rows: ShiftRow[], val: (r: ShiftRow) => number | null, fmt: (v: number) => string, tip: (r: ShiftRow) => string) {
  // Largest 24 movers by absolute delta, so labels stay legible; the table has every legend.
  const rr = rows.filter((r) => val(r) !== null)
    .sort((a, b) => Math.abs(val(b) as number) - Math.abs(val(a) as number)).slice(0, 24)
    .sort((a, b) => (val(a) as number) - (val(b) as number))
  return {
    grid: { left: 120, right: 50, top: 10, bottom: 28 },
    tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: { dataIndex: number }) => tip(rr[p.dataIndex]) },
    xAxis: { type: 'value', ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: fmt } },
    yAxis: { type: 'category', data: rr.map((r) => shortLegend(r.legend)), ...baseAxis, splitLine: { show: false } },
    series: [{
      type: 'bar', barMaxWidth: 12,
      data: rr.map((r) => { const v = val(r) as number; return { value: v, itemStyle: { color: v >= 0 ? C.divPos : C.divNeg, borderRadius: v >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] } } }),
      label: { show: true, position: 'right', color: C.muted, fontSize: 10, formatter: (p: { value: number }) => fmt(p.value) },
      markLine: { silent: true, symbol: 'none', data: [{ xAxis: 0 }], lineStyle: { color: C.axis }, label: { show: false } },
    }],
  }
}

export function Shift() {
  const { filters, setFilters } = useFilters()
  const { data, error, isLoading, isFetching } = useApi<ShiftResp>('shift', filters)
  const rows = data?.legends ?? []
  const tip = (r: ShiftRow) => r ? `<b>${esc(r.legend)}</b><br/>Meta share ${pct(r.pre_share)} → <b>${pct(r.post_share)}</b> (${signed(r.share_delta_pp, 2, ' pp')})<br/>Conv. ${xm(r.pre_conv_x)} → <b>${xm(r.post_conv_x)}</b> (${signed(r.conv_x_delta)})<br/>Decks ${r.pre_decks} → ${r.post_decks} · Top-8 ${r.pre_top8} → ${r.post_top8}${r.reliable ? '' : '<br/><span style="color:#fbb315">Below min decks in one window</span>'}` : ''
  const share = useMemo(() => diverging(rows, (r) => r.share_delta_pp, (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`, tip), [rows])
  const conv = useMemo(() => diverging(rows.filter((r) => r.reliable), (r) => r.conv_x_delta, (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}x`, tip), [rows])
  const side = useMemo(() => {
    const rr = [...rows].sort((a, b) => Math.max(a.pre_share, a.post_share) - Math.max(b.pre_share, b.post_share)).slice(-20)
    return {
      grid: { left: 120, right: 16, top: 28, bottom: 28 },
      legend: { ...legendBase, data: ['Pre-Ban', 'Post-Ban'] },
      tooltip: { ...tooltipBase, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.04)' } }, formatter: (ps: { dataIndex: number }[]) => tip(rr[ps[0]?.dataIndex]) },
      xAxis: { type: 'value', ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${(v * 100).toFixed(0)}%` } },
      yAxis: { type: 'category', data: rr.map((r) => shortLegend(r.legend)), ...baseAxis, splitLine: { show: false } },
      series: [
        { type: 'bar', name: 'Pre-Ban', data: rr.map((r) => r.pre_share), barMaxWidth: 9, barGap: '20%', itemStyle: { color: C.rest, borderRadius: [0, 4, 4, 0] } },
        { type: 'bar', name: 'Post-Ban', data: rr.map((r) => r.post_share), barMaxWidth: 9, itemStyle: { color: C.s1, borderRadius: [0, 4, 4, 0] } },
      ],
    }
  }, [rows])

  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading what="era comparison" />
  const cols: Column<ShiftRow>[] = [
    { key: 'legend', label: 'Legend', render: (r) => <span className="inline-flex items-center gap-1"><LegendName legend={r.legend} domains={r.domains} />{!r.reliable && <span className="ml-1 text-warn" title="Below min decks in one window">⚠</span>}</span> },
    { key: 'domains', label: 'Domains', value: (r) => r.domains.join('/'), render: (r) => <DomainDots domains={r.domains} /> },
    { key: 'pre_decks', label: 'Pre decks', align: 'right' },
    { key: 'post_decks', label: 'Post decks', align: 'right' },
    { key: 'pre_share', label: 'Pre share', align: 'right', render: (r) => pct(r.pre_share) },
    { key: 'post_share', label: 'Post share', align: 'right', render: (r) => pct(r.post_share) },
    { key: 'share_delta_pp', label: 'Δ share', align: 'right', render: (r) => signed(r.share_delta_pp, 2, ' pp') },
    { key: 'pre_conv_x', label: 'Pre conv', align: 'right', render: (r) => xm(r.pre_conv_x) },
    { key: 'post_conv_x', label: 'Post conv', align: 'right', render: (r) => xm(r.post_conv_x) },
    { key: 'conv_x_delta', label: 'Δ conv_x', align: 'right', render: (r) => signed(r.conv_x_delta) },
    { key: 'pre_wr', label: 'Pre WR', align: 'right', render: (r) => pct(r.pre_wr) },
    { key: 'post_wr', label: 'Post WR', align: 'right', render: (r) => pct(r.post_wr) },
  ]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid flex-1 grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Pre-Ban decks" value={data.pre.decks.toLocaleString()} hint={`Field Top-8 ${pct(data.pre.field_top8_rate)}`} />
          <Stat label="Post-Ban decks" value={data.post.decks.toLocaleString()} hint={`Field Top-8 ${pct(data.post.field_top8_rate)}`} />
          <Stat label="Legends compared" value={rows.length} hint={`≥ ${filters.min_decks} decks in at least one window`} />
          <Stat label="Reliable both sides" value={rows.filter((r) => r.reliable).length} hint="conv_x delta shown only for these" />
        </div>
        <div className="panel flex flex-col gap-1 py-3">
          <span className="label">Top-8 fallback</span>
          <Segmented<Top8Mode> value={filters.top8} onChange={(top8) => setFilters({ top8 })} options={[{ value: 'cut', label: 'made_top_cut == 1' }, { value: 'cut_or_rank', label: 'OR final_rank ≤ 8' }]} />
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Meta share, Pre vs Post" sub="Top 20 legends by peak share"><Chart option={side} height={560} dimmed={isFetching} /></Panel>
        <Panel title="Meta share delta (pp)" sub="Post-Ban minus Pre-Ban, 24 largest movers. Blue = gained share, red = lost."><Chart option={share} height={560} dimmed={isFetching} /></Panel>
        <Panel title="Normalized Top-8 conversion delta (conv_x)" sub={`Legend Top-8 rate / field Top-8 rate, Post minus Pre. 24 largest movers with ≥ ${filters.min_decks} decks in both windows.`}><Chart option={conv} height={560} dimmed={isFetching} /></Panel>
      </div>
      <Panel title="Shift table">
        <DataTable rows={rows} columns={cols} rowKey={(r) => r.legend} initialSort={{ key: 'share_delta_pp', desc: true }} search={(r) => r.legend} />
      </Panel>
    </div>
  )
}
