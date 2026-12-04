import { useQuery } from '@tanstack/react-query'
import { getJSON, STATIC_MODE } from './api/client'
import type { Meta } from './api/types'
import { CardLookup, FilterBar } from './components/FilterBar'
import { IconCards, IconCrown, IconGrid, IconList, IconOverview, IconScale, IconShift, IconSpark, IconSwords } from './components/icons'
import { ErrorBox, Loading, registerLegendDomains, Tabs } from './components/ui'
import { useFilters } from './lib/filters'
import { Decks } from './views/Decks'
import { Explorer } from './views/Explorer'
import { Guide } from './views/Guide'
import { Matchups } from './views/Matchups'
import { Nash } from './views/Nash'
import { Overview } from './views/Overview'
import { Shift } from './views/Shift'
import { Snapshot } from './views/Snapshot'
import { Tech } from './views/Tech'

const TABS = [
  { id: 'overview', label: 'Meta overview', icon: <IconOverview /> },
  { id: 'snapshot', label: 'Legend snapshot', icon: <IconCrown /> },
  { id: 'matchups', label: 'Matchup matrix', icon: <IconGrid /> },
  { id: 'guide', label: 'Matchup guide', icon: <IconSwords /> },
  { id: 'nash', label: 'Nash & bootstrap', icon: <IconScale /> },
  { id: 'shift', label: 'Pre vs Post-Ban', icon: <IconShift /> },
  { id: 'explorer', label: 'Legend & card explorer', icon: <IconCards /> },
  { id: 'tech', label: 'Sideboard & staples', icon: <IconSpark /> },
  { id: 'decks', label: 'Decklists', icon: <IconList /> },
]

function Logo() {
  return (
    <svg width="38" height="38" viewBox="0 0 64 64" aria-hidden className="drop-shadow-[0_4px_16px_rgba(242,184,75,0.35)]">
      <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffe39a" /><stop offset=".55" stopColor="#f2a93b" /><stop offset="1" stopColor="#338ced" /></linearGradient></defs>
      <rect width="64" height="64" rx="16" fill="#12141a" stroke="rgba(255,255,255,0.08)" />
      <path d="M32 9 L50 32 L32 55 L14 32 Z" fill="none" stroke="url(#lg)" strokeWidth="4.5" strokeLinejoin="round" />
      <path d="M32 21 L41 32 L32 43 L23 32 Z" fill="url(#lg)" />
    </svg>
  )
}

function Pill({ children, tone = 'muted' }: { children: React.ReactNode; tone?: 'muted' | 'gold' | 'blue' }) {
  const cls = tone === 'gold' ? 'border-gold/30 bg-gold/10 text-[#ffd98a]' : tone === 'blue' ? 'border-accent/30 bg-accent/10 text-[#9cc9ff]' : 'border-white/10 bg-white/[0.04] text-muted'
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${cls}`}>{children}</span>
}

export default function App() {
  const { nav, go, filters } = useFilters()
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => getJSON<Meta>('meta'), staleTime: Infinity })
  if (meta.error) return <div className="p-8"><ErrorBox error={meta.error} /><p className="mt-3 text-sm text-muted">{STATIC_MODE ? 'The data snapshot could not be loaded.' : <>Is the API running? Start it with <code>./run.sh</code> (see README).</>}</p></div>
  if (!meta.data) return <div className="mx-auto max-w-[1680px] px-6 pt-24"><Loading what="dataset" /></div>
  const m = meta.data
  registerLegendDomains(m.legends)
  const eraName = filters.era === 'pre' ? 'Set 5 Pre-Ban' : filters.era === 'post' ? 'Set 5 Post-Ban' : ''
  const eraInfo = m.eras.find((e) => e.era === eraName)

  return (
    <div className="mx-auto max-w-[1680px] px-4 pb-16 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4 pb-5 pt-7">
        <div className="flex items-center gap-3.5">
          <Logo />
          <div>
            <h1 className="text-xl font-extrabold tracking-tight sm:text-2xl">Riftbound Meta Snapshot</h1>
            <p className="text-sm text-muted">Set 5 · <span className="gold-text font-semibold">Radiance</span> · competitive meta analysis</p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {eraInfo && <Pill tone="blue">{eraInfo.era} · {eraInfo.decks.toLocaleString()} decks · {eraInfo.tournaments} events</Pill>}
          {eraInfo?.first && <Pill>{eraInfo.first} → {eraInfo.last}</Pill>}
          <Pill tone="gold">Bans effective {m.ban_date}</Pill>
        </div>
        <CardLookup meta={m} />
        </div>
      </header>
      <FilterBar meta={m} />
      <div className="sticky top-0 z-20 -mx-4 mt-4 bg-gradient-to-b from-plane via-plane/90 to-transparent px-4 pb-3 pt-3 sm:-mx-6 sm:px-6">
        <Tabs size="lg" value={nav.tab} onChange={(tab) => go({ tab })} tabs={TABS} />
      </div>
      <main className="mt-2" key={nav.tab}>
        {nav.tab === 'overview' && <Overview />}
        {nav.tab === 'snapshot' && <Snapshot />}
        {nav.tab === 'matchups' && <Matchups />}
        {nav.tab === 'guide' && <Guide />}
        {nav.tab === 'nash' && <Nash />}
        {nav.tab === 'shift' && <Shift />}
        {nav.tab === 'explorer' && <Explorer meta={m} />}
        {nav.tab === 'tech' && <Tech />}
        {nav.tab === 'decks' && <Decks meta={m} />}
      </main>
      <footer className="mt-12 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-5 text-xs text-muted">
        <span>Tournament data: Riftools · card catalog: dotgg · {m.source}</span>
        <span>Conversion multiplier = Top-8 rate ÷ baseline Top-8 rate · Wilson 95% intervals · win rates skip wins-only events · zero-sum Nash LP</span>
      </footer>
    </div>
  )
}
