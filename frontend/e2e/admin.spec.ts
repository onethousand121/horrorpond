import { ADMIN_KEY, expect, mockRequests, test } from "./fixtures";

test("쿠키가 없으면 로그인 화면으로", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL("/admin/login");
  await expect(page.getByRole("heading", { name: "관리자 로그인" })).toBeVisible();
});

test("틀린 키는 오류를 보여준다", async ({ page }) => {
  await page.goto("/admin/login");
  await page.getByPlaceholder("ADMIN_API_KEY").fill("wrong-key");
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page.getByText("관리자 키가 올바르지 않습니다.")).toBeVisible();
  await expect(page).toHaveURL("/admin/login");
});

test("맞는 키로 로그인 → 게임 목록 → 로그아웃", async ({ page }) => {
  await page.goto("/admin/login");
  await page.getByPlaceholder("ADMIN_API_KEY").fill(ADMIN_KEY);
  await page.getByRole("button", { name: "로그인" }).click();

  await expect(page).toHaveURL("/admin");
  // 기본 탭(자동 = CANDIDATE)
  await expect(page.getByRole("link", { name: "자동" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "어두운 집" })).toBeVisible();
  await expect(page.getByRole("link", { name: "등대지기" })).toHaveCount(0);

  // 알림 메일 테스트: 접힌 칸을 펼쳐 보내면 결과가 보인다
  const alert = page.locator("details").filter({ hasText: "알림 메일 테스트" });
  await alert.locator("summary").click();
  await alert.getByRole("button", { name: "테스트 메일 보내기" }).click();
  await expect(alert.getByRole("status")).toContainText("테스트 메일을 보냈어요");

  await page.getByRole("link", { name: "고정 노출" }).click();
  await expect(page).toHaveURL("/admin?tab=published");
  await expect(page.getByRole("link", { name: "등대지기" })).toBeVisible();

  await page.getByRole("link", { name: "등대지기" }).click();
  await expect(page).toHaveURL("/admin/games/6");
  await expect(page.getByRole("heading", { level: 1, name: "등대지기" })).toBeVisible();

  // 엔딩 정보는 글 편집 아래에 접혀 있고, 펼치면 저장된 구분과 목록이 보인다
  const endings = page.locator("details").filter({ hasText: "엔딩 정보 (플레이해 보고 체크)" });
  await expect(endings.getByRole("radio", { name: "멀티 엔딩" })).toBeHidden();
  await endings.locator("summary").first().click();
  await expect(endings.getByRole("radio", { name: "멀티 엔딩" })).toBeChecked();
  // 엔딩마다 영어 번역 칸이 접혀 있다
  await expect(endings.getByText("영어 번역 (선택)")).toHaveCount(2);
  await expect(endings.getByPlaceholder("엔딩 이름").first()).toHaveValue("새벽의 등대");
  // 단일 엔딩은 엔딩 설명 칸 1개만 (추가 버튼 없음), 표시 안 함은 칸이 없다
  await endings.getByRole("radio", { name: "단일 엔딩" }).check();
  await expect(endings.getByPlaceholder("엔딩 이름")).toHaveCount(1);
  await expect(endings.getByRole("button", { name: "+ 엔딩 추가" })).toHaveCount(0);
  await endings.getByRole("radio", { name: "표시 안 함" }).check();
  await expect(endings.getByPlaceholder("엔딩 이름")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "한글패치 저장" })).toBeVisible();

  // 지금 뜨는 고정 순서: 위아래로 옮기고 저장
  await page.goto("/admin/trending");
  const order = page.locator("ol").filter({ hasText: "등대지기" });
  await expect(order.locator("li").first()).toContainText("어두운 집");
  await page.getByRole("button", { name: "등대지기 위로" }).click();
  await expect(order.locator("li").first()).toContainText("등대지기");
  // 끌어다 놓기로도 옮긴다 (미리보기 1위도 바로 바뀐다)
  await order.locator("li").nth(1).dragTo(order.locator("li").first());
  await expect(order.locator("li").first()).toContainText("어두운 집");
  const preview = page.getByRole("region", { name: "메인 미리보기" });
  await expect(preview.getByText("1. 어두운 집")).toBeVisible();
  await expect(page.getByText("저장하지 않은 변경이 있어요")).toHaveCount(0);
  await order.locator("li").nth(1).dragTo(order.locator("li").first());
  await expect(preview.getByText("1. 등대지기")).toBeVisible();
  await expect(page.getByText("저장하지 않은 변경이 있어요")).toBeVisible();
  await page.getByRole("button", { name: "순서 저장" }).click();
  await expect(page.getByRole("status")).toContainText("순서를 저장했어요");

  // 오늘의 게임 후보 목록에서 바로 삭제
  const dailyList = page.locator("ul").filter({ hasText: "찾아온 사람을 모두 기억하는 집" });
  await expect(dailyList.getByRole("button", { name: "삭제" })).toBeVisible();

  await page.getByRole("button", { name: "로그아웃" }).click();
  await expect(page).toHaveURL("/admin/login");
  await page.goto("/admin");
  await expect(page).toHaveURL("/admin/login");
});

test("조사 결과 반영은 고정 순서를 결과 순서로 정한다", async ({ page, request }) => {
  await page.goto("/admin/login");
  await page.getByPlaceholder("ADMIN_API_KEY").fill(ADMIN_KEY);
  await page.getByRole("button", { name: "로그인" }).click();
  await expect(page).toHaveURL("/admin");

  await page.goto("/admin/trending");
  const research = {
    researched_at: "2026-12-07",
    games: [
      { title: "Dark House", steam_url: "https://store.steampowered.com/app/1001/", itch_url: null, why: "1위", reference_video: null, confidence: "high" },
      { title: "Lighthouse Keeper", steam_url: "https://store.steampowered.com/app/1006/", itch_url: null, why: "2위", reference_video: null, confidence: "high" },
    ],
    review_queue: [],
    warnings: [],
  };
  await page.locator('textarea[name="json"]').fill("```json\n" + JSON.stringify(research) + "\n```");
  await page.getByRole("button", { name: "반영하기" }).click();
  await expect(page.getByText("고정 순서를 결과 순서(1~2위)로 정했어요")).toBeVisible({ timeout: 30_000 });

  const saved = (await mockRequests(request, "/api/admin/games/trending-pins/order")).filter((r) => r.method === "PUT");
  // 다른 테스트의 순서 저장([6, 1])과 섞이지 않게, 이 테스트가 보낸 순서가 있는지만 본다
  expect(saved.map((r) => r.body)).toContainEqual({ gameIds: [1, 6] });
});
