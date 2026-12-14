// 시리즈의 시즌 · 에피소드를 다시 받을지 판단한다.
//
// 섹션 목록(/library/sections/{id}/all)의 쇼 한 건이 주는 값 가운데 구조 신호만 쓴다.
//   updatedAt   — 작품 레코드가 바뀐 시각. 기존 조건.
//   addedAt     — 작품이 라이브러리에 들어온 시각. 시청과 무관하다.
//   childCount  — 시즌 수.
//   leafCount   — 에피소드 수.
// viewedLeafCount · lastViewedAt 은 토큰 주인이 재생할 때마다 바뀐다.
// 그걸 신호로 쓰면 누군가 보기만 해도 시즌을 다시 받는다. 쓰지 않는다.
//
// child_count · leaf_count 컬럼은 목록을 훑을 때마다 덮이므로 비교 기준으로 못 쓴다.
// 자식을 다 맞춘 뒤에만 적는 plex_child_count · plex_leaf_count 와 비교한다.

/** 전체 훑기에서 이 시각보다 오래된 자식은 편수가 같아도 다시 맞춘다. */
export const CHILDREN_STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export interface NeedsChildrenInput {
  type: string
  /** 행이 없거나 목록의 updatedAt 이 저장된 plex_updated_at 과 다르다. */
  metadataChanged: boolean
  /** 목록의 addedAt 이 저장된 plex_added_at 과 다르다. 새 행은 metadataChanged 가 이미 참이다. */
  addedAtChanged: boolean
  childrenSyncedAt: Date | null
  /** 자식을 마지막으로 맞출 때 적어 둔 편수. 목록용 child_count 가 아니다. */
  syncedChildCount: number | null
  syncedLeafCount: number | null
  incomingChildCount: number | null
  incomingLeafCount: number | null
  /** 매일 전체 훑기일 때만 참. 증분은 30분마다라 7일 안전망을 여기 넣지 않는다. */
  fullPass: boolean
  now: Date
}

export function needsChildren(input: NeedsChildrenInput): boolean {
  if (input.type !== 'show') return false
  if (input.metadataChanged || input.addedAtChanged || input.childrenSyncedAt === null) {
    return true
  }
  if (countChanged(input.syncedChildCount, input.incomingChildCount)) return true
  if (countChanged(input.syncedLeafCount, input.incomingLeafCount)) return true
  if (!input.fullPass) return false
  return input.now.getTime() - input.childrenSyncedAt.getTime() >= CHILDREN_STALE_AFTER_MS
}

/**
 * 목록이 편수를 빼먹으면 신호가 아니다. null 과 숫자를 다르다고 보면
 * 그 쇼를 전체 훑기마다 다시 받는다.
 */
function countChanged(synced: number | null, incoming: number | null): boolean {
  if (incoming === null) return false
  return synced !== incoming
}
