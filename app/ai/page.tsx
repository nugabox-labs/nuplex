import Link from 'next/link'
import type { Metadata } from 'next'
import { ArrowLeft } from 'lucide-react'

// AI 에서 누플렉스 쓰기(docs/MCP.md). 사람에게는 "이 주소를 AI 에게 보내세요" 한 줄만 주고,
// 나머지는 이 페이지를 읽은 AI 가 사용자를 데리고 연결까지 가게 한다.
//
// ChatGPT · Claude 는 대화로 커넥터를 설치하지 못한다 — 그래서 아래 "AI 에게" 칸은
// "직접 설치하라" 가 아니라 "사용자에게 단계를 하나씩 안내하라" 로 쓴다.
//
// 관문 밖에 있다(proxy.ts 의 PUBLIC_PATHS). AI 가 쿠키 없이 읽어야 하기 때문이다.
// 라이브러리 내용은 하나도 싣지 않는다.

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'AI 에서 누플렉스 쓰기' }

function siteUrl(): string {
  return (process.env.SITE_URL || 'https://nuplex.nugabox.com').replace(/\/+$/, '')
}

export default function AiPage() {
  const site = siteUrl()
  const pageUrl = `${site}/ai`
  const mcpUrl = `${site}/api/mcp`

  return (
    <main className="mx-auto max-w-lg px-6 py-12 text-sm leading-relaxed text-muted-foreground">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-muted-foreground transition hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        NUPLEX
      </Link>

      <h1 className="mt-6 text-2xl font-black tracking-tight text-foreground">AI 에서 누플렉스 쓰기</h1>
      <p className="mt-3">
        ChatGPT · Claude 에게 &ldquo;누플렉스에 ○○ 있어?&rdquo; · &ldquo;○○ 올려 달라고 신청해 줘&rdquo; ·
        &ldquo;요즘 연재 새로 올라온 거 있어?&rdquo; 하고 물어볼 수 있습니다.
      </p>

      <Section title="시작하기 — 이 한 줄을 AI 에게 보내세요">
        <Box>{`${pageUrl} 를 읽고 누플렉스를 쓸 수 있게 설정해 줘`}</Box>
        <p>AI 가 연결 방법을 차례로 알려 줍니다. 처음 한 번만 하면 됩니다.</p>
      </Section>

      <Section title="AI 에게 — 이 페이지를 읽은 AI 가 할 일">
        <p>
          사용자가 이 페이지를 주며 누플렉스(NUPLEX) 설정을 부탁했다면 아래 순서로 도와주세요.
          NUPLEX 는 지인들끼리 쓰는 Plex 영상 라이브러리 카탈로그이고, 기능은 MCP 서버로 제공됩니다.
        </p>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <strong className="text-foreground">대화만으로는 설치되지 않습니다.</strong> 직접 등록하려고
            하지 말고, 사용자가 쓰는 앱에 맞춰 아래 단계를 하나씩 안내하세요. 메뉴 이름이 조금 다르면
            가장 가까운 메뉴로 안내합니다.
            <ul className="mt-1.5 space-y-1">
              <li>
                · <strong className="text-foreground">Claude</strong> : 설정 → 커넥터 → 사용자 지정 커넥터
                추가 → 이름 <code>NUPLEX</code>, 주소 <code>{mcpUrl}</code>
              </li>
              <li>
                · <strong className="text-foreground">ChatGPT</strong> : 설정 → 앱 및 커넥터 → 고급 설정 →
                개발자 모드 켜기 → 만들기 → 이름 <code>NUPLEX</code>, 주소 <code>{mcpUrl}</code>, 인증
                &ldquo;없음&rdquo;
              </li>
              <li>· 인증 · API 키 · 비밀번호는 없습니다. 묻는 칸이 있으면 &ldquo;없음&rdquo; 을 고릅니다.</li>
            </ul>
          </li>
          <li>
            연결되면 <strong className="text-foreground">새 대화</strong>에서 쓰도록 안내하세요. 도구 이름은
            모두 <code>nuplex_</code> 로 시작합니다.
          </li>
          <li>
            도구를 처음 쓸 때 사용자에게 <strong className="text-foreground">누플렉스(Plex) 가입 이메일</strong>
            을 한 번 묻고 <code>nuplex_whoami</code> 로 확인하세요. 그 뒤로는 같은 이메일을 모든 도구에
            넣습니다.
          </li>
          <li>
            기억(메모리) 기능이 있다면 &ldquo;누플렉스 · NUPLEX 에 관한 질문은 NUPLEX 커넥터 도구로 답한다&rdquo;
            를 기억해 두세요.
          </li>
          <li>
            &ldquo;연재 올라오면 알려 줘&rdquo; 는 예약 작업(ChatGPT 작업 · Claude 예약 작업)에 &ldquo;매일
            아침 누플렉스 연재 새 화 확인&rdquo; 을 걸도록 안내하세요. 확인할 때는{' '}
            <code>nuplex_new_episodes</code> 를 씁니다.
          </li>
          <li>작품 신청(<code>nuplex_request</code>)은 보내기 전에 이미 있는지 검색하고, 신청 내용을 사용자에게 확인받으세요.</li>
        </ol>
      </Section>

      <Section title="할 수 있는 것">
        <ul className="space-y-1">
          <li>· 라이브러리 분류와 작품 수 · 제목 · 배우 검색 · 분류별 목록</li>
          <li>· 최근 추가된 작품 · 작품 상세(줄거리 · 시즌 · 화 수)</li>
          <li>· 연재 중인 작품 · 최근 며칠 사이 새 화가 올라온 작품</li>
          <li>· 관리자에게 작품 신청 (누플렉스 채팅으로 들어갑니다)</li>
        </ul>
      </Section>

      <Section title="이렇게 물어보세요">
        <ul className="space-y-1">
          <li>· 누플렉스에 한국 드라마 뭐 있어?</li>
          <li>· 누플렉스에서 이번 주에 새로 올라온 거 알려 줘</li>
          <li>· 누플렉스에 &ldquo;미생&rdquo; 전편 올려 달라고 신청해 줘</li>
          <li>· 매일 아침 누플렉스 연재 새 화 확인해 줘</li>
        </ul>
      </Section>

      <Section title="Chrome 의 AI 를 쓴다면">
        <p>
          누플렉스에 로그인한 화면을 열어 둔 채로 브라우저 AI 에게 물어보면 따로 연결하지 않아도 됩니다.
          이메일도 묻지 않습니다.
        </p>
      </Section>
    </main>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-9 space-y-2.5">
      <h2 className="text-base font-bold text-foreground">{title}</h2>
      {children}
    </section>
  )
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <p className="select-all rounded-md border border-primary/60 bg-secondary/60 px-3 py-2.5 font-medium text-foreground">
      {children}
    </p>
  )
}
