import { useEffect, useMemo, useState } from 'react'
import { useApi } from '../api/client'
import type { AuditResp, CardRow, DomainLeader, ExplorerResp, Meta } from '../api/types'
import { Chart } from '../components/Chart'
import { DataTable, type Column } from '../components/DataTable'
import { BannedBadge, DomainDots, Empty, ErrorBox, LegendAvatar, Loading, Panel, Segmented, Stat, Tabs, TierBadge } from '../components/ui'
import { groupedBars } from '../lib/charts'
import { esc, num, pct, pct100, xm } from '../lib/format'
import { useFilters } from '../lib/filters'
import { TypeFilter, useTypeFiltered } from '../components/TypeFilter'
import { C, DOMAIN_COLORS, baseAxis, tierColor, tooltipBase } from '../lib/theme'

export function cardColumns(opts: { zone?: boolean; banned: boolean }): Column<CardRow>[] {
  const cols: Column<CardRow>[] = [
    { key: 'card', label: 'Card', render: (r) => <span className="font-medium">{r.card}{opts.banned && r.is_banned && <BannedBadge />}</span> },
  ]
  if (opts.zone) cols.push({ key: 'zone', label: 'Zone' })
  cols.push(
    { key: 'card_type', label: 'Type' },
    { key: 'domain_label', label: 'Domain', render: (r) => <DomainDots domains={r.domain_label} /> },
    { key: 'energy_cost', label: 'Cost', align: 'right', render: (r) => num(r.energy_cost) },
    { key: 'decks_playing', label: 'Decks', align: 'right' },
    { key: 'inclusion_pct', label: 'Inclusion', align: 'right', render: (r) => pct100(r.inclusion_pct) },
    { key: 'top8_decks', label: 'Top-8', align: 'right' },
    { key: 'conv_x', label: 'Conv. x', align: 'right', render: (r) => xm(r.conv_x) },
    { key: 'tier', label: 'Tier', render: (r) => <TierBadge tier={r.tier} />, value: (r) => r.conv_x },
    { key: 'match_wr_pct', label: 'Match WR', align: 'right', render: (r) => pct100(r.match_wr_pct) },
    { key: 'avg_qty', label: 'Avg copies', align: 'right', render: (r) => num(r.avg_qty, 2) },
  )
  return cols
}

export function Explorer({ meta }: { meta: Meta }) {
  const { filters, nav, go } = useFilters()
  const [legend, setLegend] = useState<string | undefined>(nav.legend)
  const [domain, setDomain] = useState<string | undefined>()
  const [sub, setSub] = useState('curve')
  const [curveZones, setCurveZones] = useState<'main' | 'main_sb'>('main')
  useEffect(() => { if (nav.legend) setLegend(nav.legend) }, [nav.legend])

  const legends = meta.legends.filter((l) => !domain || domain === 'Colorless' || l.domains.includes(domain))
  const { data, error, isLoading, isFetching } = useApi<ExplorerResp>('explorer', filters, {
    legend, domain, curve_zones: curveZones === 'main' ? ['main'] : ['main', 'sideboard'],
  })

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-end gap-4">
        {legend && <LegendAvatar legend={legend} domains={meta.legends.find((l) => l.legend === legend)?.domains} size={44} />}
        <label className="flex flex-col gap-1.5"><span className="label">Legend</span>
          <select className="ctl w-72" value={legend ?? ''} onChange={(e) => setLegend(e.target.value || undefined)}>
            <option value="">Whole field (all legends)</option>
            {legends.map((l) => <option key={l.legend} value={l.legend}>{l.legend} ({l.decks})</option>)}
          </select>
        </label>
        <div className="flex flex-col gap-1"><span className="label">Domain</span>
          <div className="flex flex-wrap gap-1">
            <button className={`chip ${!domain ? 'chip-on' : 'chip-off'}`} onClick={() => setDomain(undefined)}>All</button>
            {meta.domains.map((d) => (
              <button key={d} onClick={() => setDomain(domain === d ? undefined : d)}
                className={`chip ${domain === d ? 'chip-on' : 'chip-off'}`}>
                <span className="h-2 w-2 rounded-full" style={{ background: DOMAIN_COLORS[d] }} />{d}
              </button>
            ))}
          </div>
        </div>
        {legend && <button className="btn-primary" onClick={() => go({ tab: 'decks', legend })}>Open {legend.split(',')[0]} decklists →</button>}
      </div>
      <Tabs value={sub} onChange={setSub} tabs={[
        { id: 'curve', label: 'Energy curve & composition' }, { id: 'conv', label: 'Normalized conversion' },
        { id: 'leaders', label: 'Domain leaders' }, { id: 'audit', label: 'Data audit' },
      ]} />
      {sub === 'audit' ? <Audit /> : sub === 'leaders' ? <Leaders domain={domain} /> : error ? <ErrorBox error={error} /> : isLoading || !data ? <Loading /> :
        data.baseline.decks === 0 ? <Empty>No decklists in this window. Card-level data exists only where decklists were scraped (Set 5 Post-Ban in the current export).</Empty> : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Decklists in scope" value={data.baseline.decks} hint={legend ?? 'Whole field'} />
              <Stat label="Top-8 lists" value={data.baseline.top8} />
              <Stat label={data.baseline.label} value={pct(data.baseline.rate)} hint="Baseline for card conv_x" />
              <Stat label="Legend conv_x vs field" value={data.baseline.legend_conv_x === null ? '–' : xm(data.baseline.legend_conv_x)} hint={`Field ${pct(data.baseline.field_rate)}`} />
            </div>
            {sub === 'curve' ? <Curve data={data} dimmed={isFetching} curveZones={curveZones} setCurveZones={setCurveZones} /> : <Conversion data={data} dimmed={isFetching} />}
          </>
        )}
    </div>
  )
}

function Curve({ data, dimmed, curveZones, setCurveZones }: { data: ExplorerResp; dimmed: boolean; curveZones: 'main' | 'main_sb'; setCurveZones: (v: 'main' | 'main_sb') => void }) {
  const two = (b: ExplorerResp['energy_curve']) => [
    { name: 'Top-8', data: b.map((x) => x.top8), color: C.s1 },
    { name: 'Non-Top-8', data: b.map((x) => x.non_top8), color: C.rest },
  ]
  const curve = useMemo(() => groupedBars(data.energy_curve.map((b) => b.bucket), two(data.energy_curve), { yName: 'avg copies / deck' }), [data])
  const zones = useMemo(() => groupedBars(data.zones.map((b) => b.bucket.replace('chosen_champion', 'champion')), two(data.zones), { yName: 'avg copies' }), [data])
  const types = useMemo(() => groupedBars(data.types.map((b) => b.bucket), two(data.types), { yName: 'avg copies' }), [data])
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel className="lg:col-span-2" title="Energy curve: Top-8 vs Non-Top-8" sub="Average copies per deck in each energy-cost bucket (Units, Spells, Gear). Hover a bucket for exact values."
        right={<Segmented value={curveZones} onChange={setCurveZones} options={[{ value: 'main', label: 'Main deck' }, { value: 'main_sb', label: 'Main + sideboard' }]} />}>
        <Chart option={curve} height={300} dimmed={dimmed} />
      </Panel>
      <Panel title="Main deck vs sideboard / battlefield" sub="Average copies per deck by zone"><Chart option={zones} height={260} dimmed={dimmed} /></Panel>
      <Panel title="Card types" sub="Average copies per deck: Units, Spells, Gear"><Chart option={types} height={260} dimmed={dimmed} /></Panel>
    </div>
  )
}

function Conversion({ data, dimmed }: { data: ExplorerResp; dimmed: boolean }) {
  const { filters, go } = useFilters()
  const [zone, setZone] = useState<'all' | 'main' | 'sideboard' | 'battlefield'>('all')
  const zoneRows = useMemo(() => data.cards.filter((c) => zone === 'all' || c.zone === zone), [data, zone])
  const rows = useTypeFiltered(zoneRows)
  const scatter = useMemo(() => ({
    grid: { left: 50, right: 90, top: 20, bottom: 40 },
    tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: { data: { r: CardRow } }) => { const r = p.data.r; return `<b>${esc(r.card)}</b> <span style="color:#9c9c9c">(${esc(r.zone)})</span><br/>Conv. <b>${xm(r.conv_x)}</b> · ${esc(r.tier)}<br/>Inclusion ${pct100(r.inclusion_pct)} · ${r.decks_playing} decks · ${r.top8_decks} Top-8<br/>Match WR ${pct100(r.match_wr_pct)} · avg ${num(r.avg_qty, 2)} copies` } },
    xAxis: { type: 'log', name: 'Inclusion % (log)', nameLocation: 'middle', nameGap: 26, min: (v: { min: number }) => Math.pow(10, Math.floor(Math.log10(Math.max(v.min, 0.1)))), max: 100, ...baseAxis },
    yAxis: { type: 'value', name: 'conv_x', ...baseAxis },
    series: [{
      type: 'scatter', symbolSize: 9,
      data: rows.filter((r) => r.conv_x !== null).map((r) => ({ value: [Math.max(r.inclusion_pct, 0.1), r.conv_x], r, itemStyle: { color: tierColor(r.tier), borderColor: C.surface, borderWidth: 1.5, opacity: 0.9 } })),
      markLine: { silent: true, symbol: 'none', lineStyle: { color: C.axis, type: 'dashed' }, label: { color: C.muted, fontSize: 10, formatter: '{b}' },
        data: [{ yAxis: 1.2, name: 'Strong 1.20x' }, { yAxis: 1.0, name: 'Baseline' }, { yAxis: 0.8, name: 'Weak < 0.80x' }] },
    }],
  }), [rows])
  const counts = { Strong: rows.filter((r) => r.tier === 'Strong').length, Average: rows.filter((r) => r.tier === 'Average').length, Weak: rows.filter((r) => r.tier === 'Weak').length }
  return (
    <div className="space-y-4">
      <Panel title="Normalized Top-8 conversion" sub={`conv_x = card Top-8 rate / ${data.baseline.label} (${pct(data.baseline.rate)}). Strong ≥ 1.20x, Average 0.80–1.19x, Weak < 0.80x. Click a point to see matching decklists.`}
        right={<Segmented value={zone} onChange={setZone} options={[{ value: 'all', label: 'All zones' }, { value: 'main', label: 'Main' }, { value: 'sideboard', label: 'Sideboard' }, { value: 'battlefield', label: 'Battlefield' }]} />}>
        <div className="mb-3"><TypeFilter rows={zoneRows} /></div>
        <div className="mb-2 flex gap-4 text-xs">
          {(['Strong', 'Average', 'Weak'] as const).map((t) => <span key={t} className="inline-flex items-center gap-1"><TierBadge tier={t} /><span className="num text-muted">{counts[t]}</span></span>)}
        </div>
        <Chart option={scatter} height={360} dimmed={dimmed} onClick={(p) => go({ tab: 'decks', legend: data.legend ?? undefined, card: (p.data as { r: CardRow }).r.card })} />
      </Panel>
      <Panel title="Card conversion table" sub={`Cards with ≥ ${filters.min_decks} decks playing. Click a row for matching decklists.`}>
        <DataTable rows={rows} columns={cardColumns({ zone: true, banned: filters.banned !== 'include' })} rowKey={(r) => `${r.card}|${r.zone}`}
          initialSort={{ key: 'decks_playing', desc: true }} search={(r) => `${r.card} ${r.card_type} ${r.domain_label}`}
          highlight={(r) => filters.banned === 'flag' && r.is_banned}
          onRowClick={(r) => go({ tab: 'decks', legend: data.legend ?? undefined, card: r.card })} />
      </Panel>
    </div>
  )
}

function Leaders({ domain }: { domain?: string }) {
  const { filters, go } = useFilters()
  const [n, setN] = useState(5)
  const { data, error, isLoading } = useApi<DomainLeader[]>('domain-leaders', filters, { per_domain: n })
  const { cardTypes } = useFilters()
  const typeFilter = (xs: DomainLeader[]) => (cardTypes.length ? xs.filter((r) => cardTypes.includes(r.card_type ?? 'Unknown')) : xs)
  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading />
  const domRows = data.filter((r) => !domain || r.domain_label.split('/').includes(domain))
  const rows = typeFilter(domRows)
  const cols: Column<DomainLeader>[] = [
    { key: 'domain_label', label: 'Domain', render: (r) => <DomainDots domains={r.domain_label} /> },
    { key: 'rank_in_domain', label: '#', align: 'right' },
    { key: 'card', label: 'Card', render: (r) => <span className="font-medium">{r.card}</span> },
    { key: 'zone', label: 'Zone' }, { key: 'card_type', label: 'Type' },
    { key: 'inclusion_pct', label: 'Inclusion', align: 'right', render: (r) => pct100(r.inclusion_pct) },
    { key: 'decks_playing', label: 'Decks', align: 'right' },
    { key: 'conv_x', label: 'Conv. x', align: 'right', render: (r) => xm(r.conv_x) },
    { key: 'tier', label: 'Tier', render: (r) => <TierBadge tier={r.tier} />, value: (r) => r.conv_x },
    { key: 'match_wr_pct', label: 'Match WR', align: 'right', render: (r) => pct100(r.match_wr_pct) },
    { key: 'avg_qty', label: 'Avg qty', align: 'right', render: (r) => num(r.avg_qty, 2) },
  ]
  return (
    <Panel title="Top cards per domain" sub="Same method as top_domain_cards_set5_postban.csv, recomputed for the active filters (field baseline)."
      right={<div className="flex flex-wrap items-center gap-4"><TypeFilter rows={domRows} /><label className="text-xs text-muted">Per domain <select className="ctl ml-1" value={n} onChange={(e) => setN(Number(e.target.value))}>{[3, 5, 10, 20].map((x) => <option key={x}>{x}</option>)}</select></label></div>}>
      <DataTable rows={rows} columns={cols} rowKey={(r) => `${r.domain_label}|${r.card}|${r.zone}`} initialSort={{ key: 'domain_label' }} search={(r) => `${r.card} ${r.domain_label}`} pageSize={50}
        onRowClick={(r) => go({ tab: 'decks', card: r.card })} />
    </Panel>
  )
}

function Audit() {
  const { filters } = useFilters()
  const { data, error, isLoading } = useApi<AuditResp>('audit', filters)
  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading />
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Unique-name match rate" value={pct(data.unique_match_rate, 2)} hint={`${data.unique_matched} / ${data.unique_names} names`} />
        <Stat label="Row match rate" value={pct(data.row_match_rate, 2)} hint="deck_cards rows joined to catalog" />
        <Stat label="Copy-weighted match rate" value={pct(data.copy_match_rate, 2)} />
        <Stat label="Catalog" value={data.catalog_cards.toLocaleString()} hint={data.catalog_source} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="How names were matched">
          <table className="w-full text-sm"><tbody>
            {Object.entries(data.by_method).map(([k, v]) => <tr key={k}><td className="td">{k}</td><td className="td text-right num">{v}</td></tr>)}
            <tr><td className="td">Legends without catalog match</td><td className="td text-right num">{data.legends_unmatched.length} / {data.legends_total}</td></tr>
            <tr><td className="td">Played cards missing an energy cost</td><td className="td text-right num">{data.cards_missing_cost_in_use.length}</td></tr>
            <tr><td className="td">Matchup aggregate rows (latest scrape)</td><td className="td text-right num">{data.matchup_rows}</td></tr>
            <tr><td className="td">Per-match rows</td><td className="td text-right num">{data.match_rows}</td></tr>
          </tbody></table>
          <p className="mt-2 text-xs text-muted">Source: {data.source}</p>
        </Panel>
        <Panel title="Coverage by era">
          <table className="w-full text-sm"><thead><tr><th className="th">Era</th><th className="th text-right">Tournaments</th><th className="th text-right">Decks</th><th className="th text-right">With lists</th><th className="th text-right">Banned lists</th></tr></thead>
            <tbody>{data.eras.map((e) => <tr key={e.era}><td className="td">{e.era}</td><td className="td text-right num">{e.tournaments}</td><td className="td text-right num">{e.decks}</td><td className="td text-right num">{e.with_lists}</td><td className="td text-right num">{e.banned_decks}</td></tr>)}</tbody></table>
        </Panel>
        <Panel title="Events left out of win rates" sub="These events publish wins but no losses or draws, which would inflate every win rate. Their decks still count for meta share, Top-8 conversion and card inclusion." className="lg:col-span-2">
          {!data.wins_only_events?.length ? <Empty>Every event reports full records.</Empty> :
            <table className="w-full text-sm"><thead><tr><th className="th">Event</th><th className="th">Era</th><th className="th">Region</th><th className="th text-right">Decks</th><th className="th text-right">Wins listed</th></tr></thead>
              <tbody>{data.wins_only_events.map((e) => <tr key={e.event_name}><td className="td">{e.event_name}</td><td className="td">{e.era}</td><td className="td">{e.region ?? '–'}</td><td className="td text-right num">{e.decks}</td><td className="td text-right num">{e.wins}</td></tr>)}</tbody></table>}
        </Panel>
        <Panel title="Normalized / aliased names" sub="Raw scraped name → canonical catalog name">
          {data.renamed.length === 0 ? <Empty>All names matched exactly.</Empty> :
            <table className="w-full text-sm"><tbody>{data.renamed.map((r) => <tr key={r.raw_name}><td className="td">{r.raw_name}</td><td className="td">→ {r.canonical}</td><td className="td text-muted">{r.method}</td></tr>)}</tbody></table>}
        </Panel>
        <Panel title="Unmatched cards" sub="deck_cards names with no catalog match">
          {data.unmatched.length === 0 ? <Empty>None. Every played card joined to the catalog.</Empty> :
            <table className="w-full text-sm"><tbody>{data.unmatched.map((r) => <tr key={r.card_raw + r.zone}><td className="td">{r.card_raw}</td><td className="td">{r.zone}</td><td className="td text-right num">{r.rows}</td></tr>)}</tbody></table>}
        </Panel>
      </div>
    </div>
  )
}
