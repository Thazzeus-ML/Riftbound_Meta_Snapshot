import { useQuery } from '@tanstack/react-query'
import { getJSON, STATIC_MODE } from './api/client'
import type { Meta } from './api/types'
import { FilterBar } from './components/FilterBar'
import { ErrorBox, Loading, Tabs } from './components/ui'
import { useFilters } from './lib/filters'
import { Decks } from './views/Decks'
import { Explorer } from './views/Explorer'
import { Matchups } from './views/Matchups'
import { Nash } from './views/Nash'
import { Overview } from './views/Overview'
import { Shift } from './views/Shift'
import { Tech } from './views/Tech'

const TABS = [
  { id: 'overview', label: 'Meta overview' },
  { id: 'matchups', label: 'Matchup matrix' },
  { id: 'nash', label: 'Nash & bootstrap' },
  { id: 'shift', label: 'Pre vs Post-Ban' },
  { id: 'explorer', label: 'Legend & card explorer' },
  { id: 'tech', label: 'Sideboard & staples' },
  { id: 'decks', label: 'Decklists' },
]

export default function App() {
  const { nav, go, filters } = useFilters()
  const meta = useQuery({ queryKey: ['meta'], queryFn: () => getJSON<Meta>('meta'), staleTime: Infinity })
  if (meta.error) return <div className="p-8"><ErrorBox error={meta.error} /><p className="mt-3 text-sm text-muted">{STATIC_MODE ? 'The data snapshot could not be loaded.' : <>Is the API running? Start it with <code>./run.sh</code> (see README).</>}</p></div>
  if (!meta.data) return <Loading what="dataset" />
  const m = meta.data
  const eraInfo = m.eras.find((e) => e.era === (filters.era === 'pre' ? 'Set 5 Pre-Ban' : filters.era === 'post' ? 'Set 5 Post-Ban' : ''))

  return (
    <div className="mx-auto max-w-[1680px] px-5 pb-12">
      <header className="sticky top-0 z-20 -mx-5 border-b border-line bg-plane/95 px-5 pb-3 pt-4 backdrop-blur">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-lg font-semibold">Riftbound Meta Dashboard <span className="font-normal text-muted">· Set 5: Radiance</span></h1>
          <span className="text-xs text-muted">
            {eraInfo ? `${eraInfo.era}: ${eraInfo.decks.toLocaleString()} decks, ${eraInfo.with_lists.toLocaleString()} lists, ${eraInfo.tournaments} events (${eraInfo.first} → ${eraInfo.last}) · ` : ''}
            Bans effective {m.ban_date} · {m.source}
          </span>
        </div>
        <FilterBar meta={m} />
      </header>
      <div className="mt-3"><Tabs value={nav.tab} onChange={(tab) => go({ tab })} tabs={TABS} /></div>
      <main className="mt-4">
        {nav.tab === 'overview' && <Overview />}
        {nav.tab === 'matchups' && <Matchups />}
        {nav.tab === 'nash' && <Nash />}
        {nav.tab === 'shift' && <Shift />}
        {nav.tab === 'explorer' && <Explorer meta={m} />}
        {nav.tab === 'tech' && <Tech />}
        {nav.tab === 'decks' && <Decks meta={m} />}
      </main>
    </div>
  )
}
