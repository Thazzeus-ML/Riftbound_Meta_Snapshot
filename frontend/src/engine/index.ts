import { Engine, type Params } from './analytics'
import type { Snapshot } from './snapshot'

let enginePromise: Promise<Engine> | null = null

export function getEngine(): Promise<Engine> {
  enginePromise ??= fetch(`${import.meta.env.BASE_URL}data/snapshot.json`)
    .then((r) => { if (!r.ok) throw new Error(`Could not load data snapshot (${r.status})`); return r.json() as Promise<Snapshot> })
    .then((s) => new Engine(s))
  return enginePromise
}

export async function staticRequest<T>(path: string, params: Params): Promise<T> {
  const e = await getEngine()
  return e.handle(path, params) as T
}
