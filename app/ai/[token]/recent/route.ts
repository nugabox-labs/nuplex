import { AI_LINK_NOT_FOUND, aiText, profileIdFromAiToken } from '@/lib/ai-link'
import { getRecentlyAdded } from '@/lib/library'

// 최근 추가 — 홈의 "최근 추가" 줄과 같다(docs/MCP.md "스킬").
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!(await profileIdFromAiToken((await params).token))) return aiText(AI_LINK_NOT_FOUND, 404)

  const items = await getRecentlyAdded(undefined, 40)
  const lines = ['# 누플렉스 최근 추가 (최근 순)', '']
  for (const item of items) {
    const extras = [item.type === 'movie' ? '영화' : '시리즈', item.year, item.badge].filter(Boolean)
    lines.push(`- ${item.title} (${extras.join(' · ')})`)
  }
  return aiText(lines.join('\n'))
}
