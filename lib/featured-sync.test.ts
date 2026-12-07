import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createAdminValue } from './auth/session'
import {
  authorizeFeaturedSync,
  buildFeaturedSyncPlan,
  parseFeaturedSyncBody,
  readBearerToken,
  runFeaturedSync,
  tokensEqual,
  type ShowRow,
  type Snapshot,
  type Sql,
} from './featured-sync'

const composed = '원피스'
const decomposed = composed.normalize('NFD')

const shows: ShowRow[] = [
  {
    ratingKey: 'show-op',
    title: composed,
    originalTitle: 'ONE PIECE',
    year: 1999,
    sectionId: 11,
  },
  {
    ratingKey: 'show-op-other',
    title: composed,
    originalTitle: 'ONE PIECE',
    year: 2000,
    sectionId: 12,
  },
  {
    ratingKey: 'show-conan',
    title: '명탐정 코난',
    originalTitle: '名探偵コナン',
    year: 1996,
    sectionId: 11,
  },
  {
    ratingKey: 'show-escape',
    title: '대탈출 시즌',
    originalTitle: '대탈출-도시괴담',
    year: null,
    sectionId: 9,
  },
]

const snapshot = (): Snapshot => ({
  shows,
  seasons: [
    { ratingKey: 'sea-op-23', showRatingKey: 'show-op', seasonIndex: 23, title: '시즌 23' },
    { ratingKey: 'sea-escape-6', showRatingKey: 'show-escape', seasonIndex: 6, title: '시즌 6' },
    { ratingKey: 'sea-dup-a', showRatingKey: 'show-conan', seasonIndex: 1, title: '시즌 1 a' },
    { ratingKey: 'sea-dup-b', showRatingKey: 'show-conan', seasonIndex: 1, title: '시즌 1 b' },
  ],
  series: [
    {
      ratingKey: 'show-old',
      sortOrder: 0,
      title: '끝난 드라마',
      year: 2010,
      sectionId: 3,
      season: null,
      airDays: null,
      airTime: null,
      channel: null,
      scheduleLabel: null,
    },
  ],
  seasonFeatured: [
    {
      ratingKey: 'sea-old',
      sortOrder: 1,
      title: '끝난 시즌',
      year: 2011,
      sectionId: 3,
      season: 2,
      airDays: ['월'],
      airTime: null,
      channel: null,
      scheduleLabel: null,
    },
  ],
})

function plan(body: unknown, data: Snapshot = snapshot()) {
  const parsed = parseFeaturedSyncBody(body)
  assert.equal(parsed.ok, true)
  if (!parsed.ok) throw new Error('파싱 실패')
  return buildFeaturedSyncPlan(parsed, data).result
}

describe('제목 맞추기', () => {
  it('NFC 로 정규화한 제목 · 원제 · 별칭을 정확히 맞춘다', () => {
    const result = plan({
      items: [
        { title: decomposed, year: 1999, sectionId: 11, season: 23, airDays: ['일'] },
        { title: '名探偵コナン', year: 1996, sectionId: 11 },
        {
          title: '대탈출',
          aliases: ['대탈출-도시괴담'],
          sectionId: 9,
          season: 6,
          scheduleLabel: '매주 수요일 공개',
          channel: 'tvN',
        },
      ],
    })

    assert.deepEqual(
      result.enabled.map((entry) => [entry.kind, entry.ratingKey, entry.sortOrder, entry.airingLabel]),
      [
        ['season', 'sea-op-23', 0, '매주 일요일 방영'],
        ['series', 'show-conan', 1, null],
        ['season', 'sea-escape-6', 2, '매주 수요일 공개'],
      ],
    )
    assert.equal(result.failed.length, 0)
    assert.equal(result.unresolved.length, 0)
    assert.deepEqual(
      result.disabled.map((entry) => entry.ratingKey),
      ['show-old', 'sea-old'],
    )
  })

  it('연도 · 섹션으로 좁히고, 그래도 여러 개면 그 항목만 실패한다', () => {
    const ambiguous = plan({
      items: [
        { title: '원피스' },
        { title: '명탐정 코난', year: 1996, sectionId: 11 },
      ],
    })
    assert.equal(ambiguous.failed.length, 1)
    assert.equal(ambiguous.failed[0].reason, '같은 제목의 작품이 2개라 고르지 못했습니다.')
    assert.equal(ambiguous.enabled.length, 1)
    assert.equal(ambiguous.enabled[0].ratingKey, 'show-conan')

    const narrowed = plan({
      items: [{ title: '원피스', sectionId: 11 }],
    })
    assert.equal(narrowed.failed.length, 0)
    assert.equal(narrowed.enabled[0].ratingKey, 'show-op')
    assert.equal(narrowed.enabled[0].kind, 'series')
  })

  it('없는 작품과 없는 시즌은 unresolved 이고 시리즈 행으로 바꾸지 않는다', () => {
    const result = plan({
      items: [
        { title: '없는 작품' },
        { title: '원피스', year: 1999, sectionId: 11, season: 99 },
        { title: '원피스', year: 1801, sectionId: 11 },
      ],
    })
    assert.equal(result.enabled.length, 0)
    assert.equal(result.unresolved[0].reason, '라이브러리에서 작품을 찾지 못했습니다.')
    assert.equal(
      result.unresolved[1].reason,
      '작품은 찾았지만 시즌 99이 없습니다. 작품 show-op (원피스) 의 시즌: 23 · 시즌 23.',
    )
    assert.deepEqual(result.unresolved[1].foundSeasons, [
      { ratingKey: 'sea-op-23', seasonIndex: 23, title: '시즌 23', deleted: false },
    ])
    assert.equal(result.unresolved[1].matchedShow?.ratingKey, 'show-op')
    assert.equal(result.unresolved[2].candidates?.length, 2)
    assert.equal(result.disabled.length, 2)
  })

  it('시즌이 겹치면 실패하고, 목록에 두 번 나온 항목도 실패한다', () => {
    const result = plan({
      items: [
        { title: '명탐정 코난', year: 1996, sectionId: 11, season: 1 },
        { title: '명탐정 코난', year: 1996, sectionId: 11 },
        { title: '명탐정 코난', year: 1996, sectionId: 11 },
      ],
    })
    assert.equal(result.failed[0].reason, '시즌 1이 2개라 고르지 못했습니다.')
    assert.equal(result.enabled.length, 1)
    assert.equal(result.enabled[0].kind, 'series')
    assert.equal(result.failed[1].reason, '같은 항목이 목록 앞쪽에 이미 있습니다.')
  })

  it('이미 같은 순서 · 문구면 unchanged, 문구만 바뀌면 update', () => {
    const data = snapshot()
    data.series = [
      {
        ratingKey: 'show-conan',
        sortOrder: 0,
        title: '명탐정 코난',
        year: 1996,
        sectionId: 11,
        season: null,
        airDays: ['토'],
        airTime: '21:10',
        channel: null,
        scheduleLabel: null,
      },
    ]
    data.seasonFeatured = []

    const same = plan(
      { items: [{ title: '명탐정 코난', year: 1996, sectionId: 11, airDays: ['토'], airTime: '21:10' }] },
      data,
    )
    assert.equal(same.unchanged.length, 1)
    assert.equal(same.enabled.length, 0)
    assert.equal(same.unchanged[0].airingLabel, '매주 토요일 방영 21:10')

    const changed = plan(
      { items: [{ title: '명탐정 코난', year: 1996, sectionId: 11, airDays: ['일'], airTime: '21:10' }] },
      data,
    )
    assert.equal(changed.enabled[0].action, 'update')
    assert.equal(changed.enabled[0].airingLabel, '매주 일요일 방영 21:10')
  })

  it('빈 목록은 연재 행을 모두 지운다', () => {
    const result = plan({ items: [], dryRun: true })
    assert.equal(result.dryRun, true)
    assert.equal(result.enabled.length, 0)
    assert.equal(result.disabled.length, 2)
  })
})

describe('본문 검증', () => {
  it('형식이 틀리면 거절한다', () => {
    assert.equal(parseFeaturedSyncBody(null).ok, false)
    assert.equal(parseFeaturedSyncBody({}).ok, false)
    assert.equal(parseFeaturedSyncBody({ items: [], dryRun: 'true' }).ok, false)
    assert.equal(parseFeaturedSyncBody({ items: [{ title: '  ' }] }).ok, false)
    assert.equal(parseFeaturedSyncBody({ items: [{ title: '원피스', season: -1 }] }).ok, false)
    assert.equal(parseFeaturedSyncBody({ items: [{ title: '원피스', airDays: ['화요일'] }] }).ok, false)
    assert.equal(parseFeaturedSyncBody({ items: [{ title: '원피스', airTime: '21:1' }] }).ok, false)
    assert.equal(parseFeaturedSyncBody({ items: [{ title: '원피스', airTime: '24:00' }] }).ok, false)
  })

  it('방영 정보 아닌 필드는 저장하지 않는다', () => {
    const parsed = parseFeaturedSyncBody({
      items: [{ title: '원피스', episode: 1100, airDate: '2026-12-07', airDays: ['일', '토'], channel: '  ' }],
    })
    assert.equal(parsed.ok, true)
    if (!parsed.ok) return
    assert.equal('episode' in parsed.items[0], false)
    assert.deepEqual(parsed.items[0].airDays, ['토', '일'])
    assert.equal(parsed.items[0].channel, null)
  })
})

describe('쓰기', () => {
  function fakeDb() {
    const calls: { text: string; values?: unknown[] }[] = []
    const sql: Sql = {
      async query(text, values) {
        calls.push({ text, values })
        if (text.includes('FROM featured_series')) {
          return {
            rows: [
              {
                rating_key: 'show-old',
                sort_order: 0,
                air_days: null,
                air_time: null,
                channel: null,
                schedule_label: null,
                title: '끝난 드라마',
                year: 2010,
                section_id: 3,
              },
            ],
          }
        }
        if (text.includes('FROM featured_season')) return { rows: [] }
        if (text.includes('FROM season')) {
          return {
            rows: [
              { rating_key: 'sea-op-23', show_rating_key: 'show-op', season_index: 23, title: '시즌 23' },
            ],
          }
        }
        if (text.includes('FROM media_item')) {
          return {
            rows: [
              {
                rating_key: 'show-op',
                title: '원피스',
                original_title: 'ONE PIECE',
                year: 1999,
                section_id: 11,
              },
            ],
          }
        }
        return { rows: [] }
      },
    }
    return { sql, calls }
  }

  const body = {
    items: [{ title: '원피스', year: 1999, sectionId: 11, season: 23, airDays: ['일'], airTime: '21:10' }],
  }

  it('dryRun 은 같은 결과를 계산하고 쓰지 않는다', async () => {
    const { sql, calls } = fakeDb()
    const outcome = await runFeaturedSync(sql, { ...body, dryRun: true })
    assert.equal(outcome.status, 200)
    if (outcome.status !== 200) return
    assert.equal(outcome.result.dryRun, true)
    assert.equal(outcome.result.enabled[0].ratingKey, 'sea-op-23')
    assert.equal(outcome.result.enabled[0].airingLabel, '매주 일요일 방영 21:10')
    assert.equal(outcome.result.disabled[0].ratingKey, 'show-old')
    assert.equal(calls.some((call) => /^\s*(INSERT|DELETE)/i.test(call.text)), false)
    assert.match(calls.at(-1)?.text ?? '', /ROLLBACK/)
  })

  it('본 실행은 한 트랜잭션에서 맞추고 방영 문구를 저장한다', async () => {
    const { sql, calls } = fakeDb()
    const outcome = await runFeaturedSync(sql, body)
    assert.equal(outcome.status, 200)
    const writes = calls.filter((call) => /^\s*(INSERT|DELETE)/i.test(call.text))
    assert.equal(writes.some((call) => call.text.startsWith('DELETE FROM featured_series')), true)
    assert.equal(writes.some((call) => call.text.startsWith('DELETE FROM featured_season')), true)
    const insert = writes.find((call) => call.text.startsWith('INSERT INTO featured_season'))
    assert.ok(insert)
    assert.deepEqual(insert?.values, ['sea-op-23', 0, ['일'], '21:10', null, null])
    assert.match(calls.at(-1)?.text ?? '', /COMMIT/)
  })

  it('형식이 틀리면 트랜잭션을 열지 않는다', async () => {
    const { sql, calls } = fakeDb()
    const outcome = await runFeaturedSync(sql, { items: [{ title: '' }] })
    assert.equal(outcome.status, 400)
    assert.equal(calls.length, 0)
  })
})

describe('인증', () => {
  it('Bearer 와 관리자 쿠키 중 하나만 맞아도 통과하고, 빈 토큰은 꺼진다', async () => {
    const previousToken = process.env.FEATURED_SYNC_TOKEN
    const previousSecret = process.env.SESSION_SECRET
    try {
      process.env.FEATURED_SYNC_TOKEN = 'sync-token'
      process.env.SESSION_SECRET = 'session-secret'
      const cookie = await createAdminValue()

      assert.equal(tokensEqual('sync-token', 'sync-token'), true)
      assert.equal(tokensEqual('sync-token', 'other-token-value'), false)
      assert.equal(readBearerToken('bearer sync-token'), 'sync-token')
      assert.equal(readBearerToken('Basic sync-token'), null)

      assert.equal(
        await authorizeFeaturedSync({ authorization: 'Bearer sync-token', adminCookie: undefined }),
        true,
      )
      assert.equal(
        await authorizeFeaturedSync({ authorization: 'Bearer wrong', adminCookie: cookie }),
        true,
      )
      assert.equal(
        await authorizeFeaturedSync({ authorization: 'Bearer wrong', adminCookie: undefined }),
        false,
      )

      process.env.FEATURED_SYNC_TOKEN = '   '
      delete process.env.SESSION_SECRET
      assert.equal(
        await authorizeFeaturedSync({ authorization: 'Bearer something', adminCookie: undefined }),
        false,
      )
    } finally {
      if (previousToken === undefined) delete process.env.FEATURED_SYNC_TOKEN
      else process.env.FEATURED_SYNC_TOKEN = previousToken
      if (previousSecret === undefined) delete process.env.SESSION_SECRET
      else process.env.SESSION_SECRET = previousSecret
    }
  })
})

describe('없는 시즌의 이유', () => {
  it('맞춘 작품에 있는 시즌 번호 · 제목 · 삭제 여부를 알리고, 삭제된 번호는 고르지 않는다', () => {
    const data = snapshot()
    data.shows = [
      ...data.shows,
      {
        ratingKey: 'show-kim',
        title: '신인감독 김연경',
        originalTitle: null,
        year: 2025,
        sectionId: 9,
      },
    ]
    data.seasons = [
      { ratingKey: 'sea-1', showRatingKey: 'show-kim', seasonIndex: 1, title: '시즌 1' },
      {
        ratingKey: 'sea-2-gone',
        showRatingKey: 'show-kim',
        seasonIndex: 2,
        title: '시즌 2',
        deleted: true,
      },
      { ratingKey: 'sea-null', showRatingKey: 'show-kim', seasonIndex: null, title: '스페셜' },
      { ratingKey: 'sea-other', showRatingKey: 'show-op', seasonIndex: 4, title: '다른 작품' },
    ]

    const missing = plan(
      { items: [{ title: '신인감독 김연경', year: 2025, sectionId: 9, season: 2 }] },
      data,
    )
    assert.equal(missing.enabled.length, 0)
    assert.equal(
      missing.unresolved[0].reason,
      '작품은 찾았지만 시즌 2이 없습니다. 작품 show-kim (신인감독 김연경) 의 시즌: 1 · 시즌 1, 2 · 시즌 2 · 삭제됨, 번호 없음 · 스페셜.',
    )
    assert.deepEqual(missing.unresolved[0].foundSeasons, [
      { ratingKey: 'sea-1', seasonIndex: 1, title: '시즌 1', deleted: false },
      { ratingKey: 'sea-2-gone', seasonIndex: 2, title: '시즌 2', deleted: true },
      { ratingKey: 'sea-null', seasonIndex: null, title: '스페셜', deleted: false },
    ])

    const empty = plan(
      { items: [{ title: '신인감독 김연경', year: 2025, sectionId: 9, season: 2 }] },
      { ...data, seasons: [] },
    )
    assert.equal(
      empty.unresolved[0].reason,
      '작품은 찾았지만 시즌 2이 없습니다. 작품 show-kim (신인감독 김연경) 에는 시즌이 없습니다.',
    )
    assert.deepEqual(empty.unresolved[0].foundSeasons, [])
  })

  it('조회한 삭제 플래그를 이유에 반영한다', async () => {
    const calls: string[] = []
    const sql: Sql = {
      async query(text) {
        calls.push(text)
        if (text.includes('FROM season')) {
          return {
            rows: [
              {
                rating_key: 'sea-live',
                show_rating_key: 'show-kim',
                season_index: 1,
                title: '시즌 1',
                deleted: false,
              },
              {
                rating_key: 'sea-gone',
                show_rating_key: 'show-kim',
                season_index: 2,
                title: '시즌 2',
                deleted: true,
              },
            ],
          }
        }
        if (text.includes('FROM media_item')) {
          return {
            rows: [
              {
                rating_key: 'show-kim',
                title: '신인감독 김연경',
                original_title: null,
                year: 2025,
                section_id: 9,
              },
            ],
          }
        }
        return { rows: [] }
      },
    }

    const outcome = await runFeaturedSync(sql, {
      dryRun: true,
      items: [{ title: '신인감독 김연경', year: 2025, sectionId: 9, season: 2 }],
    })
    assert.equal(outcome.status, 200)
    if (outcome.status !== 200) return
    assert.equal(outcome.result.unresolved[0].matchedShow?.ratingKey, 'show-kim')
    assert.deepEqual(
      outcome.result.unresolved[0].foundSeasons?.map((season) => [season.ratingKey, season.deleted]),
      [
        ['sea-live', false],
        ['sea-gone', true],
      ],
    )
    assert.match(outcome.result.unresolved[0].reason, /2 · 시즌 2 · 삭제됨/)
    assert.equal(calls.some((text) => text.includes('deleted_at IS NOT NULL')), true)
    assert.equal(calls.some((text) => /^\s*(INSERT|DELETE)/i.test(text)), false)
  })
})
