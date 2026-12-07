import { createHash, timingSafeEqual } from 'node:crypto'
import { verifyAdminValue } from './auth/session'
import {
  canonicalAirDays,
  formatAiringLabel,
  isAirTime,
  parseAirDays,
  type AiringFields,
  type AirDay,
} from './airing-label'

// 홈 "NUPLEX 에서 연재 중인 시리즈" 를 외부에서 맞춘다.
// Plex 동기화 워커와는 별개다. 워커는 이 표를 만들지 않는다(AGENTS §2 백업 대상).

const MAX_ITEMS = 200
const MAX_ALIASES = 20
const MAX_TEXT = 300
const MAX_CHANNEL = 40
const MAX_LABEL = 80
const AIR_DAY_LIMIT = 7

export interface Sql {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>
}

export function normalizeTitle(value: string): string {
  return value.normalize('NFC').trim()
}

/** SHA-256 다이제스트끼리 견준다. 길이가 달라도 비교 시간이 비밀 길이에 기대지 않는다. */
export function tokensEqual(provided: string, expected: string): boolean {
  const left = createHash('sha256').update(provided).digest()
  const right = createHash('sha256').update(expected).digest()
  return timingSafeEqual(left, right)
}

export function readBearerToken(header: string | null): string | null {
  if (!header) return null
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header.trim())
  return match ? match[1] : null
}

/**
 * 비어 있거나 공백만 있으면 null. 그 경우 Bearer 인증은 꺼진다.
 * 점 표기(`process.env.NAME`)는 Next 가 빌드 값으로 바꿀 수 있어 괄호로 읽는다.
 * 이 토큰은 이미지를 만든 뒤에 NAS `.env` 에 사람이 넣는다.
 */
export function readFeaturedSyncToken(): string | null {
  const value = process.env['FEATURED_SYNC_TOKEN']
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

export async function authorizeFeaturedSync(input: {
  authorization: string | null
  adminCookie: string | undefined
}): Promise<boolean> {
  const expected = readFeaturedSyncToken()
  const provided = readBearerToken(input.authorization)
  if (expected && provided !== null && tokensEqual(provided, expected)) return true
  return verifyAdminValue(input.adminCookie)
}

export interface SyncItem extends AiringFields {
  index: number
  title: string
  year: number | null
  sectionId: number | null
  /** 있으면 featured_season. 없으면 featured_series. `season.season_index` 다. */
  season: number | null
  aliases: string[]
}

export interface ShowRow {
  ratingKey: string
  title: string
  originalTitle: string | null
  year: number | null
  sectionId: number
}

export interface SeasonRow {
  ratingKey: string
  showRatingKey: string
  seasonIndex: number | null
  title: string
}

export interface CurrentRow extends AiringFields {
  ratingKey: string
  sortOrder: number
  /** 홈과 같이, sort_order 가 같을 때 나중 것이 앞이다. 없으면 0. */
  createdAt?: number
  title: string | null
  year: number | null
  sectionId: number | null
  season: number | null
}

export interface Snapshot {
  shows: ShowRow[]
  seasons: SeasonRow[]
  series: CurrentRow[]
  seasonFeatured: CurrentRow[]
}

export interface ShowCandidate {
  kind: 'show'
  ratingKey: string
  title: string
  originalTitle: string | null
  year: number | null
  sectionId: number
}

export interface SeasonCandidate {
  kind: 'season'
  ratingKey: string
  title: string
  season: number | null
  showRatingKey: string
}

export type MatchCandidate = ShowCandidate | SeasonCandidate

export interface SyncEntry extends AiringFields {
  index: number
  title: string
  kind: 'series' | 'season'
  ratingKey: string
  showRatingKey: string
  matchedTitle: string
  year: number | null
  sectionId: number
  season: number | null
  sortOrder: number
  airingLabel: string | null
}

export interface SyncEnabled extends SyncEntry {
  action: 'insert' | 'update'
}

export interface DisabledEntry extends AiringFields {
  kind: 'series' | 'season'
  ratingKey: string
  title: string | null
  year: number | null
  sectionId: number | null
  season: number | null
  sortOrder: number
  airingLabel: string | null
}

/** 지우지 않고 남긴 행. `sortOrder` 는 요청 뒤에 붙인 뒤의 순서다. */
export interface SkippedDelete extends DisabledEntry {
  reason: string
}

const SKIP_DELETE_REASON =
  '요청 중 맞추지 못한 항목이 있어 이 행은 지우지 않았습니다.'

export interface FailedEntry {
  index: number
  title: string
  year: number | null
  sectionId: number | null
  season: number | null
  reason: string
  candidates: MatchCandidate[]
}

export interface UnresolvedEntry {
  index: number
  title: string
  year: number | null
  sectionId: number | null
  season: number | null
  reason: string
  matchedShow?: { ratingKey: string; title: string; year: number | null; sectionId: number }
  candidates?: ShowCandidate[]
}

export interface FeaturedSyncResult {
  dryRun: boolean
  enabled: SyncEnabled[]
  unchanged: SyncEntry[]
  disabled: DisabledEntry[]
  skippedDeletes: SkippedDelete[]
  failed: FailedEntry[]
  unresolved: UnresolvedEntry[]
}

interface Resolved {
  item: SyncItem
  kind: 'series' | 'season'
  ratingKey: string
  showRatingKey: string
  matchedTitle: string
  year: number | null
  sectionId: number
  season: number | null
}

interface WriteRow extends AiringFields {
  ratingKey: string
  sortOrder: number
}

export interface FeaturedPlan {
  result: FeaturedSyncResult
  seriesKeys: string[]
  seasonKeys: string[]
  seriesWrites: WriteRow[]
  seasonWrites: WriteRow[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

function trimmed(value: string): string | null {
  const text = value.trim()
  return text ? text : null
}

function airingOf(fields: AiringFields): AiringFields & { airingLabel: string | null } {
  return { ...fields, airingLabel: formatAiringLabel(fields) }
}

function sameAiring(a: AiringFields, b: AiringFields): boolean {
  return (
    a.airTime === b.airTime &&
    a.channel === b.channel &&
    a.scheduleLabel === b.scheduleLabel &&
    (a.airDays ?? []).join('\0') === (b.airDays ?? []).join('\0')
  )
}

function showCandidate(show: ShowRow): ShowCandidate {
  return {
    kind: 'show',
    ratingKey: show.ratingKey,
    title: show.title,
    originalTitle: show.originalTitle,
    year: show.year,
    sectionId: show.sectionId,
  }
}

function namesOf(show: ShowRow): string[] {
  const names = [normalizeTitle(show.title)]
  if (show.originalTitle) {
    const original = normalizeTitle(show.originalTitle)
    if (original && !names.includes(original)) names.push(original)
  }
  return names.filter(Boolean)
}

export function parseFeaturedSyncBody(
  body: unknown,
): { ok: true; dryRun: boolean; items: SyncItem[] } | { ok: false; error: string } {
  if (!isRecord(body)) return { ok: false, error: '본문은 객체여야 합니다.' }
  if (!Array.isArray(body.items)) return { ok: false, error: 'items 배열이 필요합니다.' }
  if (body.items.length > MAX_ITEMS) {
    return { ok: false, error: `items 는 ${MAX_ITEMS}개까지만 받습니다.` }
  }
  if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') {
    return { ok: false, error: 'dryRun 은 true 또는 false 여야 합니다.' }
  }

  const items: SyncItem[] = []
  for (let index = 0; index < body.items.length; index += 1) {
    const raw = body.items[index]
    const parsed = parseItem(index, raw)
    if (!parsed.ok) return parsed
    items.push(parsed.item)
  }

  return { ok: true, dryRun: body.dryRun === true, items }
}

function parseItem(
  index: number,
  raw: unknown,
): { ok: true; item: SyncItem } | { ok: false; error: string } {
  const where = `items[${index}]`
  if (!isRecord(raw)) return { ok: false, error: `${where} 가 객체가 아닙니다.` }

  if (typeof raw.title !== 'string' || !normalizeTitle(raw.title)) {
    return { ok: false, error: `${where}.title 이 비어 있습니다.` }
  }
  if (normalizeTitle(raw.title).length > MAX_TEXT) {
    return { ok: false, error: `${where}.title 이 너무 깁니다.` }
  }

  let year: number | null = null
  if (raw.year !== undefined) {
    if (!isInt(raw.year) || raw.year < 1800 || raw.year > 2100) {
      return { ok: false, error: `${where}.year 는 1800 부터 2100 사이의 정수여야 합니다.` }
    }
    year = raw.year
  }

  let sectionId: number | null = null
  if (raw.sectionId !== undefined) {
    if (!isInt(raw.sectionId) || raw.sectionId < 1 || raw.sectionId > 2_147_483_647) {
      return { ok: false, error: `${where}.sectionId 는 양의 정수여야 합니다.` }
    }
    sectionId = raw.sectionId
  }

  let season: number | null = null
  if (raw.season !== undefined) {
    if (!isInt(raw.season) || raw.season < 0 || raw.season > 999) {
      return { ok: false, error: `${where}.season 은 0 이상 999 이하의 정수여야 합니다.` }
    }
    season = raw.season
  }

  const aliases: string[] = []
  if (raw.aliases !== undefined) {
    if (!Array.isArray(raw.aliases) || raw.aliases.length > MAX_ALIASES) {
      return {
        ok: false,
        error: `${where}.aliases 는 문자열을 ${MAX_ALIASES}개까지 담은 배열이어야 합니다.`,
      }
    }
    for (let aliasIndex = 0; aliasIndex < raw.aliases.length; aliasIndex += 1) {
      const alias = raw.aliases[aliasIndex]
      if (typeof alias !== 'string' || !normalizeTitle(alias)) {
        return { ok: false, error: `${where}.aliases[${aliasIndex}] 가 비어 있습니다.` }
      }
      if (normalizeTitle(alias).length > MAX_TEXT) {
        return { ok: false, error: `${where}.aliases[${aliasIndex}] 가 너무 깁니다.` }
      }
      aliases.push(alias.trim())
    }
  }

  const airing = parseAiring(where, raw)
  if (!airing.ok) return airing

  return {
    ok: true,
    item: {
      index,
      title: raw.title.trim(),
      year,
      sectionId,
      season,
      aliases,
      ...airing.fields,
    },
  }
}

function parseAiring(
  where: string,
  raw: Record<string, unknown>,
): { ok: true; fields: AiringFields } | { ok: false; error: string } {
  let airDays: AirDay[] | null = null
  if (raw.airDays !== undefined && raw.airDays !== null) {
    if (!Array.isArray(raw.airDays) || raw.airDays.length > AIR_DAY_LIMIT) {
      return { ok: false, error: `${where}.airDays 는 요일 글자 배열이어야 합니다.` }
    }
    const days: string[] = []
    for (const day of raw.airDays) {
      if (typeof day !== 'string') {
        return { ok: false, error: `${where}.airDays 는 월화수목금토일 중 하나여야 합니다.` }
      }
      days.push(day)
    }
    const parsed = parseAirDays(days)
    if (!parsed.ok) {
      return { ok: false, error: `${where}.airDays 는 월화수목금토일 중 하나여야 합니다.` }
    }
    airDays = parsed.days
  }

  let airTime: string | null = null
  if (raw.airTime !== undefined && raw.airTime !== null) {
    if (typeof raw.airTime !== 'string' || !isAirTime(raw.airTime)) {
      return { ok: false, error: `${where}.airTime 은 HH:MM 이어야 합니다.` }
    }
    airTime = raw.airTime
  }

  let channel: string | null = null
  if (raw.channel !== undefined && raw.channel !== null) {
    if (typeof raw.channel !== 'string') {
      return { ok: false, error: `${where}.channel 은 문자열이어야 합니다.` }
    }
    const text = trimmed(raw.channel)
    if (text && text.length > MAX_CHANNEL) {
      return { ok: false, error: `${where}.channel 이 너무 깁니다.` }
    }
    channel = text
  }

  let scheduleLabel: string | null = null
  if (raw.scheduleLabel !== undefined && raw.scheduleLabel !== null) {
    if (typeof raw.scheduleLabel !== 'string') {
      return { ok: false, error: `${where}.scheduleLabel 은 문자열이어야 합니다.` }
    }
    const text = trimmed(raw.scheduleLabel)
    if (text && text.length > MAX_LABEL) {
      return { ok: false, error: `${where}.scheduleLabel 이 너무 깁니다.` }
    }
    scheduleLabel = text
  }

  return { ok: true, fields: { airDays, airTime, channel, scheduleLabel } }
}

function locate(item: SyncItem, shows: ShowRow[], seasons: SeasonRow[]):
  | { ok: true; resolved: Resolved }
  | { ok: false; failed?: FailedEntry; unresolved?: UnresolvedEntry } {
  const needles = [item.title, ...item.aliases]
    .map(normalizeTitle)
    .filter((name, nameIndex, all) => name && all.indexOf(name) === nameIndex)

  const titled = shows.filter((show) => namesOf(show).some((name) => needles.includes(name)))
  const narrowed = titled.filter((show) => {
    if (item.year !== null && show.year !== item.year) return false
    if (item.sectionId !== null && show.sectionId !== item.sectionId) return false
    return true
  })

  const base = {
    index: item.index,
    title: item.title,
    year: item.year,
    sectionId: item.sectionId,
    season: item.season,
  }

  if (narrowed.length === 0) {
    return {
      ok: false,
      unresolved: {
        ...base,
        reason:
          titled.length > 0
            ? '제목은 있으나 연도 · 섹션 조건에 맞는 작품이 없습니다.'
            : '라이브러리에서 작품을 찾지 못했습니다.',
        candidates: titled.length > 0 ? titled.map(showCandidate) : undefined,
      },
    }
  }

  if (narrowed.length > 1) {
    return {
      ok: false,
      failed: {
        ...base,
        reason: `같은 제목의 작품이 ${narrowed.length}개라 고르지 못했습니다.`,
        candidates: narrowed.map(showCandidate),
      },
    }
  }

  const show = narrowed[0]
  if (item.season === null) {
    return {
      ok: true,
      resolved: {
        item,
        kind: 'series',
        ratingKey: show.ratingKey,
        showRatingKey: show.ratingKey,
        matchedTitle: show.title,
        year: show.year,
        sectionId: show.sectionId,
        season: null,
      },
    }
  }

  const hits = seasons.filter(
    (season) => season.showRatingKey === show.ratingKey && season.seasonIndex === item.season,
  )
  if (hits.length === 0) {
    return {
      ok: false,
      unresolved: {
        ...base,
        reason: `작품은 찾았지만 시즌 ${item.season}이 없습니다.`,
        matchedShow: {
          ratingKey: show.ratingKey,
          title: show.title,
          year: show.year,
          sectionId: show.sectionId,
        },
      },
    }
  }
  if (hits.length > 1) {
    return {
      ok: false,
      failed: {
        ...base,
        reason: `시즌 ${item.season}이 ${hits.length}개라 고르지 못했습니다.`,
        candidates: hits.map((season) => ({
          kind: 'season' as const,
          ratingKey: season.ratingKey,
          title: season.title,
          season: season.seasonIndex,
          showRatingKey: season.showRatingKey,
        })),
      },
    }
  }

  return {
    ok: true,
    resolved: {
      item,
      kind: 'season',
      ratingKey: hits[0].ratingKey,
      showRatingKey: show.ratingKey,
      matchedTitle: show.title,
      year: show.year,
      sectionId: show.sectionId,
      season: item.season,
    },
  }
}

function entryOf(resolved: Resolved): SyncEntry {
  return {
    index: resolved.item.index,
    title: resolved.item.title,
    kind: resolved.kind,
    ratingKey: resolved.ratingKey,
    showRatingKey: resolved.showRatingKey,
    matchedTitle: resolved.matchedTitle,
    year: resolved.year,
    sectionId: resolved.sectionId,
    season: resolved.season,
    sortOrder: resolved.item.index,
    ...airingOf(resolved.item),
  }
}

function disabledOf(kind: 'series' | 'season', row: CurrentRow): DisabledEntry {
  return {
    kind,
    ratingKey: row.ratingKey,
    title: row.title,
    year: row.year,
    sectionId: row.sectionId,
    season: row.season,
    sortOrder: row.sortOrder,
    ...airingOf(row),
  }
}

export function buildFeaturedSyncPlan(
  request: { dryRun: boolean; items: SyncItem[] },
  snapshot: Snapshot,
): FeaturedPlan {
  const enabled: SyncEnabled[] = []
  const unchanged: SyncEntry[] = []
  const failed: FailedEntry[] = []
  const unresolved: UnresolvedEntry[] = []
  const seen = new Set<string>()
  const seriesKeys: string[] = []
  const seasonKeys: string[] = []
  const seriesWrites: WriteRow[] = []
  const seasonWrites: WriteRow[] = []

  const current = {
    series: new Map(snapshot.series.map((row) => [row.ratingKey, row])),
    season: new Map(snapshot.seasonFeatured.map((row) => [row.ratingKey, row])),
  }

  for (const item of request.items) {
    const located = locate(item, snapshot.shows, snapshot.seasons)
    if (!located.ok) {
      if (located.failed) failed.push(located.failed)
      if (located.unresolved) unresolved.push(located.unresolved)
      continue
    }

    const resolved = located.resolved
    const identity = `${resolved.kind}:${resolved.ratingKey}`
    if (seen.has(identity)) {
      failed.push({
        index: item.index,
        title: item.title,
        year: item.year,
        sectionId: item.sectionId,
        season: item.season,
        reason: '같은 항목이 목록 앞쪽에 이미 있습니다.',
        candidates: [],
      })
      continue
    }
    seen.add(identity)

    const entry = entryOf(resolved)
    const table = resolved.kind === 'series' ? current.series : current.season
    const existing = table.get(resolved.ratingKey)
    const write: WriteRow = {
      ratingKey: resolved.ratingKey,
      sortOrder: entry.sortOrder,
      airDays: entry.airDays,
      airTime: entry.airTime,
      channel: entry.channel,
      scheduleLabel: entry.scheduleLabel,
    }
    const keys = resolved.kind === 'series' ? seriesKeys : seasonKeys
    const writes = resolved.kind === 'series' ? seriesWrites : seasonWrites
    keys.push(resolved.ratingKey)

    if (!existing) {
      enabled.push({ ...entry, action: 'insert' })
      writes.push(write)
      continue
    }
    if (existing.sortOrder !== entry.sortOrder || !sameAiring(existing, entry)) {
      enabled.push({ ...entry, action: 'update' })
      writes.push(write)
      continue
    }
    unchanged.push(entry)
  }

  const desiredSeries = new Set(seriesKeys)
  const desiredSeasons = new Set(seasonKeys)
  const removed = [
    ...snapshot.series
      .filter((row) => !desiredSeries.has(row.ratingKey))
      .map((row) => ({ kind: 'series' as const, row })),
    ...snapshot.seasonFeatured
      .filter((row) => !desiredSeasons.has(row.ratingKey))
      .map((row) => ({ kind: 'season' as const, row })),
  ]
  // 홈과 같은 순서. sort_order 가 같으면 나중에 켠 행이 앞이다.
  removed.sort(
    (a, b) => a.row.sortOrder - b.row.sortOrder || (b.row.createdAt ?? 0) - (a.row.createdAt ?? 0),
  )

  const skipDeletes = failed.length > 0 || unresolved.length > 0
  const disabled: DisabledEntry[] = []
  const skippedDeletes: SkippedDelete[] = []
  if (skipDeletes) {
    // 요청이 0..length-1 을 차지한다. 남긴 행은 그 뒤에, 서로 간의 순서는 유지한다.
    removed.forEach((entry, index) => {
      const sortOrder = request.items.length + index
      skippedDeletes.push({
        ...disabledOf(entry.kind, entry.row),
        sortOrder,
        reason: SKIP_DELETE_REASON,
      })
      if (entry.row.sortOrder === sortOrder) return
      const write: WriteRow = {
        ratingKey: entry.row.ratingKey,
        sortOrder,
        airDays: entry.row.airDays,
        airTime: entry.row.airTime,
        channel: entry.row.channel,
        scheduleLabel: entry.row.scheduleLabel,
      }
      if (entry.kind === 'series') seriesWrites.push(write)
      else seasonWrites.push(write)
    })
  } else {
    disabled.push(...removed.map((entry) => disabledOf(entry.kind, entry.row)))
  }

  return {
    result: {
      dryRun: request.dryRun,
      enabled,
      unchanged,
      disabled,
      skippedDeletes,
      failed,
      unresolved,
    },
    seriesKeys,
    seasonKeys,
    seriesWrites,
    seasonWrites,
  }
}

async function retainOnly(
  client: Sql,
  table: 'featured_series' | 'featured_season',
  keys: string[],
): Promise<void> {
  if (keys.length === 0) {
    await client.query(`DELETE FROM ${table}`)
    return
  }
  await client.query(`DELETE FROM ${table} WHERE rating_key <> ALL($1::text[])`, [keys])
}

async function upsert(
  client: Sql,
  table: 'featured_series' | 'featured_season',
  rows: WriteRow[],
): Promise<void> {
  for (const row of rows) {
    await client.query(
      `INSERT INTO ${table} (rating_key, sort_order, air_days, air_time, channel, schedule_label)
       VALUES ($1, $2, $3::text[], $4, $5, $6)
       ON CONFLICT (rating_key) DO UPDATE
       SET sort_order = EXCLUDED.sort_order,
           air_days = EXCLUDED.air_days,
           air_time = EXCLUDED.air_time,
           channel = EXCLUDED.channel,
           schedule_label = EXCLUDED.schedule_label`,
      [row.ratingKey, row.sortOrder, row.airDays, row.airTime, row.channel, row.scheduleLabel],
    )
  }
}

function asText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text ? text : null
}

function asTime(value: unknown): number {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string' || typeof value === 'number') {
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? 0 : time
  }
  return 0
}

function asInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return Number(value)
  return null
}

function asDays(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const days = value.filter((day): day is string => typeof day === 'string')
  return days.length > 0 ? days : null
}

function mapCurrent(row: Record<string, unknown>, season: number | null): CurrentRow {
  return {
    ratingKey: String(row.rating_key),
    sortOrder: asInt(row.sort_order) ?? 0,
    createdAt: asTime(row.created_at),
    title: asText(row.title),
    year: asInt(row.year),
    sectionId: asInt(row.section_id),
    season,
    airDays: canonicalAirDays(asDays(row.air_days)),
    airTime: asText(row.air_time),
    channel: asText(row.channel),
    scheduleLabel: asText(row.schedule_label),
  }
}

function rowsOf(result: { rows: unknown[] }): Record<string, unknown>[] {
  return result.rows.filter(isRecord)
}

async function loadSnapshot(client: Sql): Promise<Snapshot> {
  const [shows, seasons, series, seasonFeatured] = await Promise.all([
    client.query(
      `SELECT rating_key, title, original_title, year, section_id
         FROM media_item
        WHERE deleted_at IS NULL AND type = 'show'
        ORDER BY rating_key`,
    ),
    client.query(
      `SELECT rating_key, show_rating_key, season_index, title
         FROM season
        WHERE deleted_at IS NULL
        ORDER BY show_rating_key, season_index NULLS LAST, rating_key`,
    ),
    client.query(
      `SELECT f.rating_key, f.sort_order, f.created_at, f.air_days, f.air_time, f.channel,
              f.schedule_label, m.title, m.year, m.section_id
         FROM featured_series f
         LEFT JOIN media_item m ON m.rating_key = f.rating_key`,
    ),
    client.query(
      `SELECT f.rating_key, f.sort_order, f.created_at, f.air_days, f.air_time, f.channel,
              f.schedule_label, se.season_index, m.title, m.year, m.section_id
         FROM featured_season f
         LEFT JOIN season se ON se.rating_key = f.rating_key
         LEFT JOIN media_item m ON m.rating_key = se.show_rating_key`,
    ),
  ])

  return {
    shows: rowsOf(shows).map((row) => ({
      ratingKey: String(row.rating_key),
      title: typeof row.title === 'string' ? row.title : '',
      originalTitle: asText(row.original_title),
      year: asInt(row.year),
      sectionId: asInt(row.section_id) ?? 0,
    })),
    seasons: rowsOf(seasons).map((row) => ({
      ratingKey: String(row.rating_key),
      showRatingKey: String(row.show_rating_key),
      seasonIndex: asInt(row.season_index),
      title: typeof row.title === 'string' ? row.title : '',
    })),
    series: rowsOf(series).map((row) => mapCurrent(row, null)),
    seasonFeatured: rowsOf(seasonFeatured).map((row) => mapCurrent(row, asInt(row.season_index))),
  }
}

export async function runFeaturedSync(
  client: Sql,
  body: unknown,
): Promise<{ status: 400; error: string } | { status: 200; result: FeaturedSyncResult }> {
  const parsed = parseFeaturedSyncBody(body)
  if (!parsed.ok) return { status: 400, error: parsed.error }

  await client.query('BEGIN')
  try {
    const snapshot = await loadSnapshot(client)
    const plan = buildFeaturedSyncPlan(parsed, snapshot)
    if (!parsed.dryRun) {
      const skipDeletes = plan.result.failed.length > 0 || plan.result.unresolved.length > 0
      if (!skipDeletes) {
        await retainOnly(client, 'featured_series', plan.seriesKeys)
        await retainOnly(client, 'featured_season', plan.seasonKeys)
      }
      await upsert(client, 'featured_series', plan.seriesWrites)
      await upsert(client, 'featured_season', plan.seasonWrites)
    }
    await client.query(parsed.dryRun ? 'ROLLBACK' : 'COMMIT')
    return { status: 200, result: plan.result }
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // 연결이 이미 끊겼으면 롤백도 실패한다. 처음 오류를 올린다.
    }
    throw error
  }
}
