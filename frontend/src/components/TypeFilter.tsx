import { useMemo } from 'react'
import { useFilters } from '../lib/filters'

const ORDER = ['Unit', 'Spell', 'Gear', 'Battlefield', 'Legend', 'Rune']
const typeOf = (t: string | null | undefined) => t ?? 'Unknown'

/** Rows whose card_type passes the shared type filter (empty selection = all). */
export function useTypeFiltered<T extends { card_type?: string | null }>(rows: T[]) {
  const { cardTypes } = useFilters()
  return useMemo(() => (cardTypes.length ? rows.filter((r) => cardTypes.includes(typeOf(r.card_type))) : rows), [rows, cardTypes])
}

/** Multi-select type chips. Only types present in `rows` are offered; the choice is shared across views. */
export function TypeFilter<T extends { card_type?: string | null }>({ rows, label = 'Type' }: { rows: T[]; label?: string }) {
  const { cardTypes, setCardTypes } = useFilters()
  const present = useMemo(() => {
    const n = new Map<string, number>()
    for (const r of rows) n.set(typeOf(r.card_type), (n.get(typeOf(r.card_type)) ?? 0) + 1)
    return [...n].sort((a, b) => (ORDER.indexOf(a[0]) + 1 || 99) - (ORDER.indexOf(b[0]) + 1 || 99))
  }, [rows])
  const hidden = cardTypes.filter((t) => !present.some(([p]) => p === t))
  const toggle = (t: string) => setCardTypes(cardTypes.includes(t) ? cardTypes.filter((x) => x !== t) : [...cardTypes, t])
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by card type">
      <span className="label mr-1">{label}</span>
      <button className={`chip ${cardTypes.length === 0 ? 'chip-on' : 'chip-off'}`} onClick={() => setCardTypes([])}>All</button>
      {present.map(([t, n]) => (
        <button key={t} className={`chip ${cardTypes.includes(t) ? 'chip-on' : 'chip-off'}`} onClick={() => toggle(t)} aria-pressed={cardTypes.includes(t)}>
          {t}<span className="num text-[10px] opacity-60">{n}</span>
        </button>
      ))}
      {hidden.length > 0 && <span className="text-[11px] text-muted">({hidden.join(', ')} selected, none here)</span>}
    </div>
  )
}
