import { useEffect, useMemo, useState } from 'react'
import type { BannedMode, Era, Meta, Top8Mode } from '../api/types'
import { useFilters } from '../lib/filters'
import { Segmented, Slider } from './ui'

function useDebounced<T>(value: T, ms: number, commit: (v: T) => void) {
  useEffect(() => {
    const t = setTimeout(() => commit(value), ms)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
}

export function FilterBar({ meta }: { meta: Meta }) {
  const { filters, setFilters, go } = useFilters()
  const [minDecks, setMinDecks] = useState(filters.min_decks)
  const [minGames, setMinGames] = useState(filters.min_games)
  useDebounced(minDecks, 250, (v) => v !== filters.min_decks && setFilters({ min_decks: v }))
  useDebounced(minGames, 250, (v) => v !== filters.min_games && setFilters({ min_games: v }))
  const [showBans, setShowBans] = useState(false)

  return (
    <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
      <div className="flex flex-col gap-1">
        <span className="label">Format / ban window</span>
        <Segmented<Era> value={filters.era} onChange={(era) => setFilters({ era })} options={[
          { value: 'post', label: 'Set 5 Post-Ban' }, { value: 'pre', label: 'Set 5 Pre-Ban' },
          { value: 'all_set5', label: 'All Set 5' }, { value: 'custom', label: 'Custom' },
        ]} />
      </div>
      {filters.era === 'custom' && (
        <div className="flex items-end gap-2">
          <label className="flex flex-col gap-1"><span className="label">From</span>
            <input type="date" className="ctl" value={filters.date_from ?? ''} min={meta.date_min ?? undefined} max={meta.date_max ?? undefined}
              onChange={(e) => setFilters({ date_from: e.target.value || undefined })} /></label>
          <label className="flex flex-col gap-1"><span className="label">To</span>
            <input type="date" className="ctl" value={filters.date_to ?? ''} min={meta.date_min ?? undefined} max={meta.date_max ?? undefined}
              onChange={(e) => setFilters({ date_to: e.target.value || undefined })} /></label>
          <div className="flex flex-col gap-1"><span className="label">Formats</span>
            <div className="flex gap-2">
              {meta.formats.map((fmt) => (
                <label key={fmt} className="flex items-center gap-1 text-xs text-muted">
                  <input type="checkbox" className="accent-accent" checked={filters.formats.includes(fmt)}
                    onChange={(e) => setFilters({ formats: e.target.checked ? [...filters.formats, fmt] : filters.formats.filter((x) => x !== fmt) })} />{fmt}
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
      <Slider label="Min decks per legend/card" value={minDecks} min={1} max={100} onChange={setMinDecks} />
      <Slider label="Min games per matchup cell" value={minGames} min={0} max={60} onChange={setMinGames} />
      <div className="flex flex-col gap-1">
        <span className="label">Top-8 definition</span>
        <Segmented<Top8Mode> value={filters.top8} onChange={(top8) => setFilters({ top8 })} options={[
          { value: 'cut', label: 'made_top_cut' }, { value: 'cut_or_rank', label: 'cut OR rank ≤ 8' },
        ]} />
      </div>
      <div className="relative flex flex-col gap-1">
        <span className="label">Nov 23 bans <button className="ml-1 text-accent hover:underline" onClick={() => setShowBans((s) => !s)}>{showBans ? 'hide' : 'list'}</button></span>
        <Segmented<BannedMode> value={filters.banned} onChange={(banned) => setFilters({ banned })} options={[
          { value: 'include', label: 'Include' }, { value: 'flag', label: 'Flag' }, { value: 'exclude', label: 'Exclude' },
        ]} />
        {showBans && (
          <div className="absolute left-0 top-full z-30 mt-2 w-72 rounded-lg border border-white/10 bg-raised p-3 text-xs shadow-xl">
            <div className="label mb-1">Banned cards</div>
            <ul className="mb-2 list-disc pl-4">{meta.banned_cards.map((c) => <li key={c}>{c}</li>)}</ul>
            <div className="label mb-1">Banned battlefields</div>
            <ul className="list-disc pl-4">{meta.banned_battlefields.map((c) => <li key={c}>{c}</li>)}</ul>
            <p className="mt-2 text-muted">Exclude drops decklists containing any of these. Decks without a list (all Pre-Ban decks) are kept and shown as "unknown".</p>
          </div>
        )}
      </div>
      <label className="flex items-center gap-2 pb-1 text-sm">
        <input type="checkbox" className="accent-accent" checked={filters.normalize} onChange={(e) => setFilters({ normalize: e.target.checked })} />
        Canonical card names
      </label>
      <CardLookup meta={meta} onPick={(card) => go({ tab: 'decks', card })} />
    </div>
  )
}

function CardLookup({ meta, onPick }: { meta: Meta; onPick: (c: string) => void }) {
  const [q, setQ] = useState('')
  const { filters } = useFilters()
  const hits = useMemo(() => {
    const k = q.trim().toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+-\s+/g, ', ')
    if (k.length < 2) return []
    const seen = new Set<string>()
    return meta.card_names.filter((c) => (c.raw_name.toLowerCase().includes(k) || c.canonical.toLowerCase().includes(k)))
      .filter((c) => { const key = filters.normalize ? c.canonical : c.raw_name; if (seen.has(key)) return false; seen.add(key); return true })
      .slice(0, 12)
  }, [q, meta.card_names, filters.normalize])
  return (
    <div className="relative flex flex-col gap-1">
      <span className="label">Card lookup</span>
      <input className="ctl w-56" placeholder='e.g. "Yi, Honed"' value={q} onChange={(e) => setQ(e.target.value)} />
      {hits.length > 0 && (
        <div className="absolute right-0 top-full z-30 mt-1 w-80 rounded-lg border border-white/10 bg-raised py-1 text-xs shadow-xl">
          {hits.map((h) => (
            <button key={h.raw_name} className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-white/10"
              onClick={() => { onPick(filters.normalize ? h.canonical : h.raw_name); setQ('') }}>
              <span>{filters.normalize ? h.canonical : h.raw_name}</span>
              {h.raw_name !== h.canonical && <span className="text-muted">{h.raw_name} → {h.canonical} ({h.method})</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
