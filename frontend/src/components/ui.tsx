import type { ReactNode } from 'react'
import { DOMAIN_COLORS, tierColor } from '../lib/theme'

export function Panel({ title, sub, right, children, className = '', icon }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <section className={`panel animate-fadein ${className}`}>
      {(title || right) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {icon && <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-accent">{icon}</span>}
            <div>
              {title && <h2 className="panel-title">{title}</h2>}
              {sub && <p className="panel-sub mt-0.5 max-w-3xl">{sub}</p>}
            </div>
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  )
}

const TONES: Record<string, string> = {
  blue: 'from-accent/70 via-accent/20', gold: 'from-gold/80 via-gold/20', violet: 'from-[#9887ef]/70 via-[#9887ef]/20', aqua: 'from-[#00a888]/70 via-[#00a888]/20',
}
const ICON_TONES: Record<string, string> = { blue: 'text-accent bg-accent/10', gold: 'text-gold bg-gold/10', violet: 'text-[#b3a6f5] bg-[#9887ef]/10', aqua: 'text-[#3fd1b2] bg-[#00a888]/10' }

export function Stat({ label, value, hint, icon, tone = 'blue' }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; tone?: keyof typeof TONES }) {
  return (
    <div className="panel overflow-hidden py-4 animate-fadein">
      <div className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r ${TONES[tone]} to-transparent`} />
      <div className="flex items-center justify-between gap-2">
        <div className="label">{label}</div>
        {icon && <span className={`grid h-7 w-7 place-items-center rounded-lg ${ICON_TONES[tone]}`}>{icon}</span>}
      </div>
      <div className="mt-1.5 text-[26px] font-bold leading-tight tracking-tight num">{value}</div>
      {hint && <div className="panel-sub mt-1">{hint}</div>}
    </div>
  )
}

export function TierBadge({ tier }: { tier: string }) {
  const icon = tier === 'Strong' ? '▲' : tier === 'Weak' ? '▼' : tier === 'Average' ? '●' : '·'
  const c = tierColor(tier)
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-ink"
      style={{ background: `${c}1f`, boxShadow: `inset 0 0 0 1px ${c}40` }}>
      <span style={{ color: c }} aria-hidden className="text-[9px]">{icon}</span>{tier}
    </span>
  )
}

export function BannedBadge() {
  return <span className="ml-1.5 rounded-full bg-bad/15 px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-[#ff8f8f] ring-1 ring-inset ring-bad/40" title="Banned November 23, 2026">Banned</span>
}

export function DomainDots({ domains }: { domains: string[] | string | null | undefined }) {
  const ds = Array.isArray(domains) ? domains : (domains ?? 'Colorless').split('/')
  return (
    <span className="inline-flex items-center gap-1">
      {ds.map((d) => {
        const c = DOMAIN_COLORS[d] ?? '#9c9c9c'
        return (
          <span key={d} className="inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-medium text-ink/90" title={d}
            style={{ background: `${c}17`, boxShadow: `inset 0 0 0 1px ${c}38` }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />{d}
          </span>
        )
      })}
    </span>
  )
}

const KNOWN_DOMAINS = new Map<string, string[]>()
/** Registered once from /api/meta so avatars can color themselves when a view has no domains handy. */
export function registerLegendDomains(ls: { legend: string; domains: string[] }[]) { ls.forEach((l) => KNOWN_DOMAINS.set(l.legend, l.domains)) }

/** Initials badge with a ring split into the legend's domain colors. */
export function LegendAvatar({ legend, domains, size = 28 }: { legend: string; domains?: string[]; size?: number }) {
  const known = domains && domains.length ? domains : KNOWN_DOMAINS.get(legend)
  const ds = known && known.length ? known : ['Colorless']
  const cols = ds.map((d) => DOMAIN_COLORS[d] ?? '#9c9c9c')
  const ring = cols.length > 1 ? `conic-gradient(from 200deg, ${cols[0]} 0 50%, ${cols[1]} 50% 100%)` : cols[0]
  const name = legend.split(',')[0].replace(/[^A-Za-z' ]/g, '')
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  return (
    <span className="relative inline-grid shrink-0 place-items-center rounded-full" style={{ width: size, height: size, background: ring, padding: 2 }} aria-hidden>
      <span className="grid h-full w-full place-items-center rounded-full bg-[#12141a] font-bold text-ink" style={{ fontSize: size * 0.36 }}>{initials}</span>
    </span>
  )
}

export function LegendName({ legend, domains, sub }: { legend: string; domains?: string[]; sub?: ReactNode }) {
  const [champ, ...title] = legend.split(',')
  return (
    <span className="inline-flex items-center gap-2.5">
      <LegendAvatar legend={legend} domains={domains} />
      <span className="leading-tight">
        <span className="font-semibold">{champ}</span>
        {title.length > 0 && <span className="text-muted">,{title.join(',')}</span>}
        {sub && <span className="block text-[11px] text-muted">{sub}</span>}
      </span>
    </span>
  )
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-white/10 bg-raised/80 p-0.5">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)}
          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-all ${value === o.value ? 'bg-accent/20 text-ink shadow-[inset_0_0_0_1px_rgba(51,140,237,0.5)]' : 'text-muted hover:text-ink'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Slider({ label, value, min, max, step = 1, onChange, suffix = '' }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; suffix?: string }) {
  const pct = ((value - min) / (max - min)) * 100
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-3"><span className="label">{label}</span><span className="num rounded bg-white/[0.06] px-1.5 text-xs font-semibold text-ink">{value}{suffix}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-36 cursor-pointer appearance-none rounded-full accent-accent"
        style={{ background: `linear-gradient(90deg, #338ced ${pct}%, #2a2d36 ${pct}%)` }} />
    </label>
  )
}

export function Loading({ what = 'data', rows = 3 }: { what?: string; rows?: number }) {
  return (
    <div className="space-y-3" aria-label={`Loading ${what}`}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-[92px]" />)}</div>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-40" />)}
    </div>
  )
}
export function ErrorBox({ error }: { error: unknown }) {
  return <div className="rounded-xl border border-bad/40 bg-bad/10 p-4 text-sm text-[#ff9b9b]">Request failed: {String((error as Error)?.message ?? error)}</div>
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.015] p-8 text-center text-sm text-muted">{children}</div>
}

export function Tabs({ value, tabs, onChange, size = 'sm' }: { value: string; tabs: { id: string; label: string; icon?: ReactNode }[]; onChange: (v: string) => void; size?: 'sm' | 'lg' }) {
  return (
    <nav className={`flex flex-wrap gap-1 rounded-xl border border-white/[0.07] bg-surface/70 p-1 backdrop-blur ${size === 'lg' ? '' : 'w-fit'}`}>
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 ${size === 'lg' ? 'py-2' : 'py-1.5'} text-sm font-medium transition-all ${value === t.id ? 'bg-gradient-to-b from-accent/25 to-accent/10 text-ink shadow-[inset_0_0_0_1px_rgba(51,140,237,0.45)]' : 'text-muted hover:bg-white/[0.05] hover:text-ink'}`}>
          {t.icon && <span className={value === t.id ? 'text-accent' : ''}>{t.icon}</span>}{t.label}
        </button>
      ))}
    </nav>
  )
}
