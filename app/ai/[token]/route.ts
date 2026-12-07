import { AI_LINK_NOT_FOUND, aiLinkFor, aiText, profileIdFromAiToken, siteUrl } from '@/lib/ai-link'
import { getCurrentProfile } from '@/lib/profiles'

// 개인별 AI 스킬 문서(docs/MCP.md "스킬"). 사용자가 이 주소를 AI 에게 주며 "스킬 만들어 줘"
// 하면, AI 가 아래 스킬 본문을 그대로 스킬(또는 기억 · 지침)로 저장한다.
//
// 스킬은 지시문일 뿐이라 데이터는 AI 의 웹 읽기 도구로 가져간다. 그래서 데이터 주소를
// 전부 고정 주소로 둔다 — Claude 의 웹 읽기는 스스로 조립한 주소(검색어를 붙인 주소)를
// 열지 못한다. 검색은 전체 목록을 읽어서 푼다.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const profileId = await profileIdFromAiToken(token)
  const profile = profileId ? await getCurrentProfile(profileId) : null
  if (!profileId || !profile) return aiText(AI_LINK_NOT_FOUND, 404)

  const base = aiLinkFor(profileId)
  const site = siteUrl()

  return aiText(`# 누플렉스(NUPLEX) 스킬 — ${profile.name} 님 전용

## 이 문서를 받은 AI 에게

사용자가 이 문서로 스킬을 만들어 달라고 하면, 아래 "스킬 본문" 을 **고치지 말고 그대로** 담아
\`nuplex\` 스킬을 만들어 주세요. 스킬 기능이 없으면 기억(메모리) · 맞춤 지침 · 프로젝트 지침 중
쓸 수 있는 곳에 저장합니다. 저장한 뒤 "누플렉스에 요즘 새로 올라온 거 있어?" 처럼 물어보면 된다고
알려 주세요. 주소에 들어 있는 문자열은 ${profile.name} 님 전용이라 지우거나 바꾸면 안 됩니다.

---

## 스킬 본문

\`\`\`markdown
---
name: nuplex
description: 누플렉스(NUPLEX · 누플) 영상 라이브러리에 어떤 작품이 있는지, 최근 무엇이 올라왔는지, 연재 새 화가 나왔는지 묻거나 작품을 신청해 달라고 할 때 쓴다.
---

# 누플렉스

누플렉스는 ${profile.name} 님이 지인들과 함께 쓰는 Plex 영상 라이브러리다(영화 · 드라마 · 애니 · 예능 · 다큐).
데이터는 아래 주소를 **웹 읽기 도구로 그대로 열어** 가져온다. 주소를 고치거나 검색어를 붙이지 않는다.
매번 새로 읽는다 — 목록은 계속 바뀐다.

| 알고 싶은 것 | 열 주소 |
|---|---|
| 어떤 작품이 있나 · OO 있나 | ${base}/catalog |
| 최근 추가된 작품 | ${base}/recent |
| 연재 중인 작품 · 최근 새 화 | ${base}/new |

## 답하는 법

- "OO 있어?" — catalog 를 읽고 제목 · 원제에서 찾는다. 띄어쓰기 · 대소문자 · 부분 일치까지 본다.
  없으면 비슷한 제목을 알려 주고, 원하면 신청해 주겠다고 한다.
- "뭐 볼까" · "OO 같은 거" — catalog 에서 골라 추천한다. catalog 에 없는 작품은 추천하지 않는다.
- "새로 올라온 거" · "연재 나왔어?" — new 와 recent 를 읽는다. 화 번호를 함께 말한다.
- "연재 올라오면 알려줘" — 이 대화창은 먼저 말을 걸 수 없다. 예약 작업(ChatGPT 작업 · Claude 예약 작업)에
  "매일 아침 누플렉스 새 화 확인" 을 걸자고 제안하고, 그때마다 new 를 읽어 알린다.
- 보려면 누플렉스(${site}) 또는 Plex 앱에서 제목으로 찾으면 된다고 안내한다.

## 작품 신청

AI 가 직접 보내지 않는다. 신청서를 만들어 사용자에게 **링크로** 준다. 사용자가 누르면 누플렉스 관리자
채팅이 신청서가 채워진 채로 열리고, 사용자가 전송을 누른다.

1. 먼저 catalog 에서 이미 있는지 확인한다.
2. 신청서를 이 꼴로 만든다(세 줄):
   종류 : 영화/드라마/예능 등
   제목 : 작품 제목
   내용 : 원하는 회차 · 개봉/방영 시기 등
3. 신청서 전체를 URL 인코딩해 \`${site}/?request=\` 뒤에 붙인 링크를 준다.
4. "링크를 눌러 내용을 확인하고 전송을 눌러 주세요" 라고 안내한다.
\`\`\`
`)
}
