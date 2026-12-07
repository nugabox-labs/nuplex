# MCP (ChatGPT · Claude 커넥터 · WebMCP)

"누플렉스에 OO 있어?" · "OO 올려 달라고 신청해 줘" · "요즘 연재 새로 올라온 거 있어?" 를
AI 에게 묻게 하는 도구다. 같은 도구를 두 문으로 낸다.

| 문 | 누가 쓰나 | 사람을 가리는 법 |
|---|---|---|
| 원격 MCP (`/api/mcp`) | ChatGPT · Claude 대화창. 설정에서 커넥터를 한 번 붙여야 한다 | 가입 이메일 |
| WebMCP (`components/web-mcp.tsx`) | 누플렉스 탭을 열어 둔 브라우저의 AI 에이전트(Chrome 등) | 로그인 쿠키 |

**대화창에 "누플렉스 기능 등록해 줘" 라고 치는 것만으로는 붙지 않는다.** ChatGPT · Claude 는
대화로 도구를 설치하지 못하고, WebMCP 는 브라우저 안의 에이전트만 본다. 사용자 안내문은
설정에서 커넥터를 한 번 붙이는 것을 전제로 쓴다.

## 나눠 주는 법

사람에게는 한 줄만 준다 — **"`https://nuplex.nugabox.com/ai` 를 읽고 누플렉스를 쓸 수 있게 설정해 줘"**
를 AI 에게 보내라고. `/ai`(`app/ai/page.tsx`)는 관문 밖 공개 페이지이고, 그 안의 "AI 에게" 칸이
읽은 AI 에게 사용자를 데리고 아래 연결 단계를 하나씩 밟으라고 시킨다. 설치 자체는 사용자가 설정
화면에서 한다 — AI 가 대신 못 한다. 메뉴 경로가 바뀌면 그 페이지만 고친다.

## 붙이는 법

| 항목 | 값 |
|---|---|
| 주소 | `https://nuplex.nugabox.com/api/mcp` |
| 인증 | 없음 (No authentication) |
| Claude | 설정 → 커넥터 → 사용자 지정 커넥터 추가 → 주소만 넣는다 |
| ChatGPT | 설정 → 앱 및 커넥터 → 고급 → 개발자 모드 켜기 → 커넥터 만들기 → 인증 "없음" |

## 사람을 가리는 법

**키 · 비밀번호 · 가입 절차가 없다.** 웹 관문과 같은 값 — 프로필 가입 이메일 — 하나로 가린다
([SECURITY.md](SECURITY.md)). 서버는 아무것도 기억하지 않는다(상태 없음).

1. 대화 처음에 모델이 "NUPLEX 가입 이메일이 뭔가요?" 하고 묻는다
   (initialize 의 `instructions` 가 그렇게 시킨다 — `lib/mcp.ts` 의 `SERVER_INSTRUCTIONS`).
2. 답한 이메일을 `nuplex_whoami` 로 확인한다. **켜진 프로필**의 이메일이어야 한다.
3. 그 뒤로 모델이 모든 도구의 `email` 인자에 같은 값을 실어 보낸다.

- 관리자 프로필도 이메일만으로 확인된다. 웹과 달리 관리자 비밀번호를 묻지 않는 이유는,
  MCP 에는 관리자 권한이 필요한 도구가 하나도 없기 때문이다. 알림 발송 · 스캔 같은 도구를
  여기 붙이면 안 된다(AGENTS §2).
- 틀린 이메일은 IP 당 10분에 10번까지 받는다. ChatGPT · Claude 는 자기 서버에서 부르므로
  같은 IP 를 여러 사람이 나눠 쓴다 — 누가 계속 틀리면 그 서비스 쪽 사용자가 10분 막힐 수 있다.

## 도구

| 이름 | 하는 일 |
|---|---|
| `nuplex_whoami` | 이메일 확인 |
| `nuplex_libraries` | 라이브러리 분류와 작품 수 |
| `nuplex_search` | 제목 · 원제 · 출연진 검색 (+ 컬렉션) |
| `nuplex_browse` | 분류별 목록 · 정렬 |
| `nuplex_recent` | 최근 추가 (홈 줄과 같다) |
| `nuplex_title` | 작품 상세 · 시즌별 화 수 |
| `nuplex_ongoing` | 연재 중으로 켠 작품 · 시즌 |
| `nuplex_new_episodes` | 최근 N일 안에 새 화가 들어온 시즌. 연재 중인 것이 앞 |
| `nuplex_request` | 작품 신청. 관리자와의 채팅방에 신청 서식으로 들어가고 관리자에게 푸시가 간다 |

전부 DB 만 읽는다(신청만 채팅 한 통을 쓴다). Plex · LLM 을 부르지 않는다(AGENTS §2).

## "연재 올라오면 알려줘"

MCP 는 대화창에 먼저 말을 걸 수 없다. 그래서 알림은 **사용자 쪽 예약 작업**이 대신한다 —
ChatGPT 의 작업(Tasks) · Claude 의 예약 작업에 "매일 아침 누플렉스 연재 새 화 확인해 줘" 를
걸면 그때마다 `nuplex_new_episodes` 를 부른다. 서버에 구독을 저장하지 않는다.

## WebMCP

로그인한 화면(`app/(browse)/layout.tsx`)에 `<WebMcp />` 가 붙어 있다. 브라우저에
`document.modelContext`(옛 초안은 `navigator.modelContext`)가 있으면 `/api/mcp` 의 도구 목록을
받아 그대로 등록하고, 부르면 `/api/mcp` 로 넘긴다. 없으면 아무 일도 하지 않는다.

- 쿠키가 실려 가므로 `email` 인자와 `nuplex_whoami` 는 빼고 등록한다. 라우트는 쿠키가 있으면
  이메일보다 쿠키의 프로필을 쓴다.
- 쿠키는 SameSite=Lax 라 남의 사이트가 보낸 POST 에는 실리지 않는다.
- 표준이 아직 움직인다(2026-12 기준 Chrome 실험 기능). 게터 이름이 바뀌면 `modelContext()` 만 고친다.

## 구현

`app/api/mcp/route.ts` — Streamable HTTP 의 최소 구현. 세션 · SSE 없이 POST 하나에 JSON 하나로
답한다(GET · DELETE 는 405). SDK 를 쓰지 않았다 — 메서드가 `initialize` · `ping` ·
`tools/list` · `tools/call` 넷뿐이다. 도구는 `lib/mcp.ts` 에 있다.

`proxy.ts` 가 `/api/mcp` 와 `/.well-known` 을 연다. 커넥터는 붙기 전에
`/.well-known/oauth-protected-resource` 를 찾는데, 여기가 `/welcome` 으로 돌려지면
HTML 을 받고 헷갈린다. 404 를 받아야 "인증 없음" 으로 붙는다.
