# 연재 중인 시리즈

홈 맨 위 **NUPLEX 에서 연재 중인 시리즈** 줄이다. 작품은 `featured_series`, 시즌은
`featured_season` 에 있고, 둘 다 Plex 동기화가 다시 만들지 않는 사람이 쓴 데이터다.

관리 화면(`/admin/featured`)의 체크는 그대로다. 한 작품의 `rating_key` 만 켜고 끈다.
아래 엔드포인트는 **목록 전체**를 한 번에 맞춘다.

## 토큰

`FEATURED_SYNC_TOKEN` 을 새로 둔다. 저장소에는 들어오는 Bearer 토큰이 없었다.
`PLEX_TOKEN` · FCM · 딥시크 키는 밖으로 나가는 값이고, `SESSION_SECRET` 은 쿠키 서명이다.
그 값을 이 용도로 쓰지 않는다.

| 항목 | 값 |
|---|---|
| 이름 | `FEATURED_SYNC_TOKEN` |
| 적는 파일 | 운영 NAS `/volume1/Develop/webapps/nuplex/.env` |
| 누가 넣나 | 사람이 직접. 커밋하지 않는다. 예시 값은 `.env.example` 에만 빈 칸으로 있다 |
| 읽는 곳 | web. `process.env['FEATURED_SYNC_TOKEN']` 으로 기동 중에 읽는다 |
| 비어 있으면 | Bearer 인증은 꺼진다. 관리자 쿠키만 된다 |

값에 `$` 를 넣지 않는다. docker compose 가 변수로 해석한다. `openssl rand -hex 32` 를 권한다.
앞뒤 공백은 무시한다. `.env` 를 고친 뒤에는 web 컨테이너를 다시 만들어야 프로세스에 들어간다.

`compose.yml` 의 `env_file` 이 `.env` 를 web · sync · db 에 같이 넘긴다. 이 토큰을 읽는 코드는 web 의 이 엔드포인트뿐이다.

## `PUT /api/admin/featured/sync`

인증은 둘 중 하나다. 다른 `/api/admin` 은 바꾸지 않았다.

- `Authorization: Bearer <FEATURED_SYNC_TOKEN>` — 상수 시간 비교(SHA-256 다이제스트). 환경변수가 비어 있으면 거절
- 기존 관리자 쿠키 `nuplex_admin`

Bearer 호출은 프로필 쿠키가 없어도 된다. 토큰이 틀리면 401 `{ "error": "인증이 필요합니다." }`.

본문이 JSON 이 아니거나 아래 검증에 걸리면 400 `{ "error": "…" }` 이고 **아무것도 쓰지 않는다.**
항목 일부가 라이브러리에서 안 맞아도 HTTP 는 200 이다. `failed` · `unresolved` 를 봐야 한다.

### 요청

```json
{
  "dryRun": false,
  "items": [
    {
      "title": "원피스",
      "year": 1999,
      "sectionId": 11,
      "season": 23,
      "aliases": ["ONE PIECE"],
      "airDays": ["일"],
      "airTime": "21:10",
      "channel": "tvN",
      "scheduleLabel": "매주 수요일 공개"
    }
  ]
}
```

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `dryRun` | boolean | 아니오 | 없으면 `false`. 같은 결과를 계산만 하고 쓰지 않는다 |
| `items` | array | 예 | 원하는 상태 전체. `[]` 이면 연재 행을 모두 지운다. 최대 200 |
| `items[].title` | string | 예 | 비어 있으면 안 된다. 최대 300자 |
| `items[].year` | integer | 아니오 | 1800–2100. `media_item.year`(작품 시작 연도). 시즌 방영년이 아니다 |
| `items[].sectionId` | integer | 아니오 | `library_section.id` (Plex 섹션 키). 1 이상 |
| `items[].season` | integer | 아니오 | 있으면 `featured_season`, 없으면 `featured_series`. 값은 `season.season_index` (0 은 스페셜, 최대 999) |
| `items[].aliases` | string[] | 아니오 | 제목 · 원제와 똑같이 맞출 다른 표기. 최대 20개 |
| `items[].airDays` | string[] | 아니오 | `월` `화` `수` `목` `금` `토` `일` 만. 최대 7. 저장할 때 월→일 순으로 정리하고 중복은 버린다 |
| `items[].airTime` | string | 아니오 | `HH:MM` (00:00–23:59) |
| `items[].channel` | string | 아니오 | 최대 40자. 공백만 있으면 없는 것으로 본다 |
| `items[].scheduleLabel` | string | 아니오 | 카드에 그대로 쓸 문구. 최대 80자 |

`year` · `sectionId` · `season` 에 `null` 을 넣으면 400 이다. 빼면 조건 없음(시즌 키를 빼면 작품 행)이다.
`airDays` · `airTime` · `channel` · `scheduleLabel` 은 빼거나 `null` 이면 그 칸을 비운다.
모르는 필드(회차, 방영일 등)는 무시하고 저장하지 않는다.

한 항목이 검증에 실패하면 요청 전체가 400 이다. 일부만 적용하지 않는다.

### 맞추는 법

1. 제목과 별칭을 NFC 로 정규화하고 앞뒤 공백을 뺀 뒤, `media_item.title` · `original_title` 과 **정확히** 비교한다. 대소문자를 접지 않는다. 가운데 공백도 접지 않는다.
2. 대상은 `type = 'show'` 이고 `deleted_at` 이 비어 있는 작품뿐이다.
3. `year` 가 있으면 그 연도만, `sectionId` 가 있으면 그 섹션만 남긴다. 둘 다 있으면 둘 다 맞아야 한다.
4. 후보가 0 이면 그 항목은 `unresolved`. 2 개 이상이면 `failed`. 나머지는 계속한다.
5. `season` 이 있으면 그 작품의 `season_index` 가 같은 시즌을 찾는다. 없으면 `unresolved`(작품 행으로 바꾸지 않는다). 둘 이상이면 `failed`.
6. 같은 작품 또는 같은 시즌이 목록에 두 번 나오면 뒤의 항목은 `failed`.
7. 맞은 항목만 원하는 상태로 본다. 그 항목의 `sort_order` 는 요청 배열 인덱스다(0 이 맨 앞). 작품 행과 시즌 행이 이 숫자로 섞여 홈에 나온다.
8. `failed` 와 `unresolved` 가 모두 비어 있을 때만, 원하는 상태에 없는 기존 행을 지운다. 방영 문구를 빼면 그 칸은 NULL 이 된다.
9. 하나라도 `failed` 또는 `unresolved` 이면 삭제는 하지 않는다. 맞은 항목의 추가 · 수정 · `sort_order` 는 그대로 적용한다. 남긴 행은 요청 길이 다음 번호부터 붙인다. 남긴 행끼리의 순서는 바꾸지 않는다. 지금 홈과 같이 `sort_order` 가 작은 것이 앞이고, 같으면 나중에 켠 행이 앞이다.
10. 쓰기는 한 트랜잭션이다. `dryRun: true` 면 계산만 하고 롤백하므로 응답 내용은 같다.

제목은 있는데 연도 · 섹션이 어긋나면 `unresolved` 이고, `candidates` 에 걸러지기 전의 작품을 담는다.
맞추지 못한 항목이 있으면 기존 행은 `skippedDeletes` 로 보고만 하고 지우지 않는다. 전부 맞았을 때 지워질 행은 `disabled` 에 있다.

관리 화면에서 체크를 끄면 그 행(문구 포함)이 지워진다. 다시 켜면 문구는 없고, 다음 동기화가 목록에 그 작품이 있을 때만 돌아온다. 체크 화면은 문구를 고치지 않는다.

### 응답 `200`

```json
{
  "dryRun": false,
  "enabled": [
    {
      "index": 0,
      "title": "원피스",
      "kind": "season",
      "action": "insert",
      "ratingKey": "123",
      "showRatingKey": "100",
      "matchedTitle": "원피스",
      "year": 1999,
      "sectionId": 11,
      "season": 23,
      "sortOrder": 0,
      "airDays": ["일"],
      "airTime": "21:10",
      "channel": null,
      "scheduleLabel": null,
      "airingLabel": "매주 일요일 방영 21:10"
    }
  ],
  "unchanged": [],
  "disabled": [],
  "skippedDeletes": [
    {
      "kind": "series",
      "ratingKey": "999",
      "title": "끝난 드라마",
      "year": 2010,
      "sectionId": 3,
      "season": null,
      "sortOrder": 5,
      "airDays": null,
      "airTime": null,
      "channel": null,
      "scheduleLabel": null,
      "airingLabel": null,
      "reason": "요청 중 맞추지 못한 항목이 있어 이 행은 지우지 않았습니다."
    }
  ],
  "failed": [
    {
      "index": 3,
      "title": "원피스",
      "year": null,
      "sectionId": null,
      "season": null,
      "reason": "같은 제목의 작품이 2개라 고르지 못했습니다.",
      "candidates": [
        {
          "kind": "show",
          "ratingKey": "100",
          "title": "원피스",
          "originalTitle": "ONE PIECE",
          "year": 1999,
          "sectionId": 11
        }
      ]
    }
  ],
  "unresolved": [
    {
      "index": 4,
      "title": "없는 작품",
      "year": null,
      "sectionId": null,
      "season": null,
      "reason": "라이브러리에서 작품을 찾지 못했습니다."
    }
  ]
}
```

| 배열 | 의미 |
|---|---|
| `enabled` | 새로 넣거나 `sort_order` · 방영 문구가 바뀐 항목. `action` 은 `insert` 또는 `update` |
| `unchanged` | 이미 같고 순서 · 문구도 같은 항목 |
| `disabled` | 전부 맞아서 지운 행. 맞추지 못한 항목이 있으면 `[]` |
| `skippedDeletes` | 지웠어야 하나 남긴 행. 모양은 `disabled` 와 같고 `reason` 이 붙는다. `sortOrder` 는 요청 뒤에 붙인 뒤의 순서. 전부 맞으면 `[]` |
| `failed` | 후보가 둘 이상이거나 목록 안에서 같은 행이 다시 나온 항목 |
| `unresolved` | 작품 또는 시즌을 찾지 못한 항목 |

위의 응답 예는 요청이 5개(`sortOrder` 0 인 맞은 항목, 그리고 실패한 항목)라서 남긴 행의 `sortOrder` 가 5 다. 요청이 전부 맞으면 `skippedDeletes` 는 빈 배열이고, 같은 행이 `disabled` 에 들어간다.

`kind` 가 `series` 이면 `ratingKey` 는 작품 키이고 `showRatingKey` 와 같다.
`season` 이면 `ratingKey` 는 시즌 키이고 `showRatingKey` 는 작품 키이다.
`airingLabel` 은 홈 카드에 나올 문구다. 없으면 `null`.

시즌 후보가 겹치면 `failed.candidates[].kind` 가 `season` 이다(`ratingKey`, `title`, `season`, `showRatingKey`).

### curl

토큰은 `.env` 의 값으로 바꾼다. 운영에 쓰기 전에 `dryRun` 을 `true` 로 한 번 본다.

```bash
curl -sS -X PUT 'https://nuplex.nugabox.com/api/admin/featured/sync' \
  -H 'Authorization: Bearer <FEATURED_SYNC_TOKEN>' \
  -H 'Content-Type: application/json' \
  -d '{
    "dryRun": true,
    "items": [
      {"title":"원피스","year":1999,"sectionId":11,"season":23,"airDays":["일"],"airTime":"21:10"},
      {"title":"명탐정 코난","year":1996,"sectionId":11,"airDays":["토"]},
      {"title":"대탈출","aliases":["대탈출-도시괴담"],"sectionId":9,"season":6,"scheduleLabel":"매주 수요일 공개","channel":"tvN"}
    ]
  }'
```

## 카드 문구

`lib/airing-label.ts` 의 `formatAiringLabel` 하나만 쓴다. 홈 카드와 `/admin/featured` 가 같은 문자열이다.

| 조건 | 문구 |
|---|---|
| `scheduleLabel` 이 있음 | 그 문구만. 시각 · 채널을 붙이지 않는다. 예: `매주 수요일 공개` |
| 요일 1개 | `매주 화요일 방영`. 시각이 있으면 `매주 화요일 방영 21:10`. 채널이 있으면 ` · tvN` |
| 요일 2개 이상 | `매주 토·일 방영`. 요일 사이 가운데점은 붙여 쓴다. 순서는 월→일 |
| 요일도 자유 문구도 없음 | 줄을 만들지 않는다. 카드는 포스터와 제목만 |

요일 사이의 `·` 만 붙여 쓴다. 채널 앞 가운데점은 다른 문구와 같이 앞뒤에 공백을 둔다.

컬럼은 `database/0019_featured_airing.sql` 의 `air_days` · `air_time` · `channel` · `schedule_label` (둘 다 NULL 허용).
배포 스크립트는 재시작 전에 마이그레이션을 적용한다. 컬럼 없이 새 코드가 뜨면 홈 조회가 실패한다.
