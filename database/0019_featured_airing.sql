-- 연재 카드의 방영 안내.
--
-- 에피소드 편성표가 아니다. 홈 줄에 붙일 짧은 문구(요일 · 시각 · 채널 · 자유 문구)만
-- 적어 둔다. Plex 동기화는 이 칸을 건드리지 않는다.
-- 넣는 경로는 PUT /api/admin/featured/sync 하나다(docs/FEATURED.md).
--
-- 기존 행은 전부 NULL 이라 카드는 지금처럼 포스터와 제목만 나온다.

ALTER TABLE featured_series
  ADD COLUMN air_days text[],
  ADD COLUMN air_time text,
  ADD COLUMN channel text,
  ADD COLUMN schedule_label text;

ALTER TABLE featured_season
  ADD COLUMN air_days text[],
  ADD COLUMN air_time text,
  ADD COLUMN channel text,
  ADD COLUMN schedule_label text;
