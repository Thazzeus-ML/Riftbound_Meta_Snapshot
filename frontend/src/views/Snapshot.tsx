import { useMemo, useState, type ReactNode } from 'react'
import { useApi } from '../api/client'
import type { CardEffect, Confidence, LegendCard, LegendSnapshotResp, MetaThreat, SnapMatchup, Threat, ThreatType } from '../api/types'
import { IconBolt, IconSwords, IconTarget, IconTrophy } from '../components/icons'
import { Empty, ErrorBox, LegendAvatar, LegendName, Loading, Panel, Segmented, Stat, TierBadge } from '../components/ui'
import { pct, record, shortLegend, signed, xm } from '../lib/format'
import { useFilters } from '../lib/filters'
import { C } from '../lib/theme'

const TYPES: ThreatType[] = ['Unit', 'Spell', 'Gear']
const ZONE_LABEL: Record<string, string> = { main: 'Main', sideboard: 'Side', battlefield: 'Battlefield' }

function ConfBadge({ c }: { c: Confidence }) {
  const col = c === 'Strong' ? C.good : c === 'Moderate' ? C.warn : C.muted
  return <span className="rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ color: col, boxShadow: `inset 0 0 0 1px ${col}55` }}
    title={c === 'Strong' ? '|z| ≥ 3' : c === 'Moderate' ? '|z| ≥ 2' : '1 ≤ |z| < 2: a hint, not a finding'}>{c}</span>
}

function Delta({ v }: { v: number }) {
  return <span className="num font-semibold" style={{ color: v > 0 ? C.good : v < 0 ? C.divNeg : C.muted }}>{signed(v, 1, ' pp')}</span>
}

function Section({ title, icon, tone, children }: { title: string; icon?: ReactNode; tone: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.015] p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color: tone }}>{icon}{title}</div>
      {children}
    </div>
  )
}

function EffectList({ rows, empty, showLegend = false }: { rows: CardEffect[]; empty: string; showLegend?: boolean }) {
  if (!rows.length) return <p className="text-xs text-muted">{empty}</p>
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={`${r.legend}-${r.card}-${r.zone}`} className="text-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">{r.card}</span>
            <span className="text-[11px] text-muted">{ZONE_LABEL[r.zone] ?? r.zone}{r.card_type ? ` · ${r.card_type}` : ''}</span>
            <ConfBadge c={r.confidence} />
          </div>
          {showLegend && r.legend && <div className="text-[11px] text-muted">in {r.legend}</div>}
          <div className="text-xs text-muted">
            <Delta v={r.delta_pp} /> WR ({pct(r.wr_with)} with vs {pct(r.wr_without)} without) · in {pct(r.inclusion, 0)} of lists ({r.decks})
          </div>
        </li>
      ))}
    </ul>
  )
}

function MatchupList({ rows, empty }: { rows: SnapMatchup[]; empty: string }) {
  if (!rows.length) return <p className="text-xs text-muted">{empty}</p>
  return (
    <ul className="space-y-1.5">
      {rows.map((m) => (
        <li key={m.legend} className="flex items-center justify-between gap-2 text-sm">
          <span className="flex min-w-0 items-center gap-2"><LegendAvatar legend={m.legend} size={22} /><span className="truncate">{shortLegend(m.legend)}</span></span>
          <span className="shrink-0 text-right text-xs">
            <b className="num text-ink">{pct(m.wr, 0)}</b> <span className="text-muted">{record(m.wins, m.losses, m.draws)} · CI {pct(m.lo, 0)}–{pct(m.hi, 0)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

function ThreatList({ rows, empty }: { rows: Threat[]; empty: string }) {
  if (!rows.length) return <p className="text-xs text-muted">{empty}</p>
  return (
    <ul className="space-y-1.5">
      {rows.map((t) => (
        <li key={t.card} className="text-sm" title={`${t.opp_decks} opposing decks run it · ~${Math.round(t.games)} matchup games behind it`}>
          <div className="flex items-baseline justify-between gap-2"><span className="truncate font-medium">{t.card}</span><Delta v={t.delta_pp} /></div>
          <div className="text-[11px] text-muted">{pct(t.mostly_from_pct, 0)} of exposure from {shortLegend(t.mostly_from)} · win rate vs decks with it {pct(t.wr_vs)}</div>
        </li>
      ))}
    </ul>
  )
}

function LegendDetail({ c, minGames }: { c: LegendCard; minGames: number }) {
  const [type, setType] = useState<ThreatType>('Unit')
  const th = c.threats[type]
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <LegendAvatar legend={c.legend} domains={c.domains} size={52} />
          <div>
            <div className="text-lg font-bold">{c.legend}</div>
            <div className="text-xs text-muted">{c.decks} decks · {pct(c.share)} of field · {c.top8} Top-8 · {c.lists} lists</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-right">
          <div><div className="label">Match WR</div><div className="num text-xl font-bold">{pct(c.match_wr)}</div>
            <div className="text-[11px] text-muted">{c.record_games ? `${pct(c.wr_lo, 0)}–${pct(c.wr_hi, 0)} · ${c.record_games} games` : 'no full records'}</div></div>
          <div><div className="label">Conversion</div><div className="num text-xl font-bold">{xm(c.conv_x)}</div><TierBadge tier={c.tier} /></div>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Section title="Hidden gems" icon={<IconBolt />} tone={C.good}>
          <EffectList rows={c.gems} empty={`No card in ≤50% of lists beats the rest by a clear margin (${c.slots_tested} slots tested).`} />
        </Section>
        <Section title="Pitfall cards" icon={<IconTarget />} tone={C.divNeg}>
          <EffectList rows={c.pitfalls} empty="No popular card (≥40% of lists) clearly drags results down." />
        </Section>
        <Section title="Best matchups" icon={<IconTrophy />} tone={C.s1}>
          <MatchupList rows={c.best} empty={`No matchup has ${minGames}+ games yet.`} />
        </Section>
        <Section title="Worst matchups" icon={<IconSwords />} tone={C.s2}>
          <MatchupList rows={c.worst} empty={`No other matchup has ${minGames}+ games yet.`} />
        </Section>
      </div>
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.015] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Opposing cards: scariest and easiest</div>
            <div className="text-[11px] text-muted">pp = change in {shortLegend(c.legend)}'s expected win rate against decks running the card, vs its field average of {pct(c.threat_baseline)}</div>
          </div>
          <Segmented value={type} onChange={setType} options={TYPES.map((t) => ({ value: t, label: t }))} />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Section title={`Scariest ${type.toLowerCase()}s`} tone={C.divNeg}><ThreatList rows={th.scariest} empty="Not enough opposing data." /></Section>
          <Section title={`Easiest ${type.toLowerCase()}s`} tone={C.good}><ThreatList rows={th.easiest} empty="Not enough opposing data." /></Section>
        </div>
      </div>
    </div>
  )
}

function MetaThreatTable({ title, rows, tone }: { title: string; rows: MetaThreat[]; tone: string }) {
  return (
    <Section title={title} tone={tone}>
      {!rows.length ? <p className="text-xs text-muted">Not enough data.</p> : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.card} className="flex items-baseline justify-between gap-2 text-sm">
              <span className="truncate">{r.card}</span>
              <span className="shrink-0 text-xs text-muted"><Delta v={r.delta_pp} /> · {pct(r.delta_pp < 0 ? r.pct_negative : 1 - r.pct_negative, 0)} of {r.legends}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

export function Snapshot() {
  const { filters, go } = useFilters()
  const { data, error, isLoading } = useApi<LegendSnapshotResp>('legend-snapshot', filters)
  const [picked, setPicked] = useState<string | null>(null)
  const [mtype, setMtype] = useState<ThreatType>('Spell')
  const cards = useMemo(() => data?.legends ?? [], [data])
  if (error) return <ErrorBox error={error} />
  if (isLoading || !data) return <Loading />
  const n = data.notes
  if (!cards.length) return <Empty>No legend has {n.min_lists}+ decklists in this window. Widen the filters to build snapshots.</Empty>
  const sel = cards.find((c) => c.legend === picked) ?? cards[0]
  const solid = cards.filter((c) => c.record_games >= 100)
  const top = [...solid].sort((a, b) => (b.wr_lo ?? 0) - (a.wr_lo ?? 0))[0]
  const trap = [...cards].filter((c) => c.decks >= 30).sort((a, b) => (a.conv_x ?? 9) - (b.conv_x ?? 9) || (a.match_wr ?? 1) - (b.match_wr ?? 1))[0]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat icon={<IconTrophy />} tone="gold" label="Most reliable winner" value={top ? shortLegend(top.legend) : '–'}
          hint={top ? `${pct(top.match_wr)} WR, floor ${pct(top.wr_lo)} over ${top.record_games} games` : 'Needs 100+ recorded games'} />
        <Stat icon={<IconTarget />} tone="violet" label="Biggest trap" value={trap ? shortLegend(trap.legend) : '–'}
          hint={trap ? `${trap.decks} decks, ${trap.top8} Top-8, ${pct(trap.match_wr)} WR` : ''} />
        <Stat icon={<IconSwords />} tone="aqua" label="Games per legend pair" value={n.median_pair_games ?? '–'}
          hint={`Median over ${n.pairs} pairs. Most matchups are still thin.`} />
        <Stat icon={<IconBolt />} label="Decks left out of win rates" value={n.wins_only_decks.toLocaleString()}
          hint={`${n.wins_only_events} events report wins only (no losses)`} />
      </div>

      <Panel title="Legend snapshot" sub={`One card per legend with ${n.min_lists}+ decklists. Gems and pitfalls compare decks of the same legend with and without a card (each side needs ${n.min_side}+ lists). Matchups need ${n.min_games}+ games. Badges: Strong |z| ≥ 3, Moderate ≥ 2, Weak = a hint.`}>
        <div className="mb-4 flex flex-wrap gap-1.5">
          {cards.map((c) => (
            <button key={c.legend} onClick={() => setPicked(c.legend)} className={`chip ${c.legend === sel.legend ? 'chip-on' : 'chip-off'}`}>
              <LegendAvatar legend={c.legend} domains={c.domains} size={18} />{shortLegend(c.legend)}
              <span className="num text-[10px] text-muted">{pct(c.match_wr, 0)}</span>
            </button>
          ))}
        </div>
        <LegendDetail key={sel.legend} c={sel} minGames={n.min_games} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn" onClick={() => go({ tab: 'guide', legend: sel.legend })}>Open matchup guide →</button>
          <button className="btn" onClick={() => go({ tab: 'explorer', legend: sel.legend })}>Open card explorer →</button>
          <button className="btn" onClick={() => go({ tab: 'decks', legend: sel.legend })}>See decklists →</button>
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Top hidden gems, all legends" sub="Strongest under-played cards, ranked by z-score.">
          <EffectList rows={data.meta.gems} empty="None this window." showLegend />
        </Panel>
        <Panel title="Top pitfall cards, all legends" sub="Popular cards whose decks do worse than the same legend without them.">
          <EffectList rows={data.meta.pitfalls} empty="None this window." showLegend />
        </Panel>
        <Panel title="Most lopsided matchups" sub="Ranked by the lower end of the 95% interval, so thin cells can't win on luck.">
          <ul className="space-y-2">
            {data.meta.lopsided.map((m) => (
              <li key={`${m.legend}-${m.opponent}`} className="text-sm">
                <LegendName legend={m.legend} sub={<>beats {m.opponent} · <b className="text-ink">{pct(m.wr, 0)}</b> ({record(m.wins, m.losses, m.draws)}, floor {pct(m.lo, 0)})</>} />
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="Most feared and softest cards across the field"
        sub="Averaged over every snapshot legend, weighted by meta share. Share = how many of those legends see the same sign. A feared card usually marks a strong deck rather than being strong by itself."
        right={<Segmented value={mtype} onChange={setMtype} options={TYPES.map((t) => ({ value: t, label: t }))} />}>
        <div className="grid gap-3 md:grid-cols-2">
          <MetaThreatTable title={`Most feared ${mtype.toLowerCase()}s`} rows={data.meta.threats[mtype].feared} tone={C.divNeg} />
          <MetaThreatTable title={`Softest ${mtype.toLowerCase()}s`} rows={data.meta.threats[mtype].soft} tone={C.good} />
        </div>
      </Panel>

      <OutsideTheData />

      <Panel title="How to read this" sub="What the numbers can and cannot say">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Win rates only use events that publish full records. {n.wins_only_events} events in this window list wins but never losses, so their {n.wins_only_decks} decks still count for meta share, Top-8 conversion and card inclusion, but not for win rates.</li>
          <li>Gems and pitfalls are associations inside one legend, not proof that the card causes the result. Better players, bigger events and different builds all mix in. Trust a result most when the badge is Strong or the same card shows up for several legends.</li>
          <li>Scariest and easiest opposing cards weight each opponent's matchup by how often that opponent runs the card. Thin matchups are pulled toward the legend's own average ({10} pseudo-games). The "from" line shows which opponent drives the number: a scary card is usually the signature of a bad matchup.</li>
          <li>Sources: {n.sources.join('; ') || 'no matchup data'}.</li>
        </ul>
      </Panel>
    </div>
  )
}

/** Context from outside this dataset, from the December 4, 2026 research report. */
function OutsideTheData() {
  const items: { head: string; body: string; href: string; site: string }[] = [
    { head: 'The ban reshaped the field', body: 'Bans announced Nov 13 took effect Nov 23. The three most-played legends fell from 76% of decks at the Stuttgart Regional to 19% at Showdown Budapest, and 25 legends brought 10+ decks.', href: 'https://riftbound.zone/en/showdown-budapest-legends-evelynn-riven-bans/', site: 'riftbound.zone' },
    { head: 'Two Showdowns, two different metas', body: 'Ornn won Budapest unbeaten as one of only 4 Ornn players, and Irelia took 3 of the top 8. Evelynn won Manila in a mirror final but missed the Budapest top 16.', href: 'https://riftbound.zone/en/showdown-budapest-day-2-standings-legends/', site: 'riftbound.zone' },
    { head: 'Community tiers agree with the corrected win rates', body: "riftbound.gg's Dec 2 S tier (Irelia, Vex, Lillia, Kai'Sa, Kennen) lands within about 2 points of the full-record win rates here.", href: 'https://riftbound.gg/riftbound-meta-report-december-2-2026/', site: 'riftbound.gg' },
    { head: 'Shared Calm/Mind sideboard kit', body: 'Guides agree: Decree of Focus against Fury, Decree of Insight against Body units, Tomb-Raider Barbara against gear decks, and Not So Fast or Hush as counters.', href: 'https://shonentcg.com/blog/riftbound-nasus-deck-guide', site: 'shonentcg' },
  ]
  return (
    <Panel title="Outside the data" sub="Context from event coverage and community sites, as of December 4, 2026. Not computed from this dataset, so it won't change with the filters.">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {items.map((i) => (
          <a key={i.head} href={i.href} target="_blank" rel="noreferrer" className="rounded-xl border border-white/[0.07] bg-white/[0.015] p-3 transition-colors hover:border-white/20">
            <div className="text-sm font-semibold">{i.head}</div>
            <p className="mt-1 text-xs text-muted">{i.body}</p>
            <div className="mt-2 text-[11px] text-accent">{i.site} ↗</div>
          </a>
        ))}
      </div>
    </Panel>
  )
}
