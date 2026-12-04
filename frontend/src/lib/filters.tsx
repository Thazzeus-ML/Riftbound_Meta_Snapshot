import { createContext, useContext, useState, type ReactNode } from 'react'
import type { Filters } from '../api/types'

export const DEFAULT_FILTERS: Filters = {
  era: 'post', formats: [], min_decks: 5, min_games: 10, normalize: true, banned: 'flag', top8: 'cut',
}

interface Nav { tab: string; legend?: string; card?: string }
interface Ctx { filters: Filters; setFilters: (f: Partial<Filters>) => void; nav: Nav; go: (n: Nav) => void }
const FilterCtx = createContext<Ctx | null>(null)

export function FilterProvider({ children }: { children: ReactNode }) {
  const [filters, set] = useState<Filters>(DEFAULT_FILTERS)
  const [nav, go] = useState<Nav>({ tab: 'overview' })
  return <FilterCtx.Provider value={{ filters, setFilters: (f) => set((p) => ({ ...p, ...f })), nav, go }}>{children}</FilterCtx.Provider>
}

export function useFilters() {
  const c = useContext(FilterCtx)
  if (!c) throw new Error('useFilters outside provider')
  return c
}
