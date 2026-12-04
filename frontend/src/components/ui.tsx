import type { ReactNode } from 'react'
import { DOMAIN_COLORS, tierColor } from '../lib/theme'

export function Panel({ title, sub, right, children, className = '' }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || right) && (
        <header className="mb-3 flex items-start justify-between gap-3">
          <div>
            {title && <h2 className="panel-title">{title}</h2>}
            {sub && <p className="panel-sub mt-0.5">{sub}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  )
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="panel py-3">
      <div className="label">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {hint && <div className="panel-sub mt-0.5">{hint}</div>}
    </div>
  )
}

export function TierBadge({ tier }: { tier: string }) {
  const icon = tier === 'Strong' ? '▲' : tier === 'Weak' ? '▼' : tier === 'Average' ? '●' : '·'
  return (
    <span className="inline-flex items-center gap-1 text-xs text-ink">
      <span style={{ color: tierColor(tier) }} aria-hidden>{icon}</span>{tier}
    </span>
  )
}

export function BannedBadge() {
  return <span className="ml-1 rounded bg-bad/20 px-1 py-px text-[10px] font-semibold uppercase text-[#ff8f8f]" title="Banned November 23, 2026">Banned</span>
}

export function DomainDots({ domains }: { domains: string[] | string | null | undefined }) {
  const ds = Array.isArray(domains) ? domains : (domains ?? 'Colorless').split('/')
  return (
    <span className="inline-flex items-center gap-1">
      {ds.map((d) => (
        <span key={d} className="inline-flex items-center gap-1 text-xs text-muted" title={d}>
          <span className="h-2 w-2 rounded-full" style={{ background: DOMAIN_COLORS[d] ?? '#9c9c9c' }} />{d}
        </span>
      ))}
    </span>
  )
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-white/10">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)}
          className={`px-2.5 py-1 text-xs transition-colors ${value === o.value ? 'bg-accent/25 text-ink' : 'bg-raised text-muted hover:bg-white/10'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Slider({ label, value, min, max, step = 1, onChange, suffix = '' }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; suffix?: string }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="label">{label}: <span className="num text-ink">{value}{suffix}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-36 accent-accent" />
    </label>
  )
}

export function Loading({ what = 'data' }: { what?: string }) {
  return <div className="py-10 text-center text-sm text-muted">Loading {what}…</div>
}
export function ErrorBox({ error }: { error: unknown }) {
  return <div className="rounded-md border border-bad/40 bg-bad/10 p-3 text-sm text-[#ff9b9b]">Request failed: {String((error as Error)?.message ?? error)}</div>
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-dashed border-white/15 p-6 text-center text-sm text-muted">{children}</div>
}

export function Tabs({ value, tabs, onChange }: { value: string; tabs: { id: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="flex gap-1 border-b border-line">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${value === t.id ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
          {t.label}
        </button>
      ))}
    </div>
  )
}
