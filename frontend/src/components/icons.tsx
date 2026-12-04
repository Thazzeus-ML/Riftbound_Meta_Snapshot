// Small inline stroke icons (24px grid, currentColor) so the app has no icon dependency.
import type { SVGProps } from 'react'

const base = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
type P = SVGProps<SVGSVGElement>
const I = (d: React.ReactNode) => (p: P) => <svg {...base} {...p}>{d}</svg>

export const IconOverview = I(<><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>)
export const IconGrid = I(<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /></>)
export const IconScale = I(<><path d="M12 3v18M5 21h14M6 7h12" /><path d="M6 7l-3 7a3 3 0 0 0 6 0L6 7zM18 7l-3 7a3 3 0 0 0 6 0l-3-7z" /></>)
export const IconShift = I(<><path d="M7 7h11l-3-3M17 17H6l3 3" /></>)
export const IconCards = I(<><rect x="7" y="3" width="12" height="16" rx="2" /><path d="M5 6.5V19a2 2 0 0 0 2 2h9" /></>)
export const IconSpark = I(<><path d="M12 3l2.2 5.6L20 10l-5.8 1.4L12 17l-2.2-5.6L4 10l5.8-1.4z" /><path d="M19 17l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></>)
export const IconList = I(<><path d="M9 6h12M9 12h12M9 18h12" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>)
export const IconDecks = IconCards
export const IconTrophy = I(<><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z" /><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3" /></>)
export const IconPercent = I(<><path d="M19 5L5 19" /><circle cx="7" cy="7" r="2.5" /><circle cx="17" cy="17" r="2.5" /></>)
export const IconUsers = I(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5" /></>)
export const IconSearch = I(<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></>)
export const IconFilter = I(<><path d="M4 5h16l-6 7.5V19l-4 2v-8.5z" /></>)
export const IconBolt = I(<path d="M13 2L4 14h7l-1 8 9-12h-7z" />)
export const IconCrown = I(<><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" /></>)
export const IconTarget = I(<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" /></>)
export const IconBan = I(<><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></>)
export const IconSwords = I(<><path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2" /><path d="M14.5 6.5L18 3h3v3l-3.5 3.5M5 14l4 4M7 17l-3 3M3 19l2 2" /></>)
