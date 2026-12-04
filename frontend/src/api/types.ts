export type Era = 'post' | 'pre' | 'all_set5' | 'custom'
export type BannedMode = 'include' | 'flag' | 'exclude'
export type Top8Mode = 'cut' | 'cut_or_rank'

export interface Filters {
  era: Era
  date_from?: string
  date_to?: string
  formats: string[]
  min_decks: number
  min_games: number
  normalize: boolean
  banned: BannedMode
  top8: Top8Mode
}

export interface EraInfo { era: string; decks: number; with_lists: number; tournaments: number; first: string | null; last: string | null }
export interface LegendInfo { legend: string; decks: number; domains: string[] }
export interface CardName { raw_name: string; canonical: string; method: string }
export interface Meta {
  source: string
  catalog_source: string
  ban_date: string
  set5_start: string
  eras: EraInfo[]
  formats: string[]
  date_min: string | null
  date_max: string | null
  legends: LegendInfo[]
  domains: string[]
  banned_cards: string[]
  banned_battlefields: string[]
  card_names: CardName[]
  matchup_formats: string[]
}

export type Tier = 'Strong' | 'Average' | 'Weak' | 'n/a'

export interface LegendRow {
  legend: string; decks: number; share: number; top8: number; top8_rate: number; conv_x: number | null
  wins: number; losses: number; draws: number; match_wr: number | null; wr_lo: number | null; wr_hi: number | null
  tier: Tier; domains: string[]; below_min: boolean; with_list: number; record_decks: number
}
export interface LegendsResp { total_decks: number; decks_with_lists: number; tournaments: number; field_top8_rate: number | null; legends: LegendRow[] }

export interface Cell { a: string; b: string; wins: number; losses: number; draws: number; n: number; wr: number | null; lo: number | null; hi: number | null; low_sample: boolean }
export interface MatchupsResp {
  legends: string[]; cells: Cell[]; sources: string[]
  summary: { legend: string; games: number; wr: number | null; lo: number | null; hi: number | null }[]
  available_legends: { legend: string; games: number }[]
}

export interface NashRow {
  legend: string; nash_share: number; boot_mean: number; boot_std: number; p5: number; p95: number
  inclusion: number; meta_share: number; delta_vs_meta: number; status: string
}
export interface NashResp {
  legends: NashRow[]; value: number | null; iterations?: number; sources: string[]; error?: string
  candidates?: { legend: string; games: number }[]; matrix_legends?: string[]; low_sample_cells?: number; thin_cells?: ThinCells
}
export type ThinCells = 'strength' | 'coin'

export interface ShiftRow {
  legend: string; domains: string[]; pre_decks: number; post_decks: number; pre_share: number; post_share: number
  share_delta_pp: number; pre_conv_x: number | null; post_conv_x: number | null; conv_x_delta: number | null
  pre_top8: number; post_top8: number; pre_wr: number | null; post_wr: number | null; reliable: boolean
}
export interface ShiftResp { pre: { decks: number; field_top8_rate: number | null }; post: { decks: number; field_top8_rate: number | null }; legends: ShiftRow[] }

export interface Bucket { bucket: string; top8: number | null; non_top8: number | null }
export interface CardRow {
  card: string; zone?: string; card_type: string | null; domain_label: string | null; energy_cost: number | null
  decks_playing: number; inclusion_pct: number; top8_decks: number; top8_rate?: number; conv_x: number | null; tier: Tier
  match_wr_pct: number | null; avg_qty: number; legends: number; is_banned: boolean
}
export interface ExplorerResp {
  legend: string | null; domain: string | null
  baseline: { label: string; decks: number; top8: number; rate: number | null; field_rate: number | null; legend_conv_x: number | null }
  energy_curve: Bucket[]; zones: Bucket[]; types: Bucket[]; cards: CardRow[]
}
export interface DomainLeader { domain_label: string; rank_in_domain: number; card: string; zone: string; inclusion_pct: number; decks_playing: number; conv_x: number | null; tier: Tier; match_wr_pct: number | null; avg_qty: number; card_type: string | null }

export interface AuditResp {
  source: string; catalog_source: string; catalog_cards: number; unique_names: number; unique_matched: number
  unique_match_rate: number | null; row_match_rate: number | null; copy_match_rate: number | null
  by_method: Record<string, number>
  unmatched: { card_raw: string; zone: string; rows: number; copies: number }[]
  renamed: { raw_name: string; canonical: string; method: string }[]
  legends_total: number; legends_unmatched: string[]; cards_missing_cost_in_use: string[]
  eras: { era: string; decks: number; with_lists: number; tournaments: number; banned_decks: number }[]
  matchup_rows: number; match_rows: number
  wins_only_events: { event_name: string; era: string; region: string | null; decks: number; wins: number }[]
}

export interface LegendCount { legend: string; decks: number }
export interface SideboardRow extends Omit<CardRow, 'top8_decks' | 'legends' | 'avg_qty'> {
  top8_decks: number; avg_copies: number; legends: number; top8_inclusion_pct: number; top_legends: LegendCount[]
}
export interface SideboardResp { top8_decks: number; cards: SideboardRow[] }
export interface StapleRow extends CardRow { legend_domains: number; high_conv: boolean; high_inclusion: boolean; is_staple: boolean; top_legends: LegendCount[] }

export interface DeckRow {
  deck_id: number; event_name: string; date: string | null; era: string; region: string | null; player_name: string | null
  legend_name: string; final_rank: number | null; wins: number; losses: number; draws: number; made_top_cut: number
  is_top8: boolean; has_list: boolean; legality: 'legal' | 'banned' | 'unknown'; banned_cards: string[]
  player_count: number | null; public_path: string | null
}
export interface DecksResp {
  total: number; decks: DeckRow[]
  summary: { decks: number; top8: number; wins: number; losses: number; draws: number; match_wr: number | null; with_lists: number; wins_only_decks: number }
}
export interface DeckCard { card: string; card_raw: string; quantity: number; card_type: string | null; domain_label: string | null; energy_cost: number | null; is_banned: boolean }
export interface DeckDetail {
  deck_id: number; player_name: string | null; legend_name: string; event_name: string; date: string | null; final_rank: number | null
  wins: number; losses: number; draws: number; is_top8: boolean; legality: string; banned_cards: string[]; public_path: string | null
  domains: string[]; zones: Record<string, DeckCard[]>
}

export interface GuideOpponent { legend: string; wins: number; losses: number; draws: number; n: number; wr: number | null; lo: number | null; hi: number | null; low_sample: boolean; share: number | null; lists: number; domains: string[] }
export interface GuideSideboardRow {
  card: string; card_type: string | null; domain_label: string | null; energy_cost: number | null; decks: number; usage_pct: number; avg_qty: number
  lift_pp: number | null; fit: number; score: number; roles: string[]; why: string; is_banned: boolean; verdict: 'Bring in' | 'Flex' | 'Leave out'
}
export interface GuideBattlefieldRow { card: string; decks: number; pick_pct: number; lift_pp: number | null; fit: number; score: number; why: string; is_banned: boolean; verdict: 'Favors you' | 'Neutral' | 'Favors them' }
export interface GuideResp {
  legend: string | null; opponent: string | null; error?: string
  legends: { legend: string; lists: number }[]; opponents: GuideOpponent[]; sources: string[]
  matchup: { wins: number; losses: number; draws: number; n: number; wr: number | null; lo: number | null; hi: number | null; low_sample: boolean }
  domains: { legend: string[]; opponent: string[] }
  lists: { legend: number; opponent: number; min_card_decks: number }
  profile: { feature: string; label: string; legend: number; opponent: number; field: number }[]
  sideboard: GuideSideboardRow[]
  cuts: { card: string; decks: number; usage_pct: number; avg_qty: number; why: string; is_banned: boolean; card_type?: string | null }[]
  battlefields: GuideBattlefieldRow[]
  opponent_battlefields: { card: string; pick_pct: number | null; decks: number }[]
  confidence: 'High' | 'Medium' | 'Low'
}

// ---------------------------------------------------------------- legend snapshot
export type Confidence = 'Strong' | 'Moderate' | 'Weak'
export interface CardEffect {
  card: string; zone: string; card_type: string | null; decks: number; inclusion: number; wr_with: number; wr_without: number
  delta_pp: number; games_with: number; games_without: number; top8_with: number; top8_without: number; z: number; confidence: Confidence
  legend?: string
}
export interface SnapMatchup { legend: string; wins: number; losses: number; draws: number; n: number; wr: number; lo: number; hi: number; share: number }
export interface Threat { card: string; card_type: string; wr_vs: number; delta_pp: number; opp_decks: number; games: number; mostly_from: string; mostly_from_pct: number }
export type ThreatType = 'Unit' | 'Spell' | 'Gear'
export interface LegendCard {
  legend: string; domains: string[]; decks: number; lists: number; share: number; top8: number; conv_x: number | null; tier: Tier
  match_wr: number | null; wr_lo: number | null; wr_hi: number | null; record_games: number; record_decks: number
  gems: CardEffect[]; pitfalls: CardEffect[]; slots_tested: number; best: SnapMatchup[]; worst: SnapMatchup[]; matchups_counted: number
  threat_baseline: number | null; threats: Record<ThreatType, { scariest: Threat[]; easiest: Threat[] }>
}
export interface MetaThreat { card: string; card_type: string; delta_pp: number; legends: number; pct_negative: number }
export interface LegendSnapshotResp {
  legends: LegendCard[]
  meta: {
    gems: CardEffect[]; pitfalls: CardEffect[]
    threats: Record<ThreatType, { feared: MetaThreat[]; soft: MetaThreat[] }>
    lopsided: { legend: string; opponent: string; wins: number; losses: number; draws: number; n: number; wr: number; lo: number; hi: number }[]
  }
  notes: {
    decks: number; lists: number; field_top8_rate: number | null; min_lists: number; min_side: number; min_support: number; min_games: number
    wins_only_decks: number; wins_only_events: number; pairs: number; median_pair_games: number | null; sources: string[]
  }
}
