// 홈 "NUPLEX 에서 연재 중인 시리즈" 카드와 관리자 화면이 같이 쓰는 방영 문구.
// 에피소드 편성표가 아니라, 동기화 요청이 적어 둔 요일 · 시각 · 채널 · 자유 문구만 다룬다.

export const AIR_DAYS = ['월', '화', '수', '목', '금', '토', '일'] as const
export type AirDay = (typeof AIR_DAYS)[number]

const AIR_DAY_SET = new Set<string>(AIR_DAYS)

const AIR_DAY_LABEL: Record<AirDay, string> = {
  월: '월요일',
  화: '화요일',
  수: '수요일',
  목: '목요일',
  금: '금요일',
  토: '토요일',
  일: '일요일',
}

export interface AiringFields {
  airDays: AirDay[] | null
  airTime: string | null
  channel: string | null
  scheduleLabel: string | null
}

/** `HH:MM` (00:00–23:59). 한 자리 시 · 초는 받지 않는다. */
export function isAirTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

/**
 * 요일을 월→일 순으로 정리한다. 모르는 글자는 버린다.
 * 화면 문구와 DB 에 넣는 값이 같은 순서를 쓰게 하려고 여기 한곳에 둔다.
 */
export function canonicalAirDays(value: readonly string[] | null | undefined): AirDay[] | null {
  if (!value || value.length === 0) return null
  const known = new Set<AirDay>()
  for (const raw of value) {
    const day = raw.trim()
    if (AIR_DAY_SET.has(day)) known.add(day as AirDay)
  }
  if (known.size === 0) return null
  return AIR_DAYS.filter((day) => known.has(day))
}

/** 요청 본문용. 모르는 요일이 하나라도 있으면 실패한다. 빈 배열은 요일 없음이다. */
export function parseAirDays(
  value: readonly string[],
): { ok: true; days: AirDay[] | null } | { ok: false } {
  for (const raw of value) {
    if (!AIR_DAY_SET.has(raw.trim())) return { ok: false }
  }
  return { ok: true, days: canonicalAirDays(value) }
}

/**
 * 카드에 그대로 넣을 한 줄. 없으면 null — 카드는 지금처럼 포스터와 제목만 보여 준다.
 *
 * - `scheduleLabel` 이 있으면 그것만 쓴다. 시각 · 채널을 뒤에 붙이지 않는다.
 * - 요일이 하나면 "매주 화요일 방영", 둘 이상이면 "매주 토·일 방영".
 *   요일 사이의 가운데점은 요청한 짧은 표기라 붙여 쓴다.
 * - 요일 문구 뒤에 시각은 공백으로, 채널은 문장 구분 가운데점(` · `)으로 붙인다.
 * - 요일도 자유 문구도 없으면 시각 · 채널만으로는 줄을 만들지 않는다.
 */
export function formatAiringLabel(input: {
  scheduleLabel?: string | null
  airDays?: readonly string[] | null
  airTime?: string | null
  channel?: string | null
}): string | null {
  const custom = input.scheduleLabel?.trim()
  if (custom) return custom

  const days = canonicalAirDays(input.airDays)
  if (!days) return null

  let text =
    days.length === 1
      ? `매주 ${AIR_DAY_LABEL[days[0]]} 방영`
      : `매주 ${days.join('·')} 방영`

  const time = input.airTime?.trim()
  const channel = input.channel?.trim()
  if (time) text += ` ${time}`
  if (channel) text += ` · ${channel}`
  return text
}
