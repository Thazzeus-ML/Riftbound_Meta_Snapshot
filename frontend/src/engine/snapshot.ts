// Shape of public/data/snapshot.json (written by scripts/export_snapshot.py).
import type { AuditResp, Meta } from '../api/types'

export interface Snapshot {
  version: number
  generated_at: string
  config: { era_pre: string; era_post: string }
  meta: Meta
  audit: AuditResp
  legends: string[]
  legend_domains: string[][]
  eras: string[]
  formats: string[]
  tournaments: { event_name: (string | null)[]; region: (string | null)[]; player_count: (number | null)[]; tournament_id: number[] }
  zones: string[]
  legality: ('legal' | 'banned' | 'unknown')[]
  catalog: { key: string[]; name: string[]; card_type: (string | null)[]; domain_label: string[]; domains: string[][]; energy_cost: (number | null)[]
    might: (number | null)[]; champion: number[]; roles: string[][]; flags: string[][]; bf_rules: [string, number, string][][] }
  names: { raw: string[]; canonical: string[]; card: number[]; key: string[]; raw_key: string[]; canonical_key: string[]; method: string[] }
  banned_keys: string[]
  decks: {
    deck_id: number[]; t: number[]; legend: number[]; player: (string | null)[]; final_rank: (number | null)[]
    wins: number[]; losses: number[]; draws: number[]; made_top_cut: number[]; top8_rank: number[]; date: (string | null)[]
    era: number[]; format_tag: number[]; has_list: number[]; legality: number[]; public_path: (string | null)[]
  }
  banned_cards: Record<string, string[]>
  deck_cards: { deck: number[]; name: number[]; zone: number[]; qty: number[] }
  matchups: { source_site: string; format_tag: string; scraped_date: string; a: string; b: string; wins: number; losses: number; draws: number }[]
  matches: { p1: number; p2: number; winner: number | null; is_draw: number }[]
  guide: { role_meta: Record<string, { feature: string; label: string; why: string }>; feature_labels: Record<string, string>; profile_features: string[] }
}
