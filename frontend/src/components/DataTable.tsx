import { useMemo, useState, type ReactNode } from 'react'
import { IconSearch } from './icons'

export interface Column<T> {
  key: string
  label: string
  render?: (r: T) => ReactNode
  value?: (r: T) => number | string | null | undefined
  align?: 'left' | 'right'
  title?: string
}

/** Sortable, searchable, paginated table. Values are rendered as text (React escapes). */
export function DataTable<T>({ rows, columns, initialSort, search, onRowClick, pageSize = 25, rowKey, highlight, maxHeight }: {
  rows: T[]; columns: Column<T>[]; initialSort?: { key: string; desc?: boolean }; search?: (r: T) => string
  onRowClick?: (r: T) => void; pageSize?: number; rowKey: (r: T) => string | number; highlight?: (r: T) => boolean; maxHeight?: number
}) {
  const [sort, setSort] = useState(initialSort ?? { key: columns[0].key, desc: false })
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const getVal = (c: Column<T>, r: T) => (c.value ? c.value(r) : (r as Record<string, unknown>)[c.key] as number | string | null)

  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort.key) ?? columns[0]
    const ql = q.trim().toLowerCase()
    const f = ql && search ? rows.filter((r) => search(r).toLowerCase().includes(ql)) : rows
    return [...f].sort((a, b) => {
      const va = getVal(col, a), vb = getVal(col, b)
      if (va === vb) return 0
      if (va === null || va === undefined) return 1
      if (vb === null || vb === undefined) return -1
      const r = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))
      return sort.desc ? -r : r
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort, q, columns, search])

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const p = Math.min(page, pages - 1)
  const slice = sorted.slice(p * pageSize, (p + 1) * pageSize)

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        {search ? (
          <div className="relative">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"><IconSearch /></span>
            <input className="ctl w-64 pl-8" placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />
          </div>
        ) : <span />}
        <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-muted num">{sorted.length} rows</span>
      </div>
      <div className="overflow-auto rounded-xl border border-white/[0.06] bg-black/10" style={maxHeight ? { maxHeight } : undefined}>
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-[#161920]/95 backdrop-blur">
            <tr>
              {columns.map((c) => (
                <th key={c.key} title={c.title} className={`th cursor-pointer hover:text-ink ${c.align === 'right' ? 'text-right' : ''}`}
                  onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : true }))}>
                  {c.label}{sort.key === c.key ? <span className="text-accent">{sort.desc ? ' ↓' : ' ↑'}</span> : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.map((r) => (
              <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={`${onRowClick ? 'cursor-pointer' : ''} transition-colors hover:bg-accent/[0.06] ${highlight?.(r) ? 'bg-bad/10' : ''}`}>
                {columns.map((c) => (
                  <td key={c.key} className={`td ${c.align === 'right' ? 'text-right num' : ''}`}>{c.render ? c.render(r) : String(getVal(c, r) ?? '–')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-2 flex items-center justify-end gap-2 text-xs text-muted">
          <button className="btn" disabled={p === 0} onClick={() => setPage(p - 1)}>Prev</button>
          <span className="num rounded-md bg-white/[0.05] px-2 py-1">{p + 1} / {pages}</span>
          <button className="btn" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Next</button>
        </div>
      )}
    </div>
  )
}
