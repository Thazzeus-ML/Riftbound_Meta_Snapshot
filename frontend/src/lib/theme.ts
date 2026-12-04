// Dark-mode tokens from the validated reference palette (dataviz skill, dark column).
export const C = {
  surface: '#14161c',
  plane: '#0b0b0b',
  ink: '#efefef',
  muted: '#9c9c9c',
  grid: '#252830',
  axis: '#474747',
  neutral: '#383838',
  // categorical slots, fixed order
  s1: '#338ced', // blue  – focus series (Top-8, Post-Ban, Nash)
  s2: '#e76624', // orange
  s3: '#00a888', // aqua
  rest: '#6b6b6b', // comparison / "everything else" series
  // diverging blue <-> red with gray midpoint
  divPos: '#338ced',
  divNeg: '#eb6263',
  // status (always shipped with a text label)
  good: '#0aac23',
  warn: '#fbb315',
  bad: '#dc3c3d',
}

export const DOMAIN_COLORS: Record<string, string> = {
  Fury: '#eb6263', Calm: '#00a888', Mind: '#338ced', Body: '#e76624', Chaos: '#9887ef', Order: '#d28e05', Colorless: '#9c9c9c',
}

export const tierColor = (t: string) => (t === 'Strong' ? C.good : t === 'Average' ? C.warn : t === 'Weak' ? C.bad : C.muted)

/** Interpolate the diverging winrate scale (0..1, neutral at 0.5). */
export function divColor(v: number | null, lo = 0.3, hi = 0.7): string {
  if (v === null || Number.isNaN(v)) return '#262626'
  const t = Math.max(-1, Math.min(1, (v - 0.5) / ((v >= 0.5 ? hi : 0.5 - lo + 0.5) - 0.5 || 1)))
  const from = hex(C.neutral)
  const to = hex(t >= 0 ? C.divPos : C.divNeg)
  const a = Math.abs(t)
  const mix = from.map((c, i) => Math.round(c + (to[i] - c) * a))
  return `rgb(${mix.join(',')})`
}
function hex(h: string) {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export const baseAxis = {
  axisLine: { lineStyle: { color: C.axis } },
  axisTick: { show: false },
  axisLabel: { color: C.muted, fontSize: 11 },
  splitLine: { lineStyle: { color: C.grid } },
  nameTextStyle: { color: C.muted, fontSize: 11 },
}

export const tooltipBase = {
  backgroundColor: 'rgba(24,27,35,0.96)',
  borderColor: 'rgba(255,255,255,0.10)',
  padding: [8, 12],
  textStyle: { color: C.ink, fontSize: 12, fontFamily: 'Inter, system-ui, sans-serif' },
  extraCssText: 'border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.55);backdrop-filter:blur(6px);line-height:1.55;',
}

export const legendBase = { textStyle: { color: C.muted, fontSize: 11 }, itemWidth: 12, itemHeight: 8, top: 0, right: 0 }
