export function wilson(k: number, n: number, z = 1.96): [number | null, number | null, number | null] {
  if (!(n > 0)) return [null, null, null]
  const p = k / n
  const denom = 1 + (z * z) / n
  const centre = (p + (z * z) / (2 * n)) / denom
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom
  return [p, centre - half, centre + half]
}

export function tier(x: number | null | undefined): 'Strong' | 'Average' | 'Weak' | 'n/a' {
  if (x === null || x === undefined || !Number.isFinite(x)) return 'n/a'
  if (x >= 1.2) return 'Strong'
  if (x >= 0.8) return 'Average'
  return 'Weak'
}

/** JSON-safe rounding identical to the Python API's `clean`. */
export function clean(v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null
  return Math.round(v * 1e6) / 1e6
}

/** numpy.percentile with linear interpolation. */
export function percentile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b)
  if (!s.length) return NaN
  const pos = ((s.length - 1) * q) / 100
  const lo = Math.floor(pos), hi = Math.ceil(pos)
  return s[lo] + (s[hi] - s[lo]) * (pos - lo)
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
export const std = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) }

/** Mulberry32 seeded PRNG so a seed reproduces the same bootstrap. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function binomial(n: number, p: number, rand: () => number): number {
  let k = 0
  for (let i = 0; i < n; i++) if (rand() < p) k++
  return k
}

/** Port of backend/app/normalize.py::norm_key. */
export function normKey(name: string): string {
  let s = cleanDisplay(name)
  s = s.normalize('NFKD').replace(/\p{M}/gu, '')
  s = s.toLowerCase().replace(/-/g, ' ')
  s = s.replace(/[^a-z0-9, ]/g, '')
  s = s.replace(/\s*,\s*/g, ', ')
  return s.replace(/\s+/g, ' ').trim()
}
export function cleanDisplay(name: string): string {
  let s = String(name).normalize('NFKC').replace(/[‐-―−]/g, '-').replace(/[‘’‛ʼ`´]/g, "'")
  s = s.replace(/\s*\([^)]*\)\s*$/, '')
  s = s.replace(/\s+-\s+Starter$/i, '')
  s = s.replace(/\s+-\s+/g, ', ')
  return s.replace(/\s+/g, ' ').trim()
}
