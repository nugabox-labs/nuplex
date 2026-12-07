import { AI_LINK_NOT_FOUND, aiText, profileIdFromAiToken } from '@/lib/ai-link'
import { getCatalog } from '@/lib/library'

// 전체 작품 목록 — AI 스킬이 "OO 있어?" 를 여기서 찾는다(docs/MCP.md "스킬").
// 한 줄에 한 작품. 몇천 줄이라 꾸밈 없이 짧게 쓴다.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!(await profileIdFromAiToken((await params).token))) return aiText(AI_LINK_NOT_FOUND, 404)

  const entries = await getCatalog()
  const lines = [`# 누플렉스 전체 작품 (${entries.length}편)`]
  let section = ''
  for (const entry of entries) {
    if (entry.sectionTitle !== section) {
      section = entry.sectionTitle
      lines.push('', `## ${section}`)
    }
    const extras = [
      entry.year ? String(entry.year) : null,
      entry.originalTitle && entry.originalTitle !== entry.title ? entry.originalTitle : null,
      entry.type === 'show' && entry.childCount ? `시즌 ${entry.childCount}개` : null,
      entry.type === 'show' && entry.leafCount ? `${entry.leafCount}화` : null,
    ].filter(Boolean)
    lines.push(`- ${entry.title}${extras.length > 0 ? ` (${extras.join(' · ')})` : ''}`)
  }
  return aiText(lines.join('\n'))
}
