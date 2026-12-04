import { useMemo, useState } from 'react'
import { useApi } from '../api/client'
import type { SideboardResp, SideboardRow, StapleRow } from '../api/types'
import { Chart } from '../components/Chart'
import { DataTable, type Column } from '../components/DataTable'
import { BannedBadge, DomainDots, Empty, ErrorBox, Loading, Panel, Slider, Tabs, TierBadge } from '../components/ui'
import { esc, num, pct100, shortLegend, xm } from '../lib/format'
import { useFilters } from '../lib/filters'
import { TypeFilter, useTypeFiltered } from '../components/TypeFilter'
import { C, baseAxis, tierColor, tooltipBase } from '../lib/theme'

const legendList = (ls: { legend: string; decks: number }[]) => ls.map((l) => `${shortLegend(l.legend)} (${l.decks})`).join(', ')

export function Tech() {
  const [sub, setSub] = useState('sideboard')
  return (
    <div className="space-y-4">
      <Tabs value={sub} onChange={setSub} tabs={[{ id: 'sideboard', label: 'Sideboard tech (Top-8)' }, { id: 'staples', label: 'Cross-domain staples' }]} />
      {sub === 'sideboard' ? <Sideboard /> : <Staples />}
    </div>
  )
}

function Sideboard() {
  const { filters, go } = useFilters()
  const { data, error, isLoading, isFetching } = useApi<SideboardResp>('sideboard', filters)
  const all = useMemo(() => data?.cards ?? [], [data])
  const cards = useTypeFiltered(all)
  const top = useMemo(() => [...cards].sort((a, b) => b.top8_inclusion_pct - a.top8_inclusion_pct).slice(0, 20).reverse(), [cards])
  const opt = useMemo(() => ({
    grid: { left: 150, right: 50, top: 10, bottom: 28 },
    tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: { dataIndex: number }) => { const r = top[p.dataIndex]; return r ? `<b>${esc(r.card)}</b><br/>In <b>${pct100(r.top8_inclusion_pct)}</b> of Top-8 sideboards (${r.top8_decks})<br/>Avg ${num(r.avg_copies, 2)} copies · ${r.legends} legends<br/>${esc(legendList(r.top_legends))}<br/>Field conv ${xm(r.conv_x)}` : '' } },
    xAxis: { type: 'value', ...baseAxis, axisLabel: { ...baseAxis.axisLabel, formatter: (v: number) => `${v}%` } },
    yAxis: { type: 'category', data: top.map((r) => r.card), ...baseAxis, splitLine: { show: false } },
    series: [{ type: 'bar', data: top.map((r) => r.top8_inclusion_pct), barMaxWidth: 12, itemStyle: { color: C.s1, borderRadius: [0, 4, 4, 0] },
      label: { show: true, position: 'right', color: C.muted, fontSize: 10, formatter: (p: { value: number }) => `${p.value.toFixed(0)}%` } }],
  }), [top])
  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading />
  if (!data.cards.length) return <Empty>No Top-8 sideboards in this window (sideboards exist only where decklists were scraped).</Empty>
  const cols: Column<SideboardRow>[] = [
    { key: 'card', label: 'Card', render: (r) => <span className="font-medium">{r.card}{filters.banned !== 'include' && r.is_banned && <BannedBadge />}</span> },
    { key: 'domain_label', label: 'Domain', render: (r) => <DomainDots domains={r.domain_label} /> },
    { key: 'card_type', label: 'Type' },
    { key: 'top8_inclusion_pct', label: 'Top-8 incl.', align: 'right', render: (r) => pct100(r.top8_inclusion_pct) },
    { key: 'top8_decks', label: 'Top-8 lists', align: 'right' },
    { key: 'avg_copies', label: 'Avg copies', align: 'right', render: (r) => num(r.avg_copies, 2) },
    { key: 'legends', label: 'Legends', align: 'right', title: 'Distinct legends running it in Top-8 sideboards' },
    { key: 'top_legends', label: 'Top legends', value: (r) => r.top_legends[0]?.legend, render: (r) => <span className="text-xs text-muted">{legendList(r.top_legends.slice(0, 3))}</span> },
    { key: 'inclusion_pct', label: 'Field incl.', align: 'right', render: (r) => pct100(r.inclusion_pct) },
    { key: 'conv_x', label: 'Conv. x', align: 'right', render: (r) => xm(r.conv_x) },
    { key: 'tier', label: 'Tier', value: (r) => r.conv_x, render: (r) => <TierBadge tier={r.tier} /> },
  ]
  return (
    <div className="space-y-4">
    <div className="panel py-3"><TypeFilter rows={all} label="Card type" /></div>
    <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
      <Panel title="Most common Top-8 sideboard cards" sub={`Share of ${data.top8_decks} Top-8 lists running the card in the sideboard`}>
        <Chart option={opt} height={560} dimmed={isFetching} onClick={(p) => go({ tab: 'decks', card: top[p.dataIndex]?.card })} />
      </Panel>
      <Panel title="Sideboard tech table" sub={`Cards in ≥ ${filters.min_decks} sideboards across the field. Click a row for decklists.`}>
        <DataTable rows={cards} columns={cols} rowKey={(r) => r.card} initialSort={{ key: 'top8_inclusion_pct', desc: true }}
          search={(r) => `${r.card} ${r.domain_label} ${r.top_legends.map((l) => l.legend).join(' ')}`} onRowClick={(r) => go({ tab: 'decks', card: r.card })} />
      </Panel>
    </div>
    </div>
  )
}

function Staples() {
  const { filters, go } = useFilters()
  const [minLegends, setMinLegends] = useState(3)
  const [minConv, setMinConv] = useState(1.15)
  const [minIncl, setMinIncl] = useState(10)
  const [onlyStaples, setOnlyStaples] = useState(true)
  const { data, error, isLoading, isFetching } = useApi<{ cards: StapleRow[] }>('staples', filters, { min_legends: minLegends, min_conv: minConv, min_inclusion: minIncl })
  const base = useMemo(() => (data?.cards ?? []).filter((r) => !onlyStaples || r.is_staple), [data, onlyStaples])
  const rows = useTypeFiltered(base)
  const opt = useMemo(() => ({
    grid: { left: 50, right: 20, top: 20, bottom: 40 },
    tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: { data: { r: StapleRow } }) => { const r = p.data.r; return `<b>${esc(r.card)}</b><br/>${r.legends} legends · ${r.legend_domains} domains<br/>Inclusion ${pct100(r.inclusion_pct)} · conv <b>${xm(r.conv_x)}</b><br/>${esc(legendList(r.top_legends.slice(0, 4)))}` } },
    xAxis: { type: 'value', name: 'Distinct legends', nameLocation: 'middle', nameGap: 26, ...baseAxis },
    yAxis: { type: 'value', name: 'conv_x', ...baseAxis },
    series: [{ type: 'scatter', data: rows.map((r) => ({ value: [r.legends, r.conv_x], r, symbolSize: Math.max(7, Math.sqrt(r.inclusion_pct) * 4), itemStyle: { color: tierColor(r.tier), borderColor: C.surface, borderWidth: 1.5, opacity: 0.85 } })),
      markLine: { silent: true, symbol: 'none', lineStyle: { color: C.axis, type: 'dashed' }, label: { color: C.muted, fontSize: 10, formatter: '{b}' }, data: [{ yAxis: minConv, name: `${minConv.toFixed(2)}x` }] } }],
  }), [rows, minConv])
  const cols: Column<StapleRow>[] = [
    { key: 'card', label: 'Card', render: (r) => <span className="font-medium">{r.card}{filters.banned !== 'include' && r.is_banned && <BannedBadge />}</span> },
    { key: 'domain_label', label: 'Domain', render: (r) => <DomainDots domains={r.domain_label} /> },
    { key: 'card_type', label: 'Type' },
    { key: 'legends', label: 'Legends', align: 'right' },
    { key: 'legend_domains', label: 'Legend domains', align: 'right' },
    { key: 'decks_playing', label: 'Decks', align: 'right' },
    { key: 'inclusion_pct', label: 'Inclusion', align: 'right', render: (r) => pct100(r.inclusion_pct) },
    { key: 'conv_x', label: 'Conv. x', align: 'right', render: (r) => xm(r.conv_x) },
    { key: 'tier', label: 'Tier', value: (r) => r.conv_x, render: (r) => <TierBadge tier={r.tier} /> },
    { key: 'match_wr_pct', label: 'Match WR', align: 'right', render: (r) => pct100(r.match_wr_pct) },
    { key: 'why', label: 'Why', value: (r) => Number(r.high_conv) * 2 + Number(r.high_inclusion), render: (r) => <span className="text-xs">{[r.high_conv && 'high conversion', r.high_inclusion && 'high inclusion'].filter(Boolean).join(' + ') || '–'}</span> },
    { key: 'top_legends', label: 'Top legends', value: (r) => r.top_legends[0]?.legend, render: (r) => <span className="text-xs text-muted">{legendList(r.top_legends.slice(0, 3))}</span> },
  ]
  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-end gap-6">
        <Slider label="Min distinct legends" value={minLegends} min={1} max={20} onChange={setMinLegends} />
        <Slider label="High conversion ≥" value={minConv} min={0.8} max={2} step={0.05} onChange={setMinConv} suffix="x" />
        <Slider label="High inclusion ≥" value={minIncl} min={1} max={50} onChange={setMinIncl} suffix="%" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-accent" checked={onlyStaples} onChange={(e) => setOnlyStaples(e.target.checked)} />Only cards meeting a staple criterion</label>
        <TypeFilter rows={base} label="Card type" />
      </div>
      {error ? <ErrorBox error={error} /> : isLoading || !data ? <Loading /> : rows.length === 0 ? <Empty>No cards match. Loosen the thresholds.</Empty> : (
        <div className="grid gap-4 xl:grid-cols-[480px_minmax(0,1fr)]">
          <Panel title="Breadth vs conversion" sub="Main deck + sideboard. Point size = inclusion. Click for decklists.">
            <Chart option={opt} height={480} dimmed={isFetching} onClick={(p) => go({ tab: 'decks', card: (p.data as { r: StapleRow }).r.card })} />
          </Panel>
          <Panel title="Cross-domain staples" sub="Cards played by many distinct legends that convert or are widely included">
            <DataTable rows={rows} columns={cols} rowKey={(r) => r.card} initialSort={{ key: 'legends', desc: true }} search={(r) => `${r.card} ${r.domain_label}`}
              onRowClick={(r) => go({ tab: 'decks', card: r.card })} />
          </Panel>
        </div>
      )}
    </div>
  )
}
