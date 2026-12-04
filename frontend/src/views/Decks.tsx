import { useEffect, useState } from 'react'
import { useApi } from '../api/client'
import type { DeckDetail, DeckRow, DecksResp, Meta } from '../api/types'
import { BannedBadge, DomainDots, Empty, ErrorBox, LegendAvatar, LegendName, Loading, Panel, Stat } from '../components/ui'
import { num, pct, record } from '../lib/format'
import { DOMAIN_COLORS } from '../lib/theme'
import { useFilters } from '../lib/filters'

const PAGE = 50
const LEGAL: Record<string, [string, string]> = { legal: ['●', '#0aac23'], banned: ['✕', '#dc3c3d'], unknown: ['?', '#9c9c9c'] }

export function Decks({ meta }: { meta: Meta }) {
  const { filters, nav } = useFilters()
  const [legend, setLegend] = useState<string | undefined>(nav.legend)
  const [card, setCard] = useState<string>(nav.card ?? '')
  const [cardDraft, setCardDraft] = useState<string>(nav.card ?? '')
  const [top8Only, setTop8Only] = useState(false)
  const [legality, setLegality] = useState<string>('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('date')
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => { setLegend(nav.legend); setCard(nav.card ?? ''); setCardDraft(nav.card ?? ''); setPage(0) }, [nav])
  useEffect(() => { const t = setTimeout(() => { setCard(cardDraft); setPage(0) }, 300); return () => clearTimeout(t) }, [cardDraft])

  const legendDomains = new Map(meta.legends.map((l) => [l.legend, l.domains]))
  const { data, error, isLoading, isFetching } = useApi<DecksResp>('decks', filters, {
    legend, card: card || undefined, top8_only: top8Only, legality: legality || undefined, q: q || undefined, sort, limit: PAGE, offset: page * PAGE,
  })

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1"><span className="label">Legend</span>
          <select className="ctl w-64" value={legend ?? ''} onChange={(e) => { setLegend(e.target.value || undefined); setPage(0) }}>
            <option value="">All legends</option>
            {meta.legends.map((l) => <option key={l.legend} value={l.legend}>{l.legend}</option>)}
          </select></label>
        <label className="flex flex-col gap-1"><span className="label">Contains card</span>
          <input className="ctl w-56" list="card-names" value={cardDraft} onChange={(e) => setCardDraft(e.target.value)} placeholder="Any card" />
          <datalist id="card-names">{[...new Set(meta.card_names.map((c) => (filters.normalize ? c.canonical : c.raw_name)))].map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className="flex flex-col gap-1"><span className="label">Legality</span>
          <select className="ctl" value={legality} onChange={(e) => { setLegality(e.target.value); setPage(0) }}>
            <option value="">Any</option><option value="legal">Legal post-ban</option><option value="banned">Contains banned card</option><option value="unknown">Unknown (no list)</option>
          </select></label>
        <label className="flex flex-col gap-1"><span className="label">Player / event</span>
          <input className="ctl w-48" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} placeholder="Search" /></label>
        <label className="flex flex-col gap-1"><span className="label">Sort</span>
          <select className="ctl" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="date">Newest</option><option value="rank">Best placement</option><option value="wins">Most wins</option><option value="event">Event</option>
          </select></label>
        <label className="flex items-center gap-2 pb-1 text-sm"><input type="checkbox" className="accent-accent" checked={top8Only} onChange={(e) => { setTop8Only(e.target.checked); setPage(0) }} />Top-8 only</label>
        {(legend || card) && <button className="btn" onClick={() => { setLegend(undefined); setCardDraft(''); setCard('') }}>Clear</button>}
      </div>
      {error ? <ErrorBox error={error} /> : isLoading || !data ? <Loading what="decklists" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Stat label="Matching decks" value={data.summary.decks.toLocaleString()} hint={`${data.summary.with_lists} with lists`} />
            <Stat label="Top-8 finishes" value={data.summary.top8} hint={pct(data.summary.top8 / Math.max(1, data.summary.decks))} />
            <Stat label="Match record" value={record(data.summary.wins, data.summary.losses, data.summary.draws)} />
            <Stat label="Match WR" value={pct(data.summary.match_wr)} hint={data.summary.wins_only_decks ? `Skips ${data.summary.wins_only_decks} decks from wins-only events` : undefined} />
            <Stat label="Filter" value={<span className="text-sm">{[legend, card && `+ ${card}`].filter(Boolean).join(' ') || 'All decks'}</span>} />
          </div>
          <Panel title="Tournament decklists" sub="Click a row with a list to open it." right={<span className="text-xs text-muted">{isFetching ? 'updating…' : ''}</span>}>
            {data.decks.length === 0 ? <Empty>No decks match.</Empty> : (
              <div className="overflow-auto rounded-xl border border-white/[0.06] bg-black/10">
                <table className="w-full border-collapse text-sm">
                  <thead className="bg-[#161920]"><tr>{['Date', 'Event', 'Player', 'Legend', 'Place', 'W-L-D', 'Top-8', 'Legality', 'List'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                  <tbody>
                    {data.decks.map((d: DeckRow) => (
                      <tr key={d.deck_id} className={`transition-colors hover:bg-accent/[0.06] ${d.has_list ? 'cursor-pointer' : ''} ${open === d.deck_id ? 'bg-accent/10' : ''}`} onClick={() => d.has_list && setOpen(d.deck_id)}>
                        <td className="td num">{d.date}</td>
                        <td className="td max-w-[280px] truncate" title={d.event_name}>{d.event_name}{d.region ? <span className="ml-1 text-xs text-muted">{d.region}</span> : null}</td>
                        <td className="td">{d.player_name}</td>
                        <td className="td"><LegendName legend={d.legend_name} domains={legendDomains.get(d.legend_name)} /></td>
                        <td className="td num text-right">{num(d.final_rank)}{d.player_count ? <span className="text-xs text-muted"> / {d.player_count}</span> : null}</td>
                        <td className="td num text-right">{record(d.wins, d.losses, d.draws)}</td>
                        <td className="td">{d.is_top8 ? <span className="rounded-full bg-gold/15 px-2 py-0.5 text-[11px] font-semibold text-gold ring-1 ring-inset ring-gold/30">Top-8</span> : ''}</td>
                        <td className="td text-xs"><span style={{ color: LEGAL[d.legality][1] }}>{LEGAL[d.legality][0]}</span> {d.legality}{d.banned_cards.length ? `: ${d.banned_cards.join(', ')}` : ''}</td>
                        <td className="td text-xs">{d.has_list ? <span className="text-accent">View →</span> : <span className="text-muted">–</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-2 flex items-center justify-end gap-2 text-xs text-muted">
              <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Prev</button>
              <span className="num">{page + 1} / {Math.max(1, Math.ceil(data.total / PAGE))}</span>
              <button className="btn" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </Panel>
        </>
      )}
      {open !== null && <DeckDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

const ZONE_ORDER = ['chosen_champion', 'main', 'sideboard', 'battlefield', 'rune']
const ZONE_LABEL: Record<string, string> = { chosen_champion: 'Chosen champion', main: 'Main deck', sideboard: 'Sideboard', battlefield: 'Battlefields', rune: 'Runes' }

function DeckDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { filters } = useFilters()
  const { data, error, isLoading } = useApi<DeckDetail>(`decks/${id}`, filters)
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [onClose])
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[2px]" onClick={onClose}>
      <aside className="h-full w-full max-w-xl animate-fadein overflow-y-auto border-l border-white/10 bg-[#111318]/95 p-6 shadow-2xl backdrop-blur" onClick={(e) => e.stopPropagation()}>
        <button className="btn float-right" onClick={onClose}>Close</button>
        {error ? <ErrorBox error={error} /> : isLoading || !data ? <Loading what="decklist" /> : (
          <>
            <div className="flex items-center gap-3">
              <LegendAvatar legend={data.legend_name} domains={data.domains} size={48} />
              <div>
                <h3 className="text-lg font-bold tracking-tight">{data.legend_name}</h3>
                <div className="mt-1"><DomainDots domains={data.domains} /></div>
              </div>
            </div>
            <p className="mt-3 text-sm text-muted">{data.player_name} · {data.event_name} · {data.date}</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[['Place', num(data.final_rank)], ['Record', record(data.wins, data.losses, data.draws)], ['Legality', data.legality]].map(([k, v]) => (
                <div key={k} className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                  <div className="label">{k}</div>
                  <div className={`mt-0.5 text-base font-semibold num ${k === 'Legality' ? (v === 'legal' ? 'text-[#53c556]' : v === 'banned' ? 'text-[#ff8f8f]' : 'text-muted') : ''}`}>{v}</div>
                </div>
              ))}
            </div>
            {data.is_top8 && <div className="mt-2 inline-flex rounded-full bg-gold/15 px-2.5 py-0.5 text-xs font-semibold text-gold ring-1 ring-inset ring-gold/30">★ Top-8 finish</div>}
            {data.banned_cards.length > 0 && <p className="mt-2 text-sm text-[#ff8f8f]">Banned cards: {data.banned_cards.join(', ')}</p>}
            {data.public_path && <p className="mt-2 break-all text-[11px] text-muted">Source: {data.public_path}</p>}
            {ZONE_ORDER.filter((z) => data.zones[z]).map((z) => {
              const cards = data.zones[z]
              const total = cards.reduce((s, c) => s + c.quantity, 0)
              return (
                <div key={z} className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between border-b border-white/[0.06] pb-1"><span className="label">{ZONE_LABEL[z] ?? z}</span><span className="text-xs font-semibold text-muted num">{total}</span></div>
                  <table className="w-full text-sm"><tbody>
                    {cards.map((c) => (
                      <tr key={c.card_raw} className={c.is_banned && filters.banned !== 'include' ? 'bg-bad/10' : ''}>
                        <td className="w-8 py-1 text-right num font-semibold text-muted">{c.quantity}×</td>
                        <td className="w-5 py-1 pl-2"><span className="block h-2 w-2 rounded-full" style={{ background: DOMAIN_COLORS[(c.domain_label ?? 'Colorless').split('/')[0]] ?? '#9c9c9c' }} title={c.domain_label ?? ''} /></td>
                        <td className="py-1 pl-1">{c.card}{c.card !== c.card_raw && <span className="ml-1 text-xs text-muted">(scraped as “{c.card_raw}”)</span>}{c.is_banned && filters.banned !== 'include' && <BannedBadge />}</td>
                        <td className="py-1 text-xs text-muted">{c.card_type}</td>
                        <td className="w-8 py-1 text-right">{c.energy_cost !== null && <span className="inline-grid h-5 w-5 place-items-center rounded-full bg-accent/15 text-[10px] font-bold text-[#9cc9ff] ring-1 ring-inset ring-accent/40 num" title="Energy cost">{c.energy_cost}</span>}</td>
                      </tr>
                    ))}
                  </tbody></table>
                </div>
              )
            })}
          </>
        )}
      </aside>
    </div>
  )
}
