export const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? '–' : `${(v * 100).toFixed(d)}%`)
export const pct100 = (v: number | null | undefined, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? '–' : `${v.toFixed(d)}%`)
export const xm = (v: number | null | undefined) => (v === null || v === undefined || Number.isNaN(v) ? '–' : `${v.toFixed(2)}x`)
export const num = (v: number | null | undefined, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '–' : v.toFixed(d))
export const signed = (v: number | null | undefined, d = 2, unit = '') =>
  v === null || v === undefined || Number.isNaN(v) ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(d)}${unit}`
export const shortLegend = (l: string) => l.split(',')[0]
export const record = (w: number, l: number, d: number) => (d ? `${w}-${l}-${d}` : `${w}-${l}`)

/** Escape untrusted text before it goes into an ECharts HTML tooltip. */
export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
