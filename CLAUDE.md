## 새 세션 시작 시
- 운영자와의 작업 약속(항상 한국어, 머지 전 확인, 04:00–05:30 KST 머지 금지 등), 개발·테스트·배포 절차, 진행 상황은 docs/HANDOFF.md를 먼저 읽는다

## Architecture Decisions (horrorpond MVP)
- Frontend: Next.js App Router, ISR(revalidate 3600), 서버 컴포넌트에서만 백엔드 호출
  다국어(ko/en): 라우트는 app/[lang], 한국어는 접두사 없는 주소(proxy가 /ko로 rewrite), 영어는 /en.
  언어 선택 쿠키(NEXT_LOCALE) 우선, 첫 화면(/)만 브라우저 언어로 /en 이동. UI 문구는 lib/i18n 사전
  SEO: 페이지마다 alternatesFor(canonical+hreflang), 상세에 VideoGame JSON-LD, 업적 공략 전용 페이지(/games/{slug}/achievements),
  색인용 모음 페이지(/collections/{trending|upcoming|free|korean|picks}, korean은 한국어만), 사이트맵은 GET /api/sitemap/games 한 번으로,
  검색엔진 소유 확인은 GOOGLE_/NAVER_SITE_VERIFICATION 환경변수
  빌드는 백엔드에 의존하지 않음: 동적 경로는 generateStaticParams가 [] 반환,
  데이터를 쓰는 고정 경로는 connection()으로 요청 시 렌더링 + fetch 데이터 캐시(1h, 태그)
- Backend: Spring Boot 4.1.x / Java 17, 모듈러 모놀리스
  패키지 모듈: catalog(게임/장르 도메인, 장르 조회 API),
  curation(큐레이션 관리 API + 공개 게임 조회 API), ingestion(수집), common
  (공개 사이트의 게임은 곧 큐레이션된 게임이며, Article 조합이 필요하므로 공개 게임 조회는 curation이 담당)
  ingestion은 catalog/curation 서비스를 직접 호출하지 않고 Repository 레벨로만 반영
- DB: PostgreSQL 16, Flyway 마이그레이션. Redis 미사용(MVP)
- 노출 정책(공포게임 허브): Game.status = CANDIDATE | PUBLISHED | HIDDEN. 규칙은 Game.isPubliclyVisible / ExposurePolicy 한 곳
  HIDDEN 비노출, PUBLISHED(큐레이터 공개) 항상 노출, CANDIDATE(수집됨)는 성인 아님 AND (출시 예정 OR 출시 후 new-release-days(10)일 이내 OR 리뷰 ≥ min-reviews(10))면 자동 노출 (AutoExposure)
  큐레이터 글은 선택. 종류(curation_article.kind)는 PICK("주인장 추천", 장점 포인트 1개 이상 필요, 추천 목록·주인장 추천 줄)
  | REVIEW("플레이 후기", 포인트 선택, 후기 뱃지, picked 목록에는 안 나옴). 주인장 추천 줄·탭(keeper=true)은 추천 → 후기 → 주인장 영상만 순. 플레이 영상(play_video)·업적 공략(achievement_guide)도 선택이며 없으면 사이트에서 영역을 숨긴다
  (관리 화면에서 목록 전체를 한 번에 저장, 유튜브 주소는 YoutubeVideoId가 검증).
  업적 아이콘: achievement_guide.icon_url(Steam 커뮤니티 CDN 업적 이미지 주소만: shared.*.steamstatic.com/community_assets/images/apps/(최근 게임은 여기만) 또는 예전 cdn.*/steamcommunity/public/images/apps/, AchievementIconUrl이 검증. 이미지는 저장하지 않음).
  관리 화면 "Steam에서 불러오기" = GET /api/admin/ingestion/steam-achievements?appid (SteamCommunityClient가 업적 페이지에 심긴 JSON을 읽음, 영어, 저장 안 함)
  play_video.kind = KEEPER(주인장 영상, 뱃지·주인장 추천 기준) | REFERENCE(다른 채널 참고 영상, channel_name 필수).
  참고 영상은 주인장 영상이 없을 때만 상세에 "참고 영상 · 채널"로 보이고 뱃지·추천 줄에는 안 쓴다. API는 /videos와 /reference-videos로 분리
  엔딩: game.ending_type(SINGLE | MULTIPLE | null=표시 안 함) + ending_guide(이름·보는 방법·영상, MULTIPLE은 여러 개, SINGLE은 엔딩 설명 1개까지, null은 없음). PUT /endings가 구분과 목록을 함께 교체.
  단일 엔딩에 설명이 있으면 펼쳤을 때 그 설명, 없으면 "엔딩이 하나" 안내.
  업적 공략·엔딩은 선택적 영어 번역(name_en·description_en)이 있으면 lang=en 응답의 name·description에 반영(없는 값은 한국어), 관리 응답만 번역 칸을 그대로 준다
  상세는 큐레이터 글 아래(글이 없으면 업적 공략 아래)에 SINGLE·MULTIPLE 모두 같은 모양의 닫힌 details 스포일러("엔딩 정보 · 스포일러 주의", 개수도 펼쳐야 보임). 멀티 엔딩 여부 자체가 스포일러라 카드에는 표시하지 않는다
  유저 한글패치: korean_patch(https 배포처 주소·제작자·메모, KoreanPatch가 검증). korean=true 필터에 포함, 카드 "한글패치" 뱃지(공식 한국어면 안 붙음)·상세 지원 언어 아래 nofollow ugc 링크, 한국어 화면만
  성인 게임(adult)은 자동 노출 제외, 고정 노출해도 이미지 흐림 + 19 표시, 상세는 소개·미디어 없이 Steam 링크만, noindex·사이트맵 제외 장르 = 큐레이터 지정 장르 ∪ SteamSpy 태그 매핑(genre.steam_tags)
- "지금 뜨는"(sort=TRENDING): 최근 7일 리뷰 증가량(지금 리뷰 수 − 7~14일 전 game_metric_daily 최댓값, 출시 7일 이내는 0부터) desc.
  기록 없는 게임은 빠짐. 상위 5개 태그에 Horror 계열 필요(DB 함수 horror_in_top_tags, itch는 예외).
  큐레이터 조정 game.trending_override: PINNED(맨 앞) / EXCLUDED(제외) — 관리 화면 "지금 뜨는" 칸.
  고정 게임끼리는 game.trending_pin_order 순(관리 화면 /admin/trending "고정 순서", PUT trending-pins/order), 순서 없는 고정 게임은 그 뒤
  매주 반영: 조사 JSON(Claude 예약 작업 + YouTube Data API, docs/HANDOFF.md)을 관리 화면 /admin/trending에 붙여넣기 → 서버 액션이 lookup(appid·itch 주소)·추가·
  고정(trending_auto=true)·참고 영상(oEmbed 확인)·지난주 자동 고정 해제(결과 5개 이상일 때, 관리자 고정은 유지)·
  고정 순서를 결과 순서로(결과에 없는 고정 게임은 그 뒤, 이후 "고정 순서"에서 수정)
- 오늘의 게임(메인 "지금 뜨는" 아래 큰 카드 1개): daily_pick_candidate(게임당 1행, 한 줄 소개 필수·영어 소개·개발사 제공·날짜 고정 선택).
  오늘(한국) 날짜 고정 후보 → 없으면 후보(고정 없음 또는 지난 날짜) + 주인장 게임(keeper=true: 추천·후기·주인장 영상) 중 날짜 기준 가중치 무작위
  (후보 가중치 5, 하루 동안 고정, 이틀 연속 같은 게임 금지).
  사이트에 안 보이는 게임·성인 게임은 건너뜀. GET /api/games/daily-pick(없으면 204), 관리 PUT/DELETE /api/admin/games/{id}/daily-pick, 목록 GET /api/admin/games/daily-picks
  메인 "꾸준히 사랑받는 명작" 줄은 누적 인기 상위 40개 중 요청마다 8개 무작위
- 장르: 자체 택소노미(curator 관리) + SteamSpy 태그 자동 매핑. Steam genres/categories는 참고용 raw 데이터로만 보관
- 수집: discovery(Steam 스토어 검색: Horror 전체 최신 출시순(약 1.5만, 중간 실패 시 받은 데까지) + 인기 출시 예정 200, 검색 429는 60s 쉬고 같은 페이지 재시도(연속 3번이면 포기), SteamSpy tag 전체(2025년 이후 누락 많음)) → enrichment(appdetails, 1.5s throttle, 429→60s backoff)
        → raw_snapshot(JSONB) 저장 → normalize(별도 단계, 재실행 가능)
  enrichment 우선순위: MANUAL → 출시 무렵 재확인 → STEAM_SEARCH(신작) → STEAMSPY_TAG → 갱신 → 재시도
  출시 무렵 재확인: 아직 "출시 예정"인데 출시일이 14일 전~3일 뒤인 게임은 7일 주기를 기다리지 않고 매일 다시 받는다(하루 최대 150개, 연기·출시 반영)
  출시일이 없는 "출시 예정" 게임은 "지금 뜨는" 고정(PINNED)일 때만 이 대상(매일·매시간 출시 확인)에 들어간다 (동향 조사로 추가된 게임이 출시 예정으로 남지 않게)
  매시간 출시 확인(ReleaseCheckScheduler, 매시 20분, job RELEASE_CHECK, 알림 메일 없음): 출시일 어제~내일인 "출시 예정" 게임(숨김 제외, 최대 60개)을
  같은 길(appdetails → 스냅샷 → normalize)로 다시 받는다. 하루 1회 수집과 같은 락(15분), 잡혀 있으면 건너뜀, 429 2번이면 중단, 대상 없으면 job 안 남김
  출시 표시: 출시 예정 = coming_soon AND (출시일 없음 OR 출시일 ≥ 오늘(한국)). 출시일이 오늘인데 안 풀렸으면 "오늘 출시 예정", 지났는데 남아 있으면 출시로 본다
  enrichment는 자동 발견(SteamSpy/검색) seed를 먼저 SteamSpy appdetails(1s 간격) 상위 태그로 판정해
  상위 10개 태그 안에 Horror 계열 태그가 없으면 NOT_HORROR로 기록하고 Steam 호출에서 제외 (MANUAL seed는 판정 안 함)
  SteamSpy 과부하 응답(HTTP 200 + "Connection failed: Too many connections")은 30s 쉬고 재시도, 판정 연속 3회 실패면 enrichment 중단
  appdetails에 recommendations(리뷰 수)가 없으면 appreviews로 받아 같은 모양으로 채운다
  리뷰 수 기록(트렌드용): game_metric_daily(game_id, store, captured_on) 하루 1건. normalize가 리뷰 수를 반영할 때 함께 남기고,
  파이프라인 마지막 METRICS 단계가 appreviews로 최근 30일 출시작 → 리뷰 10개 이상 게임(기록 오래된 순)을 하루 최대 400개 기록
  (Game.reviewCount도 갱신). 숨김·성인·출시 전은 제외. enrichment 예산은 lock 80%에서 METRICS 몫을 뺀 값
  한국어 자동 번역: 한국어 소개(short_description)에 한글이 없으면 TRANSLATE 단계(파이프라인 마지막)가 DeepL로 번역해
  game.short_description_ko_auto에 저장 (한국어 화면만 사용, "자동 번역" 표시). Steam 소개가 바뀌면 Game이 번역을 지운다.
  DEEPL_API_KEY 없으면 건너뜀. 이달 남은 한도 − monthly-reserve(2만 자) 안에서 한 번에 최대 15만 자, 공개·출시 예정·최근·리뷰 많은 순
  itch.io(ITCH 단계, NORMALIZE 다음): 게임잼 작품이 너무 많아 공포 태그 평점순 목록(20페이지)에서 평가 수 ≥ min-ratings(500)인
  게임만 itch_game_seed로 받고, 게임 페이지(HTML, 2s 간격, 하루 최대 100개, 7일마다 갱신)를 Game(source=ITCH)에 반영.
  평가 수는 reviewCount 자리에 넣고(목록에서 매일 갱신, game_metric_daily store=ITCH), 노출 규칙은 Steam과 같다.
  관리자는 itch.io 주소로 아무 게임이나 바로 추가(POST /api/admin/ingestion/itch) → 평가가 적으면 고정 노출로 공개
  지원 언어: appdetails supported_languages(한국어 이름, "*"는 음성)를 코드로(game.languages/audio_languages, ko·en·zh-Hans…).
  카드·상세에 "한국어" 배지(한국어 화면만), 상세에 지원 언어 목록, 목록 필터 korean=true. 음성 지원은 데이터만 두고 화면에 안 보인다
  가격: appdetails is_free·price_overview.initial(할인 전 정가, KRW ×100) / itch min_price(USD 센트, 0이면 무료)를
  game.is_free·price_amount·price_currency에. 카드에 "무료" 뱃지, 상세에 정가 + "할인은 상점에서 확인", 목록 필터 free=true.
  할인가는 보여주지 않고(하루 1회 수집이라 금방 틀림), 출시 전 게임은 가격을 숨긴다
  영어 텍스트(이름·짧은 소개·출시일)는 appdetails(l=english, filters=basic,release_date)로 받아 같은 스냅샷의 english 키에 붙인다.
  공개 API는 lang=ko|en (영어 값이 없으면 한국어). 큐레이터 글은 선택적 영어 번역(curation_article.*_en, 관리 화면에서 입력)이 있을 때만 영어 화면에 영어로
- 트리거: @Scheduled 일 1회 + POST /api/admin/ingestion/run (X-Admin-Key)
  실행이 끝나면 FAILED 단계가 있을 때만 알림 메일 1통(IngestionAlertNotifier → Resend HTTP API).
  RESEND_API_KEY·ALERT_EMAIL_TO 환경변수가 없으면 로그만 남긴다
- 관리 화면: Next.js /admin. Admin Key를 httpOnly 쿠키에 두고 서버에서만 백엔드 호출.
  변경 서버 액션은 updateTag("games")로 공개 페이지 캐시를 즉시 만료
- 배포: 서버 1대 Docker Compose(PostgreSQL + Caddy + app-blue/app-green). deploy/README.md
  CI(GitHub Actions)가 테스트 통과 jar를 올리고 deploy.sh가 blue/green 무중단 전환(readiness 기준)
  프론트는 Vercel. SITE_INDEXING=true 전까지 전체 noindex(비공개 운영)
- 동시성: ShedLock(JDBC provider)
- 외부 HTTP: RestClient + Spring Framework 7 @Retryable.
  Steam 호출은 단일 스레드 순차 실행 + 1.5s 고정 간격으로 제어
  (rate limiter 라이브러리 미사용). 429는 클라이언트에서 명시적으로 60s 대기
- 게임 소스: STEAM | ITCH | MANUAL, 외부 ID nullable

## Security Rules
- Steam API Key, Admin Key 등 비밀값은 환경변수로만 주입. yml에 기본값 금지.
  로컬 DB 접속 정보(docker-compose 값)만 예외

## Package Rules
- 기능별 패키지: catalog, curation, ingestion, common
- 각 기능 내부: domain / repository / application / api / (ingestion만) client
- 의존 방향: curation → catalog, ingestion → catalog. catalog는 다른 기능을 모름.
  역방향 의존 금지

## Entity Rules
- setter 금지. 상태 변경은 의도가 드러나는 메서드로만
- @NoArgsConstructor(access = PROTECTED), 생성은 정적 팩토리
- Lombok @Data/@EqualsAndHashCode/@Setter 엔티티에 사용 금지. @ToString은 연관관계 제외
- enum은 @Enumerated(STRING)
- 시간 타입은 Instant (TIMESTAMPTZ), 날짜는 LocalDate
- 다른 애그리거트는 ID로만 참조 (예: CurationArticle.gameId)

## Migration Rules
- 블루그린 배포 대비: 모든 마이그레이션은 직전 버전 애플리케이션과 호환되어야 함
- 컬럼/테이블 삭제·이름 변경은 expand → migrate → contract 단계로 분리 배포
- 이미 적용된 마이그레이션 파일 수정 금지 (새 버전으로만 변경)

## Transaction Rules
- 외부 HTTP 호출과 sleep은 트랜잭션 밖에서. 트랜잭션은 아이템 1건 단위
- @Transactional/@Retryable은 프록시 기반: 같은 클래스 내부 호출 금지, 별도 빈으로 분리

## Test Rules
- 개발 중에는 변경한 영역의 테스트만 실행 (./gradlew test --tests '패키지.*')
- 작은 수정(화면·검증·문구 등 한 영역)은 변경 영역 테스트만 돌리고 커밋한다. 전체 테스트는 CI가 PR마다 돌린다
- 마이그레이션·여러 영역에 걸친 기능·수집 파이프라인 변경은 커밋 직전에 로컬 전체 테스트도 실행
