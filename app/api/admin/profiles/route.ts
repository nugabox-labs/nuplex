import { NextResponse } from 'next/server'
import { aiLinkFor } from '@/lib/ai-link'
import { listAllProfiles } from '@/lib/profiles'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const profiles = await listAllProfiles()
  // AI 스킬 개인 링크(docs/MCP.md "스킬"). 꺼진 프로필의 링크는 열리지 않으므로 싣지 않는다.
  return NextResponse.json({
    profiles: profiles.map((p) => ({ ...p, aiLink: p.enabled ? aiLinkFor(p.id) : null })),
  })
}
