import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { formatAiringLabel, parseAirDays } from './airing-label'

describe('formatAiringLabel', () => {
  it('요일이 하나면 요일 이름으로 쓴다', () => {
    assert.equal(formatAiringLabel({ airDays: ['화'] }), '매주 화요일 방영')
  })

  it('요일이 둘 이상이면 짧은 글자를 월→일 순으로 붙인다', () => {
    assert.equal(formatAiringLabel({ airDays: ['일', '토'] }), '매주 토·일 방영')
    assert.equal(formatAiringLabel({ airDays: ['금', '수', '월'] }), '매주 월·수·금 방영')
  })

  it('같은 요일은 한 번만 쓴다', () => {
    assert.equal(formatAiringLabel({ airDays: ['화', '화'] }), '매주 화요일 방영')
  })

  it('자유 문구가 있으면 요일 · 시각 · 채널을 무시한다', () => {
    assert.equal(
      formatAiringLabel({
        scheduleLabel: '  매주 수요일 공개  ',
        airDays: ['수'],
        airTime: '21:10',
        channel: 'tvN',
      }),
      '매주 수요일 공개',
    )
  })

  it('요일 뒤에 시각과 채널을 붙인다', () => {
    assert.equal(
      formatAiringLabel({ airDays: ['화'], airTime: '21:10', channel: 'tvN' }),
      '매주 화요일 방영 21:10 · tvN',
    )
    assert.equal(
      formatAiringLabel({ airDays: ['토', '일'], airTime: '21:10' }),
      '매주 토·일 방영 21:10',
    )
    assert.equal(
      formatAiringLabel({ airDays: ['화'], channel: 'tvN' }),
      '매주 화요일 방영 · tvN',
    )
  })

  it('요일도 자유 문구도 없으면 줄을 만들지 않는다', () => {
    assert.equal(formatAiringLabel({}), null)
    assert.equal(formatAiringLabel({ airTime: '21:10', channel: 'tvN' }), null)
    assert.equal(formatAiringLabel({ airDays: [], scheduleLabel: '   ' }), null)
  })
})

describe('parseAirDays', () => {
  it('한 글자 요일만 받는다', () => {
    assert.deepEqual(parseAirDays([' 화 ']), { ok: true, days: ['화'] })
    assert.deepEqual(parseAirDays([]), { ok: true, days: null })
    assert.deepEqual(parseAirDays(['화요일']), { ok: false })
    assert.deepEqual(parseAirDays(['월', 'X']), { ok: false })
  })
})
