'use client'

import { useEffect } from 'react'

// WebMCP — 이 페이지를 열어 둔 브라우저의 AI 에이전트(Chrome 등)에게 누플렉스 도구를
// 알려 준다(docs/MCP.md). 도구 정의와 실행은 /api/mcp 를 그대로 쓴다 — 여기서는 목록을
// 받아 등록하고, 부르면 그대로 넘길 뿐이다. 이미 로그인한 브라우저라 쿠키가 실려 가므로
// 이메일을 묻지 않는다.
//
// 표준이 아직 움직이는 중이다. 게터가 navigator.modelContext 에서 document.modelContext 로
// 옮겨 가는 중이라 둘 다 본다. 둘 다 없으면 아무 일도 하지 않는다.

interface McpTool {
  name: string
  title?: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  annotations?: Record<string, unknown>
}

interface ModelContext {
  registerTool: (
    tool: McpTool & { execute: (input: Record<string, unknown>) => Promise<unknown> },
    options?: { signal?: AbortSignal },
  ) => unknown
  unregisterTool?: (name: string) => void
}

function modelContext(): ModelContext | null {
  const candidate =
    (document as unknown as { modelContext?: ModelContext }).modelContext ??
    (navigator as unknown as { modelContext?: ModelContext }).modelContext
  return candidate && typeof candidate.registerTool === 'function' ? candidate : null
}

async function rpc(method: string, params?: Record<string, unknown>): Promise<unknown> {
  const response = await fetch('/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const reply = await response.json()
  if (reply.error) throw new Error(reply.error.message)
  return reply.result
}

/** 쿠키가 사람을 가리므로 email 인자와 이메일 확인 도구는 뺀다. */
function withoutEmail(tool: McpTool): McpTool {
  const { email: _email, ...properties } = tool.inputSchema.properties
  return {
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties,
      required: (tool.inputSchema.required ?? []).filter((key) => key !== 'email'),
    },
  }
}

export function WebMcp() {
  useEffect(() => {
    const context = modelContext()
    if (!context) return

    const controller = new AbortController()
    const registered: string[] = []

    void (async () => {
      const { tools } = (await rpc('tools/list')) as { tools: McpTool[] }
      if (controller.signal.aborted) return

      for (const tool of tools.filter((t) => t.name !== 'nuplex_whoami').map(withoutEmail)) {
        try {
          context.registerTool(
            {
              ...tool,
              execute: (input) => rpc('tools/call', { name: tool.name, arguments: input ?? {} }),
            },
            { signal: controller.signal },
          )
          registered.push(tool.name)
        } catch (error) {
          console.warn('[webmcp] 도구 등록 실패:', tool.name, error)
        }
      }
    })().catch((error) => console.warn('[webmcp] 도구 목록을 받지 못했습니다:', error))

    // 옛 초안은 signal 을 모르고 unregisterTool 만 있다. 둘 다 해 둔다.
    return () => {
      controller.abort()
      for (const name of registered) {
        try {
          context.unregisterTool?.(name)
        } catch {
          // 이미 signal 로 풀렸으면 없는 이름이라 던질 수 있다.
        }
      }
    }
  }, [])

  return null
}
