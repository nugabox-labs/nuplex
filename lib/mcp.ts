import 'server-only'
import { after } from 'next/server'
import { findAdminPartner, getOrCreateConversation, sendMessage } from '@/lib/chat'
import {
  getFeaturedSeries,
  getItem,
  getNewEpisodes,
  getRecentlyAdded,
  getSeasons,
  getSections,
  listItems,
  searchCollections,
  searchItems,
  type LibraryItem,
} from '@/lib/library'
import { findProfileByEmail, getCurrentProfile, type Profile } from '@/lib/profiles'

// ChatGPT · Claude 에 붙이는 MCP 도구들(docs/MCP.md).
//
// 키도 OAuth 도 없다. 웹 관문과 같은 값 — **프로필 가입 이메일** — 하나로 사람을 가린다.
// 서버는 아무것도 기억하지 않고, 모든 도구가 `email` 을 받는다. 대화 첫머리에 모델이
// 한 번 묻고 그 뒤로는 알아서 실어 보낸다(initialize 의 instructions 가 그렇게 시킨다).

export const SERVER_INSTRUCTIONS = [
  'NUPLEX 는 내부 사용자용 Plex 라이브러리 카탈로그다.',
  '도구를 처음 쓰기 전에 사용자에게 NUPLEX(Plex)에 가입한 이메일을 한 번 묻고, nuplex_whoami 로 확인한다.',
  '확인된 이메일은 이 대화가 끝날 때까지 모든 도구의 email 에 그대로 넣는다. 다시 묻지 않는다.',
  '작품 링크(url)는 사용자에게 그대로 보여준다.',
  '"연재가 올라오면 알려줘" 같은 요청은 nuplex_new_episodes 를 쓰고, 정기적으로 확인하려면',
  '사용자의 예약 작업(ChatGPT Tasks · Claude 예약 작업)에 이 도구 호출을 걸도록 안내한다.',
].join('\n')

const EMAIL = {
  type: 'string',
  description: '사용자의 NUPLEX(Plex) 가입 이메일. 대화 처음에 한 번 물어 확인한 값을 계속 쓴다.',
}

interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[] }
  annotations: { readOnlyHint: boolean; openWorldHint: false }
  run: (args: Record<string, unknown>, profile: Profile) => Promise<unknown>
}

function siteUrl(path: string): string {
  return `${(process.env.SITE_URL || 'https://nuplex.nugabox.com').replace(/\/+$/, '')}${path}`
}

/** 모델에 넘길 작품 한 줄. 포스터 · 딥링크 같은 화면용 값은 뺀다. */
function brief(item: LibraryItem) {
  return {
    ratingKey: item.href ? item.href.replace('/title/', '') : item.ratingKey,
    title: item.title,
    originalTitle: item.originalTitle ?? undefined,
    type: item.type === 'movie' ? '영화' : '시리즈',
    year: item.year ?? undefined,
    genres: item.genres.length > 0 ? item.genres : undefined,
    rating: item.audienceRating ?? item.criticRating ?? undefined,
    note: item.badge,
    url: siteUrl(item.href ?? `/title/${item.ratingKey}`),
  }
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback
}

/** 섹션 이름("드라마 | 한국" · "한국 드라마" · "드라마")을 id 로. 못 찾으면 undefined. */
async function resolveSection(value: unknown): Promise<number | undefined | 'unknown'> {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const wanted = value.replace(/[\s|]/g, '')
  const sections = await getSections()
  const hit =
    sections.find((s) => s.title.replace(/[\s|]/g, '') === wanted) ??
    sections.find((s) => `${s.label}${s.group}`.replace(/\s/g, '') === wanted) ??
    sections.find((s) => s.group === wanted && s.label === s.group)
  return hit?.id ?? 'unknown'
}

const SECTION = {
  type: 'string',
  description: '라이브러리 분류. nuplex_libraries 가 돌려준 이름(예: "드라마 | 한국"). 비우면 전체.',
}

export const TOOLS: ToolDef[] = [
  {
    name: 'nuplex_whoami',
    title: '사용자 확인',
    description: '이메일로 NUPLEX 사용자를 확인한다. 대화에서 도구를 처음 쓸 때 부른다.',
    inputSchema: { type: 'object', properties: { email: EMAIL }, required: ['email'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (_args, profile) => ({ name: profile.name, message: `${profile.name} 님으로 확인했습니다.` }),
  },
  {
    name: 'nuplex_libraries',
    title: '라이브러리 목록',
    description: 'NUPLEX 의 라이브러리 분류(영화 | 한국 · 드라마 | 외국 …)와 작품 수.',
    inputSchema: { type: 'object', properties: { email: EMAIL }, required: ['email'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () => (await getSections()).map((s) => ({ name: s.title, count: s.count })),
  },
  {
    name: 'nuplex_search',
    title: '작품 검색',
    description: '제목 · 원제 · 출연진 이름으로 작품과 컬렉션을 찾는다. "OO 있어?" 같은 질문에 쓴다.',
    inputSchema: {
      type: 'object',
      properties: {
        email: EMAIL,
        query: { type: 'string', description: '검색어' },
        limit: { type: 'integer', minimum: 1, maximum: 40, default: 15 },
      },
      required: ['email', 'query'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (args) => {
      const term = text(args.query, '')
      if (!term) throw new Error('검색어를 넣어 주세요.')
      const [items, collections] = await Promise.all([
        searchItems(term, clampInt(args.limit, 1, 40, 15)),
        searchCollections(term, 5),
      ])
      return {
        items: items.map(brief),
        collections: collections.map((c) => ({
          title: c.title,
          count: c.count,
          url: siteUrl(`/collection/${c.ratingKey}`),
        })),
      }
    },
  },
  {
    name: 'nuplex_browse',
    title: '목록 보기',
    description: '분류별 작품 목록. 정렬은 added(최근 추가) · title · year · rating.',
    inputSchema: {
      type: 'object',
      properties: {
        email: EMAIL,
        section: SECTION,
        type: { type: 'string', enum: ['movie', 'show'], description: '영화만 · 시리즈만' },
        sort: { type: 'string', enum: ['added', 'title', 'year', 'rating'], default: 'added' },
        page: { type: 'integer', minimum: 1, default: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
      required: ['email'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (args) => {
      const sectionId = await resolveSection(args.section)
      if (sectionId === 'unknown') throw new Error('없는 분류입니다. nuplex_libraries 로 이름을 확인해 주세요.')
      const sort = ['added', 'title', 'year', 'rating'].includes(String(args.sort))
        ? (args.sort as 'added' | 'title' | 'year' | 'rating')
        : 'added'
      const { items, total } = await listItems({
        sectionId,
        type: args.type === 'movie' || args.type === 'show' ? args.type : undefined,
        sort,
        page: clampInt(args.page, 1, 1000, 1),
        pageSize: clampInt(args.limit, 1, 50, 20),
      })
      return { total, items: items.map(brief) }
    },
  },
  {
    name: 'nuplex_recent',
    title: '최근 추가',
    description: '최근에 들어온 영화와 새 화가 들어온 시즌. 홈의 "최근 추가" 줄과 같다.',
    inputSchema: {
      type: 'object',
      properties: {
        email: EMAIL,
        section: SECTION,
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
      required: ['email'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (args) => {
      const sectionId = await resolveSection(args.section)
      if (sectionId === 'unknown') throw new Error('없는 분류입니다. nuplex_libraries 로 이름을 확인해 주세요.')
      return (await getRecentlyAdded(sectionId, clampInt(args.limit, 1, 50, 20))).map(brief)
    },
  },
  {
    name: 'nuplex_title',
    title: '작품 상세',
    description: '작품 하나의 줄거리 · 시즌 · 화 수. ratingKey 는 다른 도구 결과에 있다.',
    inputSchema: {
      type: 'object',
      properties: { email: EMAIL, ratingKey: { type: 'string' } },
      required: ['email', 'ratingKey'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (args) => {
      const item = await getItem(text(args.ratingKey, ''))
      if (!item) throw new Error('없는 작품입니다.')
      const seasons = item.type === 'show' ? await getSeasons(item.ratingKey) : []
      return {
        ...brief(item),
        summary: item.summary ?? undefined,
        studio: item.studio ?? undefined,
        seasons: seasons.map((s) => ({
          title: s.title,
          episodes: s.episodes.length,
          lastEpisode: s.episodes.at(-1)?.episodeIndex ?? undefined,
        })),
      }
    },
  },
  {
    name: 'nuplex_ongoing',
    title: '연재 중인 작품',
    description: '관리자가 "연재 중" 으로 표시한 작품 · 시즌 목록.',
    inputSchema: { type: 'object', properties: { email: EMAIL }, required: ['email'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async () => (await getFeaturedSeries()).map(brief),
  },
  {
    name: 'nuplex_new_episodes',
    title: '연재 새 화',
    description:
      '최근 N일 안에 새 화가 올라온 시리즈 · 시즌. 연재 중인 것이 앞에 온다. ' +
      '"연재 올라오면 알려줘" 를 예약 작업으로 걸 때 이 도구를 부른다.',
    inputSchema: {
      type: 'object',
      properties: {
        email: EMAIL,
        days: { type: 'integer', minimum: 1, maximum: 60, default: 7 },
        ongoingOnly: { type: 'boolean', default: false, description: '연재 중으로 표시된 것만' },
        title: { type: 'string', description: '이 제목이 들어간 작품만' },
      },
      required: ['email'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: async (args) => {
      const rows = await getNewEpisodes(clampInt(args.days, 1, 60, 7), args.ongoingOnly === true, 100)
      const filter = text(args.title, '').toLowerCase()
      return rows
        .filter((row) => !filter || row.showTitle.toLowerCase().includes(filter))
        .slice(0, 30)
        .map((row) => ({ ...row, url: siteUrl(`/title/${row.showRatingKey}`) }))
    },
  },
  {
    name: 'nuplex_request',
    title: '작품 신청',
    description:
      '관리자에게 작품을 올려 달라고 신청한다. 웹의 "관리자에게 작품 신청하기" 채팅으로 들어간다. ' +
      '보내기 전에 nuplex_search 로 이미 있는지 확인하고, 신청 내용을 사용자에게 확인받는다.',
    inputSchema: {
      type: 'object',
      properties: {
        email: EMAIL,
        kind: { type: 'string', description: '영화 · 드라마 · 예능 · 애니 등' },
        title: { type: 'string', description: '작품 제목' },
        details: { type: 'string', description: '원하는 회차 · 개봉/방영 시기 등' },
      },
      required: ['email', 'title'],
    },
    annotations: { readOnlyHint: false, openWorldHint: false },
    run: async (args, profile) => {
      const title = text(args.title, '')
      if (!title) throw new Error('제목을 넣어 주세요.')
      const admin = await findAdminPartner(profile.id)
      if (!admin) throw new Error('신청을 받을 관리자가 없습니다.')
      const conversationId = await getOrCreateConversation(profile.id, admin.id)
      if (!conversationId) throw new Error('관리자와의 대화방을 열지 못했습니다.')

      // 웹 채팅의 신청 서식(components/chat-panel.tsx 의 REQUEST_TEMPLATE)과 같은 꼴로 보낸다.
      const body = [
        `종류 : ${text(args.kind, '-')}`,
        `제목 : ${title}`,
        `내용 : ${text(args.details, '-')}`,
      ].join('\n').slice(0, 2000)

      const sent = await sendMessage(conversationId, profile.id, body)
      if (!sent) throw new Error('신청을 보내지 못했습니다.')
      after(() => sent.push().catch((error) => console.error('[mcp] 신청 푸시 실패:', error)))
      return { ok: true, to: admin.name, message: `${admin.name} 님께 신청을 보냈습니다.`, body }
    },
  },
]

export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

function fail(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

// 이메일을 틀린 횟수만 IP 별로 센다. 웹의 프로필 확인(/api/profile/select)과 같은 기준.
const WINDOW_MS = 10 * 60 * 1000
const MAX_FAILURES = 10
const failures = new Map<string, { count: number; resetAt: number }>()

function blocked(ip: string): boolean {
  const record = failures.get(ip)
  return Boolean(record && record.resetAt > Date.now() && record.count >= MAX_FAILURES)
}

function recordFailure(ip: string): void {
  const now = Date.now()
  const record = failures.get(ip)
  if (!record || record.resetAt < now) failures.set(ip, { count: 1, resetAt: now + WINDOW_MS })
  else record.count += 1
}

/**
 * `cookieProfileId` — 웹 페이지의 WebMCP(components/web-mcp.tsx)가 부를 때는 이미 로그인한
 * 브라우저라 프로필 쿠키가 실려 온다. 그때는 이메일을 묻지 않고 쿠키의 프로필을 쓴다.
 */
export async function callTool(
  name: string,
  args: Record<string, unknown>,
  ip: string,
  cookieProfileId: number | null = null,
): Promise<ToolResult> {
  const tool = TOOLS.find((t) => t.name === name)
  if (!tool) return fail(`없는 도구입니다: ${name}`)

  const fromCookie = cookieProfileId ? await getCurrentProfile(cookieProfileId) : null
  if (!fromCookie && blocked(ip)) return fail('이메일 확인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.')
  const email = typeof args.email === 'string' ? args.email : ''
  const profile = fromCookie ?? (email ? await findProfileByEmail(email) : null)
  if (!profile) {
    recordFailure(ip)
    return fail(
      '등록된 NUPLEX 사용자 이메일이 아닙니다. 사용자에게 NUPLEX(Plex) 가입 이메일을 다시 물어 주세요.',
    )
  }

  try {
    const result = await tool.run(args, profile)
    return { content: [{ type: 'text', text: JSON.stringify(result) }] }
  } catch (error) {
    if (error instanceof Error && !('code' in error)) return fail(error.message)
    console.error(`[mcp] ${name} 실패:`, error)
    return fail('처리 중 오류가 났습니다.')
  }
}
