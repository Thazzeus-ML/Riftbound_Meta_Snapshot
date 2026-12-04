// Symmetric zero-sum Nash equilibrium via a dense simplex, plus binomial bootstrap.
// Mirrors backend/app/nash.py (which uses SciPy/HiGHS). For skew-symmetric payoffs the
// column player's optimal strategy is also optimal for the row player, so we solve
//   max 1·w  s.t.  (A + c) w <= 1, w >= 0      (c makes every entry positive)
// and y = w / Σw is an equilibrium strategy with game value 1/Σw − c.
import { binomial, rng } from './stats'

export function solveNash(P: number[][]): { x: number[]; value: number } {
  const k = P.length
  const c = 1 // payoffs P-0.5 lie in [-0.5, 0.5]
  const m = k, n = k
  // Tableau: m rows (constraints) + objective row, n structural + m slack + rhs
  const W = n + m + 1
  const T: Float64Array[] = []
  for (let i = 0; i < m; i++) {
    const row = new Float64Array(W)
    for (let j = 0; j < n; j++) row[j] = P[i][j] - 0.5 + c
    row[n + i] = 1
    row[W - 1] = 1
    T.push(row)
  }
  const obj = new Float64Array(W)
  for (let j = 0; j < n; j++) obj[j] = -1
  const basis = Array.from({ length: m }, (_, i) => n + i)
  const EPS = 1e-12
  for (let iter = 0; iter < 10_000; iter++) {
    // Bland's rule: lowest-index entering variable with negative reduced cost
    let e = -1
    for (let j = 0; j < W - 1; j++) if (obj[j] < -EPS) { e = j; break }
    if (e < 0) break
    let r = -1, best = Infinity
    for (let i = 0; i < m; i++) {
      if (T[i][e] > EPS) {
        const ratio = T[i][W - 1] / T[i][e]
        if (ratio < best - EPS || (Math.abs(ratio - best) <= EPS && basis[i] < basis[r])) { best = ratio; r = i }
      }
    }
    if (r < 0) break // unbounded (cannot happen here)
    const piv = T[r][e]
    for (let j = 0; j < W; j++) T[r][j] /= piv
    for (let i = 0; i < m; i++) {
      if (i === r) continue
      const f = T[i][e]
      if (f !== 0) for (let j = 0; j < W; j++) T[i][j] -= f * T[r][j]
    }
    const f = obj[e]
    for (let j = 0; j < W; j++) obj[j] -= f * T[r][j]
    basis[r] = e
  }
  const w = new Array(n).fill(0)
  basis.forEach((b, i) => { if (b < n) w[b] = T[i][W - 1] })
  const total = w.reduce((a, b) => a + b, 0)
  const x = total > 0 ? w.map((v) => Math.max(0, v) / total) : new Array(n).fill(1 / n)
  return { x, value: total > 0 ? 1 / total - c : 0 }
}

export type Cells = Map<string, [number, number]> // "a||b" -> [score_for_a, n]

export const THIN_CELL_WEIGHT = 10 // pseudo-games the strength prior is worth in a thin cell

/** Port of nash.strength_prior: log5 expectation from each legend's overall win rate
 *  (shrunk toward 50% by 30 pseudo-games), used where a matchup has too few games. */
export function strengthPrior(legends: string[], cells: Cells): number[][] {
  const tot = new Map<string, [number, number]>()
  for (const [k, [s, n]] of cells) { const a = k.split('||')[0]; const t = tot.get(a) ?? [0, 0]; t[0] += s; t[1] += n; tot.set(a, t) }
  const r = legends.map((a) => { const t = tot.get(a) ?? [0, 0]; return (t[0] + 15) / (t[1] + 30) })
  return legends.map((_, i) => legends.map((__, j) => {
    if (i === j) return 0.5
    const num = r[i] * (1 - r[j]), den = num + r[j] * (1 - r[i])
    return den > 0 ? num / den : 0.5
  }))
}

export function buildMatrix(legends: string[], cells: Cells, minGames: number, prior: number[][] | null = null): number[][] {
  return legends.map((a, i) => legends.map((b, j) => {
    if (i === j) return 0.5
    const [s, n] = cells.get(`${a}||${b}`) ?? [0, 0]
    if (n >= Math.max(minGames, 1)) return s / n
    return prior ? (s + THIN_CELL_WEIGHT * prior[i][j]) / (n + THIN_CELL_WEIGHT) : 0.5
  }))
}

export function bootstrap(legends: string[], cells: Cells, minGames: number, iterations: number, seed: number, threshold = 1e-3, base: number[][] | null = null): number[][] {
  const rand = rng(seed)
  const k = legends.length
  const pairs: [number, number, number, number][] = []
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
    const [s, n] = cells.get(`${legends[i]}||${legends[j]}`) ?? [0, 0]
    if (n >= Math.max(minGames, 1)) pairs.push([i, j, Math.round(n), s / n])
  }
  const out: number[][] = []
  for (let it = 0; it < iterations; it++) {
    const P = base ? base.map((r) => [...r]) : Array.from({ length: k }, () => new Array(k).fill(0.5))
    for (const [i, j, n, p] of pairs) { const w = binomial(n, p, rand) / n; P[i][j] = w; P[j][i] = 1 - w }
    out.push(solveNash(P).x.map((v) => (v < threshold ? 0 : v)))
  }
  return out
}
