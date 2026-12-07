import { NextResponse, type NextRequest } from 'next/server'
import { PROFILE_COOKIE, readProfileValue } from '@/lib/auth/session'
import { callTool, SERVER_INSTRUCTIONS, TOOLS } from '@/lib/mcp'

// MCP 원격 서버(Streamable HTTP) — ChatGPT · Claude 커넥터가 붙는 자리(docs/MCP.md).
//
// 상태 없는 최소 구현이다. 세션 · SSE 없이 POST 하나에 JSON 하나로 답한다 — 도구가 전부
// 짧은 DB 조회라 스트리밍할 것이 없다. 인증도 없다. 사람은 도구 인자의 이메일로 가린다.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

type JsonRpcId = string | number | null
interface JsonRpcRequest {
  jsonrpc?: string
  id?: JsonRpcId
  method?: string
  params?: Record<string, unknown>
}

function result(id: JsonRpcId, value: unknown) {
  return { jsonrpc: '2.0', id, result: value }
}

function error(id: JsonRpcId, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

async function handle(message: JsonRpcRequest, ip: string, profileId: number | null) {
  const id = message.id ?? null
  const params = message.params ?? {}

  switch (message.method) {
    case 'initialize': {
      const requested = String(params.protocolVersion ?? '')
      return result(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'nuplex', title: 'NUPLEX', version: '1.0.0' },
        instructions: SERVER_INSTRUCTIONS,
      })
    }
    case 'ping':
      return result(id, {})
    case 'tools/list':
      return result(id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
          name,
          title,
          description,
          inputSchema,
          annotations,
        })),
      })
    case 'tools/call': {
      const name = String(params.name ?? '')
      const args =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {}
      return result(id, await callTool(name, args, ip, profileId))
    }
    default:
      return error(id, -32601, `지원하지 않는 메서드입니다: ${message.method}`)
  }
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => undefined)) as
    | JsonRpcRequest
    | JsonRpcRequest[]
    | undefined
  if (!body || typeof body !== 'object') {
    return NextResponse.json(error(null, -32700, 'JSON 을 읽지 못했습니다.'), { status: 400 })
  }

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const messages = Array.isArray(body) ? body : [body]
  // 웹 페이지의 WebMCP 가 부르면 프로필 쿠키가 실려 온다. ChatGPT · Claude 커넥터에는 없다.
  // 쿠키는 SameSite=Lax 라 남의 사이트에서 보낸 POST 에는 실리지 않는다.
  const profileId = await readProfileValue(request.cookies.get(PROFILE_COOKIE)?.value)

  // id 가 없는 것은 알림(notifications/initialized 등)이다. 답하지 않는다.
  const replies = await Promise.all(
    messages.filter((m) => m.id !== undefined).map((m) => handle(m, ip, profileId)),
  )
  if (replies.length === 0) return new NextResponse(null, { status: 202 })
  return NextResponse.json(Array.isArray(body) ? replies : replies[0])
}

// 서버가 먼저 말을 거는 SSE 스트림은 두지 않는다. 스펙상 405 로 답하면 된다.
export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } })
}

export function DELETE() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } })
}
