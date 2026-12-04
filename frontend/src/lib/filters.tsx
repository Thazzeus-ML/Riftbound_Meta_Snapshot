import { createContext, useContext, useState, type ReactNode } from 'react'
import type { Filters } from '../api/types'

export const DEFAULT_FILTERS: Filters = {
  era: 'post', formats: [], min_decks: 5, min_games: 10, normalize: true, banned: 'flag', top8: 'cut',
}

interface Nav { tab: string; legend?: string; card?: string; opponent?: string }
interface Ctx {
  filters: Filters; setFilters: (f: Partial<Filters>) => void; nav: Nav; go: (n: Nav) => void
  /** Card-type filter shared by every card table (client-side; empty = all types). */
  cardTypes: string[]; setCardTypes: (t: string[]) => void
}
const FilterCtx = createContext<Ctx | null>(null)

export function FilterProvider({ children }: { children: ReactNode }) {
  const [filters, set] = useState<Filters>(DEFAULT_FILTERS)
  const [nav, go] = useState<Nav>({ tab: 'overview' })
  const [cardTypes, setCardTypes] = useState<string[]>([])
  return <FilterCtx.Provider value={{ filters, setFilters: (f) => set((p) => ({ ...p, ...f })), nav, go, cardTypes, setCardTypes }}>{children}</FilterCtx.Provider>
}

export function useFilters() {
  const c = useContext(FilterCtx)
  if (!c) throw new Error('useFilters outside provider')
  return c
}
