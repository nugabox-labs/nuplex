import 'server-only'
import { db, query, queryOne } from '@/lib/db'
import { WATCHED_GROUPED_SQL } from '@/lib/watch'
import { TASTE_PROMPT_VERSION } from '@/lib/ai/taste'
import { formatAiringLabel } from '@/lib/airing-label'

// 화면이 읽는 유일한 데이터 원천. 여기서 Plex 를 호출하는 일은 없다 —
// sync 워커가 미리 채워둔 DB 와 로컬 이미지 파일만 본다.

export interface LibraryItem {
  ratingKey: string
  type: 'movie' | 'show'
  title: string
  originalTitle: string | null
  year: number | null
  summary: string | null
  tagline: string | null
  contentRating: string | null
  durationMs: number | null
  criticRating: number | null
  audienceRating: number | null
  studio: string | null
  childCount: number | null
  leafCount: number | null
  poster: string | null
  backdrop: string | null
  genres: string[]
  /** "Plex에서 보기" 딥링크. 서버에서 만들어 내려보낸다 — 클라이언트가 서버 id 를 알 필요가 없다. */
  plexUrl: string
  /**
   * 앱 셸이 Plex 앱으로 보낼 대상. **시리즈는 첫 화를 가리킨다.**
   *
   * Plex 앱의 딥링크는 `plex://watch/video` 하나뿐이고 그건 재생 명령이다. 시리즈를
   * 그대로 넘기면 재생 대기열을 못 만들어 실패하므로, 예전에는 셸이 시리즈를 웹으로
   * 돌렸다 — 영화만 앱에서 열리고 시리즈는 브라우저로 새는 이유였다.
   * 상세 페이지를 여는 딥링크는 Plex 에 없다(APK 의 등록 문자열이 둘뿐이다).
   * 그래서 "그 작품" 대신 **그 작품의 볼 수 있는 화**로 보낸다.
   */
  playUrl: string
  /** `playUrl` 이 가리키는 것의 종류. 시리즈면 `episode` 가 된다. */
  playType: string
  /** 카드 아래에 한 줄 덧붙일 말. "이어서 보기" 줄과 연재 중인 시즌에서 채운다 */
  badge?: string
  /**
   * 연재 카드의 방영 안내. 없으면 포스터와 제목만 보여 준다.
   * 문구 규칙은 `lib/airing-label.ts`.
   */
  airingLabel?: string
  /**
   * 카드를 눌렀을 때 갈 곳. 비어 있으면 `/title/<ratingKey>` 다.
   * 연재 중인 시즌은 `ratingKey` 가 시즌이라 작품 상세로 따로 보내야 한다.
   */
  href?: string
}

export interface Credit {
  name: string
  character: string | null
  thumb: string | null
}

export interface SeasonWithEpisodes {
  ratingKey: string
  seasonIndex: number | null
  title: string
  poster: string | null
  /** 시즌 표에는 연도가 없다. 그 시즌 첫 화의 방영일에서 뽑는다 */
  year: number | null
  episodes: {
    ratingKey: string
    episodeIndex: number | null
    title: string
    summary: string | null
    durationMs: number | null
    thumb: string | null
    airDate: string | null
    plexUrl: string
  }[]
}

interface ItemRow {
  rating_key: string
  type: 'movie' | 'show'
  title: string
  original_title: string | null
  year: number | null
  summary: string | null
  tagline: string | null
  content_rating: string | null
  duration_ms: number | null
  critic_rating: number | null
  audience_rating: number | null
  studio: string | null
  child_count: number | null
  leaf_count: number | null
  poster_file: string | null
  backdrop_file: string | null
  genres: string[] | null
  /** 시리즈일 때만 채워진다. ITEM_SELECT 의 곁가지 조회 결과 */
  first_episode_rating_key?: string | null
}

function mediaUrl(file: string | null): string | null {
  return file ? `/media/${file}` : null
}

/**
 * 시즌 이름. Plex 는 대개 "Season 1" 처럼 영문 기본값을 준다 — 그건 우리가 붙인 이름이 아니라
 * 자리표시자라서 한국어로 바꾼다. 사람이 따로 붙인 이름("특별편" 등)은 그대로 둔다.
 */
function seasonLabel(title: string, seasonIndex: number | null): string {
  if (!/^season\s*\d*$/i.test(title.trim())) return title
  if (seasonIndex === 0) return '스페셜'
  return seasonIndex === null ? title : `시즌 ${seasonIndex}`
}

// app.plex.tv 로 보내면 안 된다. 새 Plex 웹앱은 `#!/server/<id>/details?key=…` 를
// "Not found" 로 돌려준다(폰 · 데스크탑 양쪽에서 실측). 서버가 직접 서빙하는 웹앱
// (`<서버>/web/index.html`)은 같은 주소 모양을 그대로 받는다.
// 주소 문자열을 만들 뿐 Plex 를 호출하지는 않는다 — AGENTS §2 의 경계는 지킨다.
//
// **`PLEX_BASE_URL` 을 그대로 쓰면 안 된다.** 운영에서는 그 값이 사설 IP 다
// (같은 망에서 동기화를 빠르게 하려고). 그걸 링크에 박으면 밖에 있는 사람은
// 열지 못한다. 링크에는 바깥에서 닿는 주소(`PLEX_PUBLIC_URL`)를 쓴다.
function plexDeepLink(ratingKey: string): string {
  const baseUrl = (process.env.PLEX_PUBLIC_URL || process.env.PLEX_BASE_URL || '').replace(
    /\/+$/,
    '',
  )
  const serverId = process.env.PLEX_SERVER_ID ?? ''
  const key = encodeURIComponent(`/library/metadata/${ratingKey}`)
  return `${baseUrl}/web/index.html#!/server/${serverId}/details?key=${key}`
}

function toItem(row: ItemRow): LibraryItem {
  return {
    ratingKey: row.rating_key,
    type: row.type,
    title: row.title,
    originalTitle: row.original_title,
    year: row.year,
    summary: row.summary,
    tagline: row.tagline,
    contentRating: row.content_rating,
    durationMs: row.duration_ms,
    criticRating: row.critic_rating,
    audienceRating: row.audience_rating,
    studio: row.studio,
    childCount: row.child_count,
    leafCount: row.leaf_count,
    poster: mediaUrl(row.poster_file),
    backdrop: mediaUrl(row.backdrop_file),
    genres: row.genres?.filter(Boolean) ?? [],
    plexUrl: plexDeepLink(row.rating_key),
    playUrl: plexDeepLink(row.first_episode_rating_key ?? row.rating_key),
    playType: row.first_episode_rating_key ? 'episode' : row.type,
  }
}

// 장르는 별도 테이블이라 목록 조회마다 조인이 필요하다. 한 번에 배열로 접어서 가져온다.
const ITEM_SELECT = `
  SELECT m.rating_key, m.type, m.title, m.original_title, m.year, m.summary, m.tagline,
         m.content_rating, m.duration_ms, m.critic_rating, m.audience_rating, m.studio,
         m.child_count, m.leaf_count, m.poster_file, m.backdrop_file,
         ARRAY(
           SELECT g.name FROM media_item_genre mg
             JOIN genre g ON g.id = mg.genre_id
            WHERE mg.rating_key = m.rating_key
            ORDER BY mg.sort_order
         ) AS genres,
         -- 시리즈를 Plex 앱으로 보낼 때 쓸 첫 화. 시리즈가 아니면 NULL 이다.
         -- 스페셜(시즌 0)은 뒤로 미룬다 — 처음 보는 사람에게 보여줄 화가 아니다.
         (
           SELECT e.rating_key
             FROM episode e
            WHERE e.show_rating_key = m.rating_key
              AND e.deleted_at IS NULL
              AND e.season_index IS NOT NULL
              AND e.episode_index IS NOT NULL
            ORDER BY (e.season_index = 0), e.season_index, e.episode_index
            LIMIT 1
         ) AS first_episode_rating_key
    FROM media_item m
`

// --- 섹션 (Plex 의 라이브러리 분류를 그대로 쓴다) ----------------------------

export interface LibrarySection {
  id: number
  title: string
  /** "영화 | 한국" 의 앞쪽. 상단 메뉴의 묶음이 된다 */
  group: string
  /** 뒤쪽. 없으면 group 과 같다 */
  label: string
  count: number
}

/**
 * Plex 섹션 제목은 "영화 | 한국" 처럼 `구분 | 하위` 형식이다.
 * 이 규칙이 곧 사용자가 Plex 에서 보던 분류라, 우리가 새로 묶지 않고 그대로 따른다.
 */
function splitSectionTitle(title: string): { group: string; label: string } {
  const [group, sub] = title.split('|').map((part) => part.trim())
  return { group, label: sub || group }
}

// 화면에 놓을 순서. Plex 섹션 id 는 만든 순서라 그대로 쓰면 뒤죽박죽이다.
// 여기 없는 이름은 뒤에 붙는다 — 새 라이브러리를 만들어도 화면에서 사라지지 않는다.
const GROUP_ORDER = ['영화', '드라마', '애니', '예능', '다큐']
const LABEL_ORDER: Record<string, string[]> = {
  영화: ['한국', '외국', '고전', '뮤지컬'],
  드라마: ['한국', '외국', '일본', '중국'],
  애니: ['TVA', '극장판'],
}

function rankOf(order: string[], value: string): number {
  const index = order.indexOf(value)
  return index === -1 ? order.length : index
}

/** 섹션 정렬 기준. 홈 줄 · 상단 메뉴 · 시리즈 모음이 전부 이걸 쓴다. */
export function compareSectionTitles(a: string, b: string): number {
  const left = splitSectionTitle(a)
  const right = splitSectionTitle(b)

  const byGroup = rankOf(GROUP_ORDER, left.group) - rankOf(GROUP_ORDER, right.group)
  if (byGroup !== 0) return byGroup
  if (left.group !== right.group) return left.group.localeCompare(right.group, 'ko')

  const labels = LABEL_ORDER[left.group] ?? []
  const byLabel = rankOf(labels, left.label) - rankOf(labels, right.label)
  return byLabel !== 0 ? byLabel : left.label.localeCompare(right.label, 'ko')
}

export async function getSections(): Promise<LibrarySection[]> {
  const rows = await query<{ id: number; title: string; count: string }>(
    `SELECT s.id, s.title, count(m.rating_key) AS count
       FROM library_section s
       LEFT JOIN media_item m ON m.section_id = s.id AND m.deleted_at IS NULL
      GROUP BY s.id, s.title
      HAVING count(m.rating_key) > 0`,
  )
  return rows
    .map((row) => ({
      id: row.id,
      title: row.title,
      ...splitSectionTitle(row.title),
      count: Number(row.count),
    }))
    .sort((a, b) => compareSectionTitles(a.title, b.title))
}

export async function getSection(id: number): Promise<LibrarySection | null> {
  const sections = await getSections()
  return sections.find((section) => section.id === id) ?? null
}

/**
 * 상단 메뉴용으로 섹션을 구분(영화 · 드라마 · 애니 …)별로 묶는다.
 * 입력이 이미 compareSectionTitles 로 정렬돼 있다는 전제라 여기서 다시 정렬하지 않는다.
 */
export function groupSections(sections: LibrarySection[]): {
  group: string
  sections: LibrarySection[]
}[] {
  const groups: { group: string; sections: LibrarySection[] }[] = []
  for (const section of sections) {
    const existing = groups.find((g) => g.group === section.group)
    if (existing) existing.sections.push(section)
    else groups.push({ group: section.group, sections: [section] })
  }
  return groups
}

// --- 컬렉션 (Plex 에서 사람이 직접 묶은 시리즈 모음) --------------------------

export interface Collection {
  ratingKey: string
  title: string
  summary: string | null
  poster: string | null
  backdrop: string | null
  count: number
  /** 어느 라이브러리에 속한 컬렉션인지. 목록 화면의 소제목으로 쓴다 */
  sectionId: number
  sectionTitle: string
}

interface CollectionRow {
  rating_key: string
  title: string
  summary: string | null
  poster_file: string | null
  backdrop_file: string | null
  count: string
  section_id: number
  section_title: string
}

function toCollection(row: CollectionRow): Collection {
  return {
    ratingKey: row.rating_key,
    title: row.title,
    summary: row.summary,
    poster: mediaUrl(row.poster_file),
    backdrop: mediaUrl(row.backdrop_file),
    count: Number(row.count),
    sectionId: row.section_id,
    sectionTitle: row.section_title,
  }
}

// 실제로 우리 DB 에 있는 작품 수를 센다. Plex 의 child_count 는 제외 섹션 작품까지 포함할 수 있다.
const COLLECTION_SELECT = `
  SELECT c.rating_key, c.title, c.summary, c.poster_file, c.backdrop_file,
         c.section_id, s.title AS section_title,
         (SELECT count(*) FROM collection_item ci
            JOIN media_item m ON m.rating_key = ci.rating_key AND m.deleted_at IS NULL
           WHERE ci.collection_rating_key = c.rating_key) AS count
    FROM collection c
    JOIN library_section s ON s.id = c.section_id
`

export async function listCollections(sectionId?: number): Promise<Collection[]> {
  const rows = await query<CollectionRow>(
    `${COLLECTION_SELECT}
      WHERE c.deleted_at IS NULL
        ${sectionId ? 'AND c.section_id = $1' : ''}
      ORDER BY coalesce(c.title_sort, c.title)`,
    sectionId ? [sectionId] : [],
  )
  return rows
    .filter((row) => Number(row.count) > 0)
    .map(toCollection)
    .sort((a, b) => compareSectionTitles(a.sectionTitle, b.sectionTitle))
}

/**
 * 가로 줄에 쓰는 시리즈 모음. 들어올 때마다 섞는다 — 이름순으로 두면 앞쪽 몇 개만
 * 계속 보이고 뒤는 영영 안 보인다. 홈은 구분을 따지지 않고 통째로 섞고,
 * 분류 화면은 sectionId 로 그 구분 안에서만 섞는다.
 * 차례가 고정돼야 하는 자리는 /collections 목록이다.
 */
export async function listShuffledCollections(sectionId?: number): Promise<Collection[]> {
  const rows = await query<CollectionRow>(
    `${COLLECTION_SELECT}
      WHERE c.deleted_at IS NULL
        ${sectionId ? 'AND c.section_id = $1' : ''}
      ORDER BY random()`,
    sectionId ? [sectionId] : [],
  )
  return rows.filter((row) => Number(row.count) > 0).map(toCollection)
}

export async function getCollection(ratingKey: string): Promise<Collection | null> {
  const row = await queryOne<CollectionRow>(
    `${COLLECTION_SELECT} WHERE c.rating_key = $1 AND c.deleted_at IS NULL`,
    [ratingKey],
  )
  return row ? toCollection(row) : null
}

/** 컬렉션에 속한 작품. Plex 가 준 순서(대개 개봉순) 그대로. */
export async function getCollectionItems(ratingKey: string): Promise<LibraryItem[]> {
  const rows = await query<ItemRow>(
    `${ITEM_SELECT}
      JOIN collection_item ci ON ci.rating_key = m.rating_key
     WHERE ci.collection_rating_key = $1 AND m.deleted_at IS NULL
     ORDER BY ci.sort_order`,
    [ratingKey],
  )
  return rows.map(toItem)
}

/** 시리즈 모음 목록 화면 — 라이브러리별로 묶는다. */
export function groupCollectionsBySection(
  collections: Collection[],
): { sectionId: number; sectionTitle: string; collections: Collection[] }[] {
  const groups: { sectionId: number; sectionTitle: string; collections: Collection[] }[] = []
  for (const collection of collections) {
    const existing = groups.find((g) => g.sectionId === collection.sectionId)
    if (existing) existing.collections.push(collection)
    else
      groups.push({
        sectionId: collection.sectionId,
        sectionTitle: collection.sectionTitle,
        collections: [collection],
      })
  }
  return groups
}

/** 이 작품이 속한 컬렉션들. 상세 페이지의 "시리즈" 줄에 쓴다. */
export async function getCollectionsForItem(ratingKey: string): Promise<Collection[]> {
  const rows = await query<CollectionRow>(
    `${COLLECTION_SELECT}
      JOIN collection_item ci ON ci.collection_rating_key = c.rating_key
     WHERE ci.rating_key = $1 AND c.deleted_at IS NULL
     ORDER BY coalesce(c.title_sort, c.title)`,
    [ratingKey],
  )
  return rows.map(toCollection)
}

/** 홈 상단 히어로 — 배경 이미지가 있는 것 중 최근에 추가된 순. 자동으로 넘어간다. */
export async function getHeroItems(limit = 10): Promise<LibraryItem[]> {
  const rows = await query<ItemRow>(
    `${ITEM_SELECT}
      WHERE m.deleted_at IS NULL AND m.backdrop_file IS NOT NULL
      ORDER BY m.plex_added_at DESC NULLS LAST
      LIMIT $1`,
    [limit],
  )
  return rows.map(toItem)
}

export interface LibraryRow {
  key: string
  title: string
  /** 줄 제목을 누르면 갈 곳. 섹션 줄에만 있다 */
  href?: string
  items: LibraryItem[]
}

const ROW_SIZE = 20

/**
 * 홈 화면의 가로 줄들.
 * 맨 위 "최근 추가" 를 빼면 나머지는 전부 Plex 섹션 그대로다 — 우리가 새로 묶지 않는다.
 */
// 홈에 라이브러리 줄이 나오는 기본 차례. Plex 섹션 제목을 그대로 적는다 —
// 분류 이름은 우리가 새로 짓지 않는다(AGENTS §2). 여기 없는 섹션은 이 뒤에
// 원래 순서대로 붙으므로, 섹션이 새로 생겨도 화면에서 사라지지 않는다.
// 보는 사람이 이 순서를 직접 바꾼 경우는 화면 쪽에서 덮어쓴다(components/home-order-modal.tsx).
const HOME_SECTION_ORDER = [
  '영화 | 한국',
  '영화 | 외국',
  '드라마 | 한국',
  '예능',
  '애니 | TVA',
  '애니 | 극장판',
  '드라마 | 외국',
  '드라마 | 중국',
  '드라마 | 일본',
  '영화 | 뮤지컬',
  '영화 | 고전',
]

/** 제목 앞뒤 · 파이프 주변 공백이 달라도 같은 줄로 보게 맞춘다. */
function homeOrderIndex(title: string): number {
  const normalized = title.trim().replace(/\s*\|\s*/g, ' | ')
  const index = HOME_SECTION_ORDER.indexOf(normalized)
  return index === -1 ? HOME_SECTION_ORDER.length : index
}

/**
 * 라이브러리가 아닌 홈 줄들. 순서를 바꿀 수 있는 자리라 키와 이름을 한곳에 모아둔다 —
 * 홈 화면(app/(browse)/page.tsx)과 설정 창이 같은 목록을 봐야 차례가 어긋나지 않는다.
 * "이어서 보기" 는 여기 없다. 그 사람 것이라 늘 맨 위에 고정이다.
 */
export const FIXED_HOME_ROWS = [
  { key: 'featured', title: 'NUPLEX 에서 연재 중인 시리즈' },
  { key: 'recent', title: '최근 추가된 작품' },
  { key: 'collections', title: '시리즈 모음' },
]

/**
 * 홈 줄 차례로 정렬한 섹션 목록.
 * "홈 화면 설정" 창이 홈과 같은 기본 차례를 보여주려면 이 순서를 받아야 한다 —
 * 상단 메뉴가 쓰는 차례(compareSectionTitles)와 다르다.
 */
export function sortSectionsForHome(sections: LibrarySection[]): LibrarySection[] {
  return [...sections].sort((a, b) => homeOrderIndex(a.title) - homeOrderIndex(b.title))
}

/**
 * "최근 추가된 작품".
 *
 * 영화는 작품 그대로지만 **시리즈는 시즌 카드**다. 시리즈는 통째로 새로 들어오는 일보다
 * 새 화가 붙는 일이 훨씬 잦은데, 작품 단위로만 보면 그게 화면에 전혀 안 나타난다
 * (`media_item.plex_added_at` 은 시리즈를 처음 받은 날 그대로다). 그래서 시리즈는
 * "그 시즌에 마지막으로 들어온 화" 를 시각으로 삼고, 포스터 · 이름도 시즌 것을 쓴다.
 *
 * 작품 카드와 시즌 카드를 같이 내보내지 않는다 — 시리즈 하나가 두 번 나오면 줄이
 * 금세 같은 작품으로 찬다. 새로 들어온 시리즈는 "시즌 1" 로 보인다.
 *
 * 시즌 카드 만드는 법은 "연재 중인 시즌"(getFeaturedSeries)과 같다.
 */
export async function getRecentlyAdded(
  sectionId?: number,
  limit = ROW_SIZE,
): Promise<LibraryItem[]> {
  const section = sectionId ?? null

  const [movies, seasons] = await Promise.all([
    query<ItemRow & { added_at: Date | null }>(
      // 추가 시각은 ITEM_SELECT 에 없다. 시즌 쪽과 같은 자로 재야 하므로 따로 붙인다.
      `SELECT item.*, mi.plex_added_at AS added_at
         FROM (${ITEM_SELECT}
                WHERE m.deleted_at IS NULL AND m.type = 'movie'
                  AND ($1::int IS NULL OR m.section_id = $1)
              ) item
         JOIN media_item mi ON mi.rating_key = item.rating_key
        ORDER BY mi.plex_added_at DESC NULLS LAST
        LIMIT $2`,
      [section, limit],
    ),
    query<
      ItemRow & {
        added_at: Date | null
        season_rating_key: string
        season_title: string
        season_index: number | null
        season_poster_file: string | null
        season_first_episode: string | null
      }
    >(
      // 시즌을 먼저 좁힌 뒤에 작품 정보를 붙인다. 순서를 뒤집으면 분류 안의
      // 모든 시리즈에 대해 ITEM_SELECT 의 "첫 화 찾기" 가 돌아간다.
      `WITH season_added AS (
         SELECT se.rating_key, se.show_rating_key, se.title, se.season_index, se.poster_file,
                MAX(e.plex_added_at) AS added_at
           FROM season se
           JOIN media_item show ON show.rating_key = se.show_rating_key
            AND show.deleted_at IS NULL
            AND ($1::int IS NULL OR show.section_id = $1)
           JOIN episode e ON e.season_rating_key = se.rating_key AND e.deleted_at IS NULL
          WHERE se.deleted_at IS NULL
          GROUP BY se.rating_key
       ),
       -- 시리즈당 가장 최근 시즌 한 장만. 시리즈가 통째로 들어오면 모든 시즌의 추가 시각이
       -- 같아서, 안 그러면 줄 하나가 그 시리즈의 시즌 목록이 되어 버린다.
       newest AS (
         SELECT DISTINCT ON (show_rating_key) *
           FROM season_added
          ORDER BY show_rating_key, added_at DESC NULLS LAST
       ),
       top_seasons AS (
         SELECT * FROM newest ORDER BY added_at DESC NULLS LAST LIMIT $2
       )
       SELECT item.*, sa.added_at,
              sa.rating_key AS season_rating_key, sa.title AS season_title,
              sa.season_index, sa.poster_file AS season_poster_file,
              (
                SELECT e.rating_key FROM episode e
                 WHERE e.season_rating_key = sa.rating_key AND e.deleted_at IS NULL
                   AND e.episode_index IS NOT NULL
                 ORDER BY e.episode_index LIMIT 1
              ) AS season_first_episode
         FROM top_seasons sa
         JOIN (${ITEM_SELECT} WHERE m.deleted_at IS NULL) item
           ON item.rating_key = sa.show_rating_key
        ORDER BY sa.added_at DESC NULLS LAST`,
      [section, limit],
    ),
  ])

  const cards = [
    ...movies.map((row) => ({ addedAt: row.added_at, item: toItem(row) })),
    ...seasons.map((row) => ({
      addedAt: row.added_at,
      item: {
        ...toItem(row),
        // 카드 하나가 시즌 하나다. 링크만 작품 상세로 돌린다.
        ratingKey: row.season_rating_key,
        href: `/title/${row.rating_key}`,
        poster: mediaUrl(row.season_poster_file) ?? mediaUrl(row.poster_file),
        // 시즌 이름이 "시즌 1" 일 수 있어 작품명은 제목 자리에 그대로 둔다.
        badge: seasonLabel(row.season_title, row.season_index),
        plexUrl: plexDeepLink(row.season_rating_key),
        playUrl: plexDeepLink(
          row.season_first_episode ?? row.first_episode_rating_key ?? row.rating_key,
        ),
        playType:
          row.season_first_episode || row.first_episode_rating_key ? 'episode' : row.type,
      } satisfies LibraryItem,
    })),
  ]

  cards.sort((a, b) => (b.addedAt?.getTime() ?? 0) - (a.addedAt?.getTime() ?? 0))
  return cards.slice(0, limit).map((card) => card.item)
}

/**
 * "가장 인기있는 작품" — 본 사람이 많은 순(database/0017_popularity.sql).
 * 점수는 sync 워커가 시청 기록에서 세어 둔다. 여기서는 읽기만 한다.
 * 아무도 안 본 작품은 넣지 않는다 — 0점끼리 줄 세우면 그냥 최근 추가순이 된다.
 */
export async function getPopular(sectionId?: number, limit = ROW_SIZE): Promise<LibraryItem[]> {
  const rows = await query<ItemRow>(
    `${ITEM_SELECT}
      WHERE m.deleted_at IS NULL AND m.popularity > 0
        AND ($1::int IS NULL OR m.section_id = $1)
      ORDER BY m.popularity DESC, m.plex_added_at DESC NULLS LAST
      LIMIT $2`,
    [sectionId ?? null, limit],
  )
  return rows.map(toItem)
}

export async function getHomeRows(): Promise<LibraryRow[]> {
  const [recent, sections] = await Promise.all([getRecentlyAdded(), getSections()])

  const sectionRows = await Promise.all(
    sections.map(async (section) => ({
      key: `section-${section.id}`,
      title: section.title,
      href: `/library/${section.id}`,
      items: (
        await query<ItemRow>(
          `${ITEM_SELECT}
            WHERE m.deleted_at IS NULL AND m.section_id = $1
            ORDER BY m.plex_added_at DESC NULLS LAST LIMIT $2`,
          [section.id, ROW_SIZE],
        )
      ).map(toItem),
    })),
  )

  sectionRows.sort((a, b) => homeOrderIndex(a.title) - homeOrderIndex(b.title))

  return [
    { key: 'recent', title: '최근 추가된 작품', items: recent },
    ...sectionRows,
  ].filter(
    (row) => row.items.length > 0,
  )
}

// --- 이어서 보기 (프로필별) ---------------------------------------------------
//
// Plex 에서 남의 재생 위치(viewOffset)는 못 가져온다 — `/library/onDeck` 은 accountID 를
// 조용히 무시하고, 공유 친구의 토큰은 얻을 방법이 없다(database/0007_watch_history.sql).
// 그래서 "37분 남음" 이 아니라 **마지막으로 본 화의 다음 화**를 보여준다.
//
// 영화는 넣지 않는다. 기록에 남았다는 건 다 봤다는 뜻이라 이어볼 것이 없다.

/** 이 프로필이 보다 만 시리즈. 마지막으로 본 시각이 최근인 순. */
export async function getContinueWatching(profileId: number, limit = 20): Promise<LibraryItem[]> {
  const rows = await query<ItemRow & { next_season: number; next_episode: number }>(
    `WITH last_watched AS (
       -- 시리즈마다 이 사람이 마지막으로 본 화
       SELECT DISTINCT ON (h.show_rating_key)
              h.show_rating_key, h.viewed_at, e.season_index, e.episode_index
         FROM watch_history h
         JOIN episode e ON e.rating_key = h.rating_key
        WHERE h.type = 'episode'
          AND h.plex_account_id = (SELECT plex_account_id FROM profile WHERE id = $1)
          AND e.season_index IS NOT NULL AND e.episode_index IS NOT NULL
        ORDER BY h.show_rating_key, h.viewed_at DESC
     ),
     next_up AS (
       -- 그 다음 화. 없으면(다 봤으면) 이 시리즈는 줄에서 빠진다
       SELECT DISTINCT ON (l.show_rating_key)
              l.show_rating_key, l.viewed_at, e.season_index, e.episode_index
         FROM last_watched l
         JOIN episode e ON e.show_rating_key = l.show_rating_key AND e.deleted_at IS NULL
        WHERE e.season_index IS NOT NULL AND e.episode_index IS NOT NULL
          AND (e.season_index, e.episode_index) > (l.season_index, l.episode_index)
        ORDER BY l.show_rating_key, e.season_index, e.episode_index
     )
     SELECT item.*, n.season_index AS next_season, n.episode_index AS next_episode
       FROM next_up n
       JOIN LATERAL (
         ${ITEM_SELECT} WHERE m.rating_key = n.show_rating_key AND m.deleted_at IS NULL
       ) item ON true
      ORDER BY n.viewed_at DESC
      LIMIT $2`,
    [profileId, limit],
  )

  return rows.map((row) => ({
    ...toItem(row),
    badge:
      row.next_season === 0
        ? `스페셜 ${row.next_episode}화부터`
        : `시즌 ${row.next_season} · ${row.next_episode}화부터`,
  }))
}

// --- 내 취향 (프로필별 시청 기록) --------------------------------------------
//
// 숫자 · 후보 · 장르별 추천을 뽑는 조회는 `lib/watch.ts` 에 있다. sync 워커가 취향 분석을
// 미리 돌리는데 이 파일은 'server-only' 라 워커가 import 하면 죽기 때문이다(AGENTS.md §4).
// 여기 남은 것은 **포스터까지 붙은 화면용 형태**를 만드는 것들뿐이다.

export interface WatchedItem extends LibraryItem {
  /** 이 작품에서 본 편수. 같은 화를 다시 봤으면 다시 센다 */
  viewCount: number
  lastViewedAt: Date
}

/** 이 프로필이 본 작품. 마지막으로 본 것이 앞에 온다. */
export async function getWatchedItems(profileId: number, limit = 200): Promise<WatchedItem[]> {
  const rows = await query<ItemRow & { view_count: string; last_viewed_at: Date }>(
    `${WATCHED_GROUPED_SQL}
     SELECT item.*, g.view_count, g.last_viewed_at
       FROM grouped g
       JOIN LATERAL (
         ${ITEM_SELECT} WHERE m.rating_key = g.item_key AND m.deleted_at IS NULL
       ) item ON true
      ORDER BY g.last_viewed_at DESC
      LIMIT $2`,
    [profileId, limit],
  )

  return rows.map((row) => ({
    ...toItem(row),
    viewCount: Number(row.view_count),
    lastViewedAt: row.last_viewed_at,
  }))
}

/** 키 목록으로 작품을 가져온다. 넘긴 차례를 그대로 지킨다 — 추천 순서가 곧 의미다. */
export async function getItemsByKeys(ratingKeys: string[]): Promise<LibraryItem[]> {
  if (ratingKeys.length === 0) return []

  const rows = await query<ItemRow>(
    `${ITEM_SELECT} WHERE m.rating_key = ANY($1) AND m.deleted_at IS NULL`,
    [ratingKeys],
  )
  const byKey = new Map(rows.map((row) => [row.rating_key, toItem(row)]))
  return ratingKeys.map((key) => byKey.get(key)).filter((item): item is LibraryItem => Boolean(item))
}

// --- 담아둔 취향 분석 읽기 -----------------------------------------------------
//
// 만드는 일은 sync 워커가 한다(sync/taste.ts). 화면은 담긴 것을 읽어 포스터만 붙인다 —
// 딥시크 응답이 30초~1분이라 화면 그리는 길에 둘 수 없다.

/**
 * 취향 줄을 켜고 끄는 열쇠. 홈 화면 설정이 이 키를 `home_hidden_rows` 에 넣고 뺀다 —
 * 표를 새로 만들지 않으려고 이미 있는 "숨긴 줄" 자리를 그대로 쓴다(database/0011).
 */
export const TASTE_ROW_KEY = 'taste'

export interface TasteView {
  summary: string
  tags: string[]
  /** "○○님이 볼 만한 작품" 줄 */
  picks: LibraryItem[]
  /** 장르마다 한 줄씩. 홈의 라이브러리 줄 사이에 끼워 넣는다 */
  genreRows: { genre: string; items: LibraryItem[] }[]
}

export async function getTaste(profileId: number): Promise<TasteView | null> {
  const row = await queryOne<{
    summary: string
    tags: string[]
    picks: string[]
    genre_picks: { genre: string; ratingKeys: string[] }[]
    prompt_version: number
  }>(
    `SELECT summary, tags, picks, genre_picks, prompt_version
       FROM profile_taste WHERE profile_id = $1`,
    [profileId],
  )
  // 판이 다른 것은 없는 셈 친다. 워커가 다음 주기에 새로 만든다(lib/ai/taste.ts).
  if (!row || row.prompt_version !== TASTE_PROMPT_VERSION) return null

  // 담긴 키를 한 번에 부풀린 뒤 줄마다 나눠 담는다 — 줄 수만큼 조회하지 않는다.
  const genrePicks = row.genre_picks ?? []
  const all = await getItemsByKeys([
    ...row.picks,
    ...genrePicks.flatMap((entry) => entry.ratingKeys),
  ])
  const byKey = new Map(all.map((item) => [item.ratingKey, item]))
  const pick = (keys: string[]) =>
    keys.map((key) => byKey.get(key)).filter((item): item is LibraryItem => Boolean(item))

  return {
    summary: row.summary,
    tags: row.tags,
    picks: pick(row.picks),
    genreRows: genrePicks
      .map((entry) => ({ genre: entry.genre, items: pick(entry.ratingKeys) }))
      .filter((entry) => entry.items.length > 0),
  }
}

// --- 연재 중인 시리즈 (관리자가 고른다) --------------------------------------
//
// Plex 는 "지금 연재 중인가" 를 모른다. media_item 에 컬럼을 붙이면 sync 가 덮어쓰므로
// featured_series 에 따로 담는다(database/0005_featured_series.sql).

interface AiringColumns {
  air_days: string[] | null
  air_time: string | null
  channel: string | null
  schedule_label: string | null
}

function applyAiring(item: LibraryItem, row: AiringColumns): LibraryItem {
  const airingLabel = formatAiringLabel({
    scheduleLabel: row.schedule_label,
    airDays: row.air_days,
    airTime: row.air_time,
    channel: row.channel,
  })
  return airingLabel ? { ...item, airingLabel } : item
}

/** 홈 최상단 줄. 관리자가 켠 작품과 시즌을, 정한 순서대로 섞어서. */
export async function getFeaturedSeries(): Promise<LibraryItem[]> {
  type Ordered = { sort_order: number; created_at: Date }
  type FeaturedRow = ItemRow & Ordered & AiringColumns

  const [shows, seasons] = await Promise.all([
    query<FeaturedRow>(
      `SELECT item.*, f.sort_order, f.created_at,
              f.air_days, f.air_time, f.channel, f.schedule_label
         FROM (${ITEM_SELECT} WHERE m.deleted_at IS NULL) item
         JOIN featured_series f ON f.rating_key = item.rating_key`,
    ),
    // 시즌은 작품 정보를 그대로 쓰고 포스터 · 이름만 시즌 것으로 덮는다.
    query<
      FeaturedRow & {
        season_rating_key: string
        season_title: string
        season_index: number | null
        season_poster_file: string | null
        season_first_episode: string | null
      }
    >(
      `SELECT item.*, f.sort_order, f.created_at,
              f.air_days, f.air_time, f.channel, f.schedule_label,
              se.rating_key AS season_rating_key, se.title AS season_title,
              se.season_index, se.poster_file AS season_poster_file,
              (
                SELECT e.rating_key FROM episode e
                 WHERE e.season_rating_key = se.rating_key AND e.deleted_at IS NULL
                   AND e.episode_index IS NOT NULL
                 ORDER BY e.episode_index LIMIT 1
              ) AS season_first_episode
         FROM featured_season f
         JOIN season se ON se.rating_key = f.rating_key
         JOIN (${ITEM_SELECT} WHERE m.deleted_at IS NULL) item
           ON item.rating_key = se.show_rating_key
        WHERE se.deleted_at IS NULL`,
    ),
  ])

  const items = [
    ...shows.map((row) => ({ row, item: applyAiring(toItem(row), row) })),
    ...seasons.map((row) => {
      const label = seasonLabel(row.season_title, row.season_index)
      return {
        row,
        item: applyAiring(
          {
            ...toItem(row),
            // 카드 하나가 시즌 하나다. 링크만 작품 상세로 돌린다.
            ratingKey: row.season_rating_key,
            href: `/title/${row.rating_key}`,
            poster: mediaUrl(row.season_poster_file) ?? mediaUrl(row.poster_file),
            // 시즌 이름이 "시즌 1" 일 수 있어 작품명은 제목 자리에 그대로 둔다.
            badge: label,
            plexUrl: plexDeepLink(row.season_rating_key),
            playUrl: plexDeepLink(row.season_first_episode ?? row.first_episode_rating_key ?? row.rating_key),
            playType: row.season_first_episode || row.first_episode_rating_key ? 'episode' : row.type,
          },
          row,
        ),
      }
    }),
  ]

  items.sort(
    (a, b) =>
      a.row.sort_order - b.row.sort_order ||
      new Date(b.row.created_at).getTime() - new Date(a.row.created_at).getTime(),
  )
  return items.map((entry) => entry.item)
}

export interface CatalogEntry {
  sectionTitle: string
  type: 'movie' | 'show'
  title: string
  originalTitle: string | null
  year: number | null
  /** 시리즈의 시즌 수 · 화 수 */
  childCount: number | null
  leafCount: number | null
}

/** 전체 작품 목록. AI 스킬이 한 번에 읽어 "OO 있어?" 를 푼다(docs/MCP.md "스킬"). */
export async function getCatalog(): Promise<CatalogEntry[]> {
  const rows = await query<{
    section_title: string
    type: 'movie' | 'show'
    title: string
    original_title: string | null
    year: number | null
    child_count: number | null
    leaf_count: number | null
  }>(
    `SELECT s.title AS section_title, m.type, m.title, m.original_title, m.year,
            m.child_count, m.leaf_count
       FROM media_item m JOIN library_section s ON s.id = m.section_id
      WHERE m.deleted_at IS NULL
      ORDER BY coalesce(m.title_sort, m.title)`,
  )
  return rows
    .map((row) => ({
      sectionTitle: row.section_title,
      type: row.type,
      title: row.title,
      originalTitle: row.original_title,
      year: row.year,
      childCount: row.child_count,
      leafCount: row.leaf_count,
    }))
    .sort((a, b) => compareSectionTitles(a.sectionTitle, b.sectionTitle))
}

export interface NewEpisodes {
  showRatingKey: string
  showTitle: string
  seasonTitle: string
  /** 관리자가 연재 중으로 켠 작품 · 시즌인가 */
  ongoing: boolean
  /** 이 기간에 들어온 화 번호. 번호가 없는 화는 빠진다 */
  episodes: number[]
  count: number
  latestAddedAt: string
}

/**
 * 최근 N일 안에 새 화가 들어온 시즌. MCP 의 "연재 새 화" 가 읽는다(docs/MCP.md).
 * 연재 중(featured_series · featured_season)인 것을 앞에 둔다.
 */
export async function getNewEpisodes(days: number, ongoingOnly = false, limit = 30): Promise<NewEpisodes[]> {
  const rows = await query<{
    show_rating_key: string
    show_title: string
    season_title: string | null
    season_index: number | null
    ongoing: boolean
    episodes: (number | null)[]
    count: string
    latest: Date
  }>(
    `WITH grouped AS (
       SELECT m.rating_key AS show_rating_key, m.title AS show_title,
              se.title AS season_title, e.season_index,
              (EXISTS (SELECT 1 FROM featured_series f WHERE f.rating_key = m.rating_key)
                OR EXISTS (SELECT 1 FROM featured_season f WHERE f.rating_key = e.season_rating_key)
              ) AS ongoing,
              array_agg(e.episode_index ORDER BY e.episode_index) AS episodes,
              count(*) AS count,
              max(e.plex_added_at) AS latest
         FROM episode e
         JOIN media_item m ON m.rating_key = e.show_rating_key AND m.deleted_at IS NULL
         LEFT JOIN season se ON se.rating_key = e.season_rating_key
        WHERE e.deleted_at IS NULL
          AND e.plex_added_at >= now() - make_interval(days => $1)
        GROUP BY m.rating_key, m.title, se.title, e.season_index, e.season_rating_key
     )
     SELECT * FROM grouped
      WHERE ongoing OR NOT $2::boolean
      ORDER BY ongoing DESC, latest DESC
      LIMIT $3`,
    [days, ongoingOnly, limit],
  )

  return rows.map((row) => ({
    showRatingKey: row.show_rating_key,
    showTitle: row.show_title,
    seasonTitle: seasonLabel(row.season_title ?? `Season ${row.season_index ?? ''}`, row.season_index),
    ongoing: row.ongoing,
    episodes: row.episodes.filter((n): n is number => n !== null),
    count: Number(row.count),
    latestAddedAt: row.latest.toISOString(),
  }))
}

export interface AdminSeason {
  ratingKey: string
  title: string
  year: number | null
  poster: string | null
  featured: boolean
  /** 동기화가 넣은 방영 문구. 켠 행이 아니면 null. 이 화면에서는 고치지 않는다. */
  airingLabel: string | null
}

export interface AdminShow {
  ratingKey: string
  title: string
  year: number | null
  poster: string | null
  sectionTitle: string
  featured: boolean
  airingLabel: string | null
  seasons: AdminSeason[]
}

/** 관리자 화면 — 시리즈 전체에 연재 여부를 얹는다. 켠 것이 위로 온다. */
export async function listShowsForAdmin(): Promise<AdminShow[]> {
  const [rows, seasonRows] = await Promise.all([
    query<{
      rating_key: string
      title: string
      year: number | null
      poster_file: string | null
      section_title: string
      featured: boolean
      air_days: string[] | null
      air_time: string | null
      channel: string | null
      schedule_label: string | null
    }>(
      `SELECT m.rating_key, m.title, m.year, m.poster_file, s.title AS section_title,
              (f.rating_key IS NOT NULL) AS featured,
              f.air_days, f.air_time, f.channel, f.schedule_label
         FROM media_item m
         JOIN library_section s ON s.id = m.section_id
         LEFT JOIN featured_series f ON f.rating_key = m.rating_key
        WHERE m.deleted_at IS NULL AND m.type = 'show'
        ORDER BY (f.rating_key IS NOT NULL) DESC, f.sort_order,
                 coalesce(m.title_sort, m.title)`,
    ),
    // 시즌은 453편 전체를 한 번에 받아 작품별로 접는다. 시즌마다 물으면 곧 수백 번이다.
    query<{
      rating_key: string
      show_rating_key: string
      title: string
      season_index: number | null
      poster_file: string | null
      year: number | null
      featured: boolean
      air_days: string[] | null
      air_time: string | null
      channel: string | null
      schedule_label: string | null
    }>(
      `SELECT se.rating_key, se.show_rating_key, se.title, se.season_index, se.poster_file,
              (f.rating_key IS NOT NULL) AS featured,
              f.air_days, f.air_time, f.channel, f.schedule_label,
              (
                SELECT EXTRACT(YEAR FROM min(e.originally_available_at))::int
                  FROM episode e
                 WHERE e.season_rating_key = se.rating_key AND e.deleted_at IS NULL
              ) AS year
         FROM season se
         LEFT JOIN featured_season f ON f.rating_key = se.rating_key
        WHERE se.deleted_at IS NULL
        ORDER BY se.season_index NULLS LAST`,
    ),
  ])

  const bySeries = new Map<string, AdminSeason[]>()
  for (const row of seasonRows) {
    const list = bySeries.get(row.show_rating_key) ?? []
    list.push({
      ratingKey: row.rating_key,
      title: seasonLabel(row.title, row.season_index),
      year: row.year,
      poster: mediaUrl(row.poster_file),
      featured: row.featured,
      airingLabel: formatAiringLabel({
        scheduleLabel: row.schedule_label,
        airDays: row.air_days,
        airTime: row.air_time,
        channel: row.channel,
      }),
    })
    bySeries.set(row.show_rating_key, list)
  }

  return rows.map((row) => ({
    ratingKey: row.rating_key,
    title: row.title,
    year: row.year,
    poster: mediaUrl(row.poster_file),
    sectionTitle: row.section_title,
    featured: row.featured,
    airingLabel: formatAiringLabel({
      scheduleLabel: row.schedule_label,
      airDays: row.air_days,
      airTime: row.air_time,
      channel: row.channel,
    }),
    seasons: bySeries.get(row.rating_key) ?? [],
  }))
}

/** 연재 표시를 켜고 끈다. 작품과 시즌은 담기는 표가 다르다. */
export async function setFeatured(
  ratingKey: string,
  featured: boolean,
  kind: 'show' | 'season' = 'show',
): Promise<void> {
  const table = kind === 'season' ? 'featured_season' : 'featured_series'
  if (featured) {
    await db.query(`INSERT INTO ${table} (rating_key) VALUES ($1) ON CONFLICT DO NOTHING`, [
      ratingKey,
    ])
    return
  }
  await db.query(`DELETE FROM ${table} WHERE rating_key = $1`, [ratingKey])
}

export type SortKey = 'added' | 'title' | 'year' | 'rating'

const SORT_SQL: Record<SortKey, string> = {
  added: 'm.plex_added_at DESC NULLS LAST',
  // 정렬은 DB 의 ko-KR ICU 콜레이션을 그대로 탄다(한글 · 영문 · 숫자 섞여도 자연스럽게)
  title: 'coalesce(m.title_sort, m.title) ASC',
  year: 'm.year DESC NULLS LAST',
  rating: 'coalesce(m.audience_rating, m.critic_rating) DESC NULLS LAST',
}

/** 영화 · 시리즈 목록 페이지. */
export async function listItems(options: {
  type?: 'movie' | 'show'
  sectionId?: number
  sort?: SortKey
  page?: number
  pageSize?: number
}): Promise<{ items: LibraryItem[]; total: number }> {
  const { type, sectionId, sort = 'added', page = 1, pageSize = 60 } = options
  const conditions = ['m.deleted_at IS NULL']
  const params: unknown[] = []

  if (type) {
    params.push(type)
    conditions.push(`m.type = $${params.length}`)
  }
  if (sectionId) {
    params.push(sectionId)
    conditions.push(`m.section_id = $${params.length}`)
  }

  const where = conditions.join(' AND ')
  const countRow = await queryOne<{ count: string }>(
    `SELECT count(*) FROM media_item m WHERE ${where}`,
    params,
  )

  params.push(pageSize, (page - 1) * pageSize)
  const rows = await query<ItemRow>(
    `${ITEM_SELECT} WHERE ${where}
      ORDER BY ${SORT_SQL[sort]}
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  )

  return { items: rows.map(toItem), total: Number(countRow?.count ?? 0) }
}

export async function getItem(ratingKey: string): Promise<LibraryItem | null> {
  const row = await queryOne<ItemRow>(
    `${ITEM_SELECT} WHERE m.rating_key = $1 AND m.deleted_at IS NULL`,
    [ratingKey],
  )
  return row ? toItem(row) : null
}

export async function getCredits(
  ratingKey: string,
): Promise<{ directors: string[]; writers: string[]; cast: Credit[] }> {
  const rows = await query<{
    role: 'director' | 'writer' | 'actor'
    name: string
    character: string | null
    thumb_file: string | null
  }>(
    `SELECT c.role, p.name, c.character, p.thumb_file
       FROM credit c JOIN person p ON p.id = c.person_id
      WHERE c.rating_key = $1
      ORDER BY c.sort_order`,
    [ratingKey],
  )

  return {
    directors: rows.filter((r) => r.role === 'director').map((r) => r.name),
    writers: rows.filter((r) => r.role === 'writer').map((r) => r.name),
    cast: rows
      .filter((r) => r.role === 'actor')
      .map((r) => ({ name: r.name, character: r.character, thumb: mediaUrl(r.thumb_file) })),
  }
}

/** 시리즈 상세의 시즌 · 에피소드. 에피소드를 한 번에 읽어 시즌별로 접는다. */
export async function getSeasons(showRatingKey: string): Promise<SeasonWithEpisodes[]> {
  const seasons = await query<{
    rating_key: string
    season_index: number | null
    title: string
    poster_file: string | null
  }>(
    `SELECT rating_key, season_index, title, poster_file
       FROM season
      WHERE show_rating_key = $1 AND deleted_at IS NULL
      ORDER BY season_index NULLS LAST`,
    [showRatingKey],
  )

  const episodes = await query<{
    rating_key: string
    season_rating_key: string | null
    season_index: number | null
    episode_index: number | null
    title: string
    summary: string | null
    duration_ms: number | null
    thumb_file: string | null
    originally_available_at: Date | null
  }>(
    `SELECT rating_key, season_rating_key, season_index, episode_index, title, summary,
            duration_ms, thumb_file, originally_available_at
       FROM episode
      WHERE show_rating_key = $1 AND deleted_at IS NULL
      ORDER BY season_index NULLS LAST, episode_index NULLS LAST`,
    [showRatingKey],
  )

  return seasons.map((s) => {
    const mine = episodes.filter((e) =>
      // 에피소드가 시즌에 안 붙어 있는 경우가 있어 시즌 번호로도 맞춰본다.
      e.season_rating_key ? e.season_rating_key === s.rating_key : e.season_index === s.season_index,
    )
    const firstAired = mine.find((e) => e.originally_available_at)?.originally_available_at ?? null

    return {
    ratingKey: s.rating_key,
    seasonIndex: s.season_index,
    title: seasonLabel(s.title, s.season_index),
    poster: mediaUrl(s.poster_file),
    year: firstAired ? new Date(firstAired).getFullYear() : null,
    episodes: mine
      .map((e) => ({
        ratingKey: e.rating_key,
        episodeIndex: e.episode_index,
        title: e.title,
        summary: e.summary,
        durationMs: e.duration_ms,
        thumb: mediaUrl(e.thumb_file),
        airDate: e.originally_available_at
          ? new Date(e.originally_available_at).toISOString().slice(0, 10)
          : null,
        plexUrl: plexDeepLink(e.rating_key),
      })),
    }
  })
}

/** 제목 · 원제 · 출연진 부분일치 검색. */
export async function searchItems(term: string, limit = 40): Promise<LibraryItem[]> {
  const trimmed = term.trim()
  if (trimmed.length === 0) return []

  const rows = await query<ItemRow>(
    `${ITEM_SELECT}
      WHERE m.deleted_at IS NULL
        AND (
          m.title ILIKE '%' || $1 || '%'
          OR m.original_title ILIKE '%' || $1 || '%'
          OR EXISTS (
            SELECT 1 FROM credit c JOIN person p ON p.id = c.person_id
             WHERE c.rating_key = m.rating_key AND p.name ILIKE '%' || $1 || '%'
          )
        )
      ORDER BY
        -- 제목이 검색어로 시작하는 것을 먼저 보여준다
        (m.title ILIKE $1 || '%') DESC,
        m.plex_added_at DESC NULLS LAST
      LIMIT $2`,
    [trimmed, limit],
  )
  return rows.map(toItem)
}

/** 제목이 걸리는 컬렉션. 검색 결과 위쪽에 따로 보여준다. */
export async function searchCollections(term: string, limit = 8): Promise<Collection[]> {
  const trimmed = term.trim()
  if (trimmed.length === 0) return []

  const rows = await query<CollectionRow>(
    `${COLLECTION_SELECT}
      WHERE c.deleted_at IS NULL AND c.title ILIKE '%' || $1 || '%'
      ORDER BY (c.title ILIKE $1 || '%') DESC, coalesce(c.title_sort, c.title)
      LIMIT $2`,
    [trimmed, limit],
  )
  return rows.filter((row) => Number(row.count) > 0).map(toCollection)
}

/** 마지막 동기화 상태 — 화면 하단에 표시한다. */
export async function getLastSync(): Promise<{ finishedAt: Date; status: string } | null> {
  return queryOne<{ finishedAt: Date; status: string }>(
    `SELECT finished_at AS "finishedAt", status FROM sync_run
      WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1`,
  )
}
