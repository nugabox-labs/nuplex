-- 시즌 · 에피소드를 마지막으로 맞출 때 본 Plex 목록의 childCount · leafCount.
--
-- media_item.child_count · leaf_count 는 섹션 목록(/all)을 훑을 때마다 덮어쓴다.
-- 작품 updatedAt 이 그대로면 자식은 다시 받지 않으므로, 목록의 편수만 새 값이 되고
-- season 표는 옛 시즌에 머문다. 시즌 폴더를 추가해도 작품 updatedAt 이 안 바뀌는
-- 경우(굿파트너 · 시그널)가 그렇다.
--
-- 이 두 칸은 자식을 성공적으로 맞춘 뒤에만 적는다(sync/run.ts). 목록 값과 다르면
-- 다음 동기화가 자식을 다시 받는다.
--
-- 기존 child_count 로 채우지 않는다. 그 값은 자식을 안 받은 전체 훑기가 이미
-- 새 편수로 덮어 썼을 수 있어, 채우면 어긋난 시즌이 차이로 안 보인다.
-- NULL 이면 목록에 편수가 있는 쇼는 다음 전체 훑기에서 자식을 한 번 다시 받는다
-- (쇼 약 453편, 시리즈당 children · allLeaves 각 1회). 그 다음부터는 편수가 달라진 것만.

ALTER TABLE media_item
  ADD COLUMN plex_child_count integer,
  ADD COLUMN plex_leaf_count integer;
