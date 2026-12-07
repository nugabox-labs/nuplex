import { AI_LINK_NOT_FOUND, aiText, profileIdFromAiToken } from '@/lib/ai-link'
import { getFeaturedSeries, getNewEpisodes } from '@/lib/library'

// 연재 중인 작품과 최근 14일 새 화(docs/MCP.md "스킬").
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const DAYS = 14

function kst(iso: string): string {
  return new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' })
}

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!(await profileIdFromAiToken((await params).token))) return aiText(AI_LINK_NOT_FOUND, 404)

  const [ongoing, fresh] = await Promise.all([getFeaturedSeries(), getNewEpisodes(DAYS, false, 60)])
  const lines = [`# 누플렉스 연재 · 새 화 (${kst(new Date().toISOString())} 기준)`, '', '## 연재 중인 작품', '']
  for (const item of ongoing) lines.push(`- ${item.title}${item.badge ? ` ${item.badge}` : ''}`)
  if (ongoing.length === 0) lines.push('- 없음')

  lines.push('', `## 최근 ${DAYS}일 새로 들어온 화 (최근 순 · 연재 중 먼저)`, '')
  for (const row of fresh) {
    const numbers = row.episodes.length > 0 ? `${row.episodes.join(', ')}화` : `${row.count}편`
    lines.push(
      `- ${row.showTitle} ${row.seasonTitle} — ${numbers} (${kst(row.latestAddedAt)} 추가${row.ongoing ? ' · 연재 중' : ''})`,
    )
  }
  if (fresh.length === 0) lines.push('- 없음')
  return aiText(lines.join('\n'))
}
