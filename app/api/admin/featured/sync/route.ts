import { NextResponse, type NextRequest } from 'next/server'
import { ADMIN_COOKIE } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { authorizeFeaturedSync, runFeaturedSync } from '@/lib/featured-sync'

// 연재 줄을 원하는 목록 전체로 맞춘다. 관리자 쿠키 또는 FEATURED_SYNC_TOKEN.
// 다른 관리자 API 의 인증은 여기서 다루지 않는다.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function PUT(request: NextRequest) {
  const allowed = await authorizeFeaturedSync({
    authorization: request.headers.get('authorization'),
    adminCookie: request.cookies.get(ADMIN_COOKIE)?.value,
  })
  if (!allowed) {
    return NextResponse.json({ error: '인증이 필요합니다.' }, { status: 401 })
  }

  const body = await request.json().catch(() => undefined)
  if (body === undefined) {
    return NextResponse.json({ error: 'JSON 본문이 아닙니다.' }, { status: 400 })
  }

  const client = await db.connect()
  try {
    const outcome = await runFeaturedSync(
      {
        query: (text, values) => client.query(text, values),
      },
      body,
    )
    if (outcome.status === 400) {
      return NextResponse.json({ error: outcome.error }, { status: 400 })
    }
    return NextResponse.json(outcome.result)
  } catch (error) {
    console.error('연재 동기화 실패', error)
    return NextResponse.json({ error: '연재 목록을 맞추지 못했습니다.' }, { status: 500 })
  } finally {
    client.release()
  }
}
