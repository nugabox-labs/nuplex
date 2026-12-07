import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { query } from '@/lib/db'

// AI 스킬용 개인 링크 — `/ai/<문자열>`(docs/MCP.md "스킬").
//
// 문자열은 프로필 id 를 SESSION_SECRET 으로 서명한 값이다. DB 에 따로 담지 않는다.
//   · 링크를 끊으려면 그 프로필을 끈다(꺼진 프로필의 링크는 열리지 않는다).
//   · SESSION_SECRET 을 바꾸면 모든 링크가 바뀐다 — 로그인 쿠키도 함께 풀린다.

// 영문 대소문자 6자리. 사람이 옮겨 적기 쉽게 숫자 · 기호를 뺐다(52^6 ≈ 200억 가지).
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const TOKEN_LENGTH = 6

function tokenFor(profileId: number): string {
  const secret = process.env.SESSION_SECRET
  if (!secret) throw new Error('SESSION_SECRET 이 설정되지 않았습니다.')
  const digest = createHmac('sha256', secret).update(`ai-link:${profileId}`).digest()
  let token = ''
  for (let i = 0; i < TOKEN_LENGTH; i++) token += LETTERS[digest[i] % LETTERS.length]
  return token
}

export function siteUrl(): string {
  return (process.env.SITE_URL || 'https://nuplex.nugabox.com').replace(/\/+$/, '')
}

export function aiLinkFor(profileId: number): string {
  return `${siteUrl()}/ai/${tokenFor(profileId)}`
}

/** 링크의 문자열로 켜진 프로필을 찾는다. 몇십 명이라 하나씩 맞춰 본다. */
export async function profileIdFromAiToken(token: string): Promise<number | null> {
  if (!/^[A-Za-z]{6}$/.test(token)) return null
  const rows = await query<{ id: number }>(`SELECT id FROM profile WHERE enabled = true`)
  const given = Buffer.from(token)
  for (const { id } of rows) {
    if (timingSafeEqual(Buffer.from(tokenFor(id)), given)) return id
  }
  return null
}

/**
 * AI 가 읽어 갈 글 응답. 검색엔진에 걸리지 않게 하고(개인 링크다), 캐시도 두지 않는다 —
 * 새 화가 들어오면 바로 보여야 한다.
 */
export function aiText(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'x-robots-tag': 'noindex, nofollow',
      'cache-control': 'no-store',
    },
  })
}

export const AI_LINK_NOT_FOUND = '없는 링크입니다. 누플렉스 관리자에게 새 링크를 받아 주세요.'
