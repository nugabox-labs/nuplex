import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CHILDREN_STALE_AFTER_MS, needsChildren, type NeedsChildrenInput } from './needs-children'

const NOW = new Date('2026-08-12T04:05:00+09:00')

/** 편수도 시각도 그대로인 쇼. 자식을 다시 받지 않는 기준점이다. */
function fresh(overrides: Partial<NeedsChildrenInput> = {}): NeedsChildrenInput {
  return {
    type: 'show',
    metadataChanged: false,
    addedAtChanged: false,
    childrenSyncedAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
    syncedChildCount: 1,
    syncedLeafCount: 16,
    incomingChildCount: 1,
    incomingLeafCount: 16,
    fullPass: true,
    now: NOW,
    ...overrides,
  }
}

describe('needsChildren', () => {
  it('편수와 시각이 그대로면 자식을 다시 받지 않는다', () => {
    assert.equal(needsChildren(fresh()), false)
  })

  it('작품 updatedAt 이 바뀌면 받는다', () => {
    assert.equal(needsChildren(fresh({ metadataChanged: true })), true)
  })

  it('작품 addedAt 이 바뀌면 받는다', () => {
    assert.equal(needsChildren(fresh({ addedAtChanged: true })), true)
  })

  it('자식을 한 번도 안 받았으면 받는다', () => {
    assert.equal(needsChildren(fresh({ childrenSyncedAt: null })), true)
  })

  it('영화면 편수가 달라도 시즌을 받지 않는다', () => {
    assert.equal(
      needsChildren(
        fresh({
          type: 'movie',
          metadataChanged: true,
          incomingChildCount: 2,
          incomingLeafCount: 20,
          childrenSyncedAt: null,
        }),
      ),
      false,
    )
  })

  it('시즌 수가 늘면 updatedAt 이 그대로여도 받는다', () => {
    assert.equal(needsChildren(fresh({ incomingChildCount: 2 })), true)
  })

  it('에피소드 수만 늘면 받는다', () => {
    assert.equal(needsChildren(fresh({ incomingLeafCount: 17 })), true)
  })

  it('목록이 편수를 빼먹으면 차이로 보지 않는다', () => {
    assert.equal(
      needsChildren(fresh({ incomingChildCount: null, incomingLeafCount: null })),
      false,
    )
  })

  it('스냅샷이 없고 목록에 편수가 있으면 받는다', () => {
    assert.equal(needsChildren(fresh({ syncedChildCount: null })), true)
    assert.equal(needsChildren(fresh({ syncedLeafCount: null })), true)
  })

  it('맞춘 지 7일이 넘으면 전체 훑기에서 편수가 같아도 받는다', () => {
    assert.equal(
      needsChildren(
        fresh({
          childrenSyncedAt: new Date(NOW.getTime() - CHILDREN_STALE_AFTER_MS),
        }),
      ),
      true,
    )
  })

  it('7일보다 짧으면 편수가 같은 한 받지 않는다', () => {
    assert.equal(
      needsChildren(
        fresh({
          childrenSyncedAt: new Date(NOW.getTime() - CHILDREN_STALE_AFTER_MS + 1),
        }),
      ),
      false,
    )
  })

  it('증분은 7일이 넘어도 편수가 같으면 받지 않는다', () => {
    assert.equal(
      needsChildren(
        fresh({
          fullPass: false,
          childrenSyncedAt: new Date(NOW.getTime() - CHILDREN_STALE_AFTER_MS - 1),
        }),
      ),
      false,
    )
  })

  it('증분이어도 시즌 수가 다르면 받는다', () => {
    assert.equal(
      needsChildren(fresh({ fullPass: false, incomingChildCount: 2 })),
      true,
    )
  })
})
