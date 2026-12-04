import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { Filters } from './types'

type Primitive = string | number | boolean | undefined | null
export type Params = Record<string, Primitive | Primitive[]>

export function toQuery(params: Params): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    if (Array.isArray(v)) v.forEach((x) => x !== undefined && x !== null && x !== '' && q.append(k, String(x)))
    else q.append(k, String(v))
  }
  return q.toString()
}

/** Static mode (GitHub Pages): analytics run in the browser over public/data/snapshot.json. */
export const STATIC_MODE = import.meta.env.VITE_STATIC === '1'

export async function getJSON<T>(path: string, params: Params = {}): Promise<T> {
  if (STATIC_MODE) {
    const { staticRequest } = await import('../engine')
    return staticRequest<T>(path, params)
  }
  const qs = toQuery(params)
  const res = await fetch(`/api/${path}${qs ? `?${qs}` : ''}`)
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${await res.text()}`)
  return (await res.json()) as T
}

export function filterParams(f: Filters): Params {
  return {
    era: f.era,
    date_from: f.era === 'custom' ? f.date_from : undefined,
    date_to: f.era === 'custom' ? f.date_to : undefined,
    formats: f.era === 'custom' ? f.formats : [],
    min_decks: f.min_decks,
    min_games: f.min_games,
    normalize: f.normalize,
    banned: f.banned,
    top8: f.top8,
  }
}

/** Typed query hook: refetches keep the previous frame on screen (no layout flash). */
export function useApi<T>(path: string, filters: Filters | null, extra: Params = {}, enabled = true) {
  const params = { ...(filters ? filterParams(filters) : {}), ...extra }
  return useQuery({
    queryKey: [path, params],
    queryFn: () => getJSON<T>(path, params),
    placeholderData: keepPreviousData,
    enabled,
    staleTime: 5 * 60_000,
  })
}
