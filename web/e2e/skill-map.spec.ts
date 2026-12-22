import { expect, test, type Page } from "@playwright/test";
import { createAnalyzedJob, ensureKnowledgePage, registerUser } from "./helpers";

/** 整份測試共用一個自己註冊的帳號（理由同 usability.spec.ts） */
const STATE = "test-results/skill-map-state.json";
test.use({ storageState: STATE });
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await registerUser(page, "skillmap");
  await context.storageState({ path: STATE });
  await context.close();
});

const peak = (page: Page, name: string) => page.getByRole("list", { name: "地圖上的技能" }).getByRole("button", { name: new RegExp(`^${name}，`) });
const levels = (page: Page, name: string) => page.getByRole("group", { name: `${name} 在地圖上的程度` });
/** 每一級等高線的圈數 */
const rings = (page: Page) => page.locator(".skill-map path").evaluateAll((paths) => paths.map((p) => (p.getAttribute("d")?.match(/M/g) ?? []).length));

/** 可點範圍互相重疊的技能 */
const overlappingPeaks = (page: Page) =>
  page.locator(".skill-map li button").evaluateAll((els) => {
    const boxes = els.map((el) => ({ name: el.textContent, box: el.getBoundingClientRect() }));
    return boxes.flatMap(({ name, box: a }, i) =>
      boxes.slice(i + 1).flatMap(({ name: other, box: b }) => (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom ? [`${name}／${other}`] : [])),
    );
  });

test("沒有技能也沒有職缺時不畫地圖，只有空狀態", async ({ page }) => {
  await page.goto("/skills");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".skill-map")).toHaveCount(0);
});

test("職缺要求的技能是空心點；選了程度山就長高，重新整理後還在", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  await createAnalyzedJob(page);
  await page.goto("/skills");
  await expect(peak(page, "React")).toHaveAccessibleName("React，未評估");
  expect(await rings(page)).toEqual([0, 0, 0, 0]);

  // 全程只用鍵盤
  await peak(page, "React").focus();
  await page.keyboard.press("Enter");
  await levels(page, "React").getByRole("button", { name: "3 能實作" }).focus();
  await page.keyboard.press("Enter");
  await expect(peak(page, "React")).toHaveAccessibleName("React，能實作");
  await expect.poll(() => rings(page)).toEqual([1, 1, 1, 0]);

  await page.reload();
  await expect(peak(page, "React")).toHaveAccessibleName("React，能實作");
  expect(await rings(page)).toEqual([1, 1, 1, 0]);
  // 伺服器與瀏覽器畫的是同一張圖（沒有 hydration 不一致）
  expect(problems).toEqual([]);
});

test("評估後多出相關技能時，原有的技能留在原地", async ({ page }) => {
  // Docker 有知識頁，評估後才會帶出和它相關的知識
  await ensureKnowledgePage(page, "Docker", "docker");
  await page.goto("/skills");
  const spots = () => page.locator(".skill-map li").evaluateAll((els) => Object.fromEntries(els.map((el) => [el.textContent, (el as HTMLElement).style.cssText])));
  const before = await spots();
  await peak(page, "Docker").click();
  await levels(page, "Docker").getByRole("button", { name: "2 能解釋" }).click();
  await expect.poll(async () => Object.keys(await spots()).length).toBeGreaterThan(Object.keys(before).length);
  expect(await spots()).toMatchObject(before);
});

test("沒點過任何山就改程度：說明留在同一項；連續點選以最後一次為準", async ({ page }) => {
  await page.goto("/skills");
  // 預設顯示最高的 React（3 級）；降到 1 級後最高的是 Docker
  await levels(page, "React").getByRole("button", { name: "1 知道概念" }).click();
  await expect(levels(page, "React")).toBeVisible();
  await levels(page, "React").getByRole("button", { name: "4 能獨立應用" }).click();
  await levels(page, "React").getByRole("button", { name: "2 能解釋" }).click();
  await expect(peak(page, "React")).toHaveAccessibleName("React，能解釋");
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(peak(page, "React")).toHaveAccessibleName("React，能解釋");
});

test("存檔時斷線：程度退回原本的，並在同一項顯示原因", async ({ page, context }) => {
  await page.goto("/skills");
  await peak(page, "React").click();
  await context.setOffline(true);
  await levels(page, "React").getByRole("button", { name: "4 能獨立應用" }).click();
  await expect(page.getByText("連線失敗，請檢查網路後再試。")).toBeVisible();
  await expect(peak(page, "React")).toHaveAccessibleName("React，能解釋");
  await context.setOffline(false);
});

test.describe("筆電高度", () => {
  test.use({ viewport: { width: 1366, height: 700 } });

  test("點最上面的山，說明看得到，山也還在畫面裡", async ({ page }) => {
    await page.goto("/skills");
    const names = await page.locator(".skill-map li").evaluateAll((els) => els.sort((a, b) => parseFloat((a as HTMLElement).style.top) - parseFloat((b as HTMLElement).style.top)).map((el) => el.textContent!));
    await peak(page, names[0]).click();
    await page.waitForTimeout(600);
    await expect(levels(page, names[0])).toBeInViewport({ ratio: 1 });
    await expect(peak(page, names[0])).toBeInViewport({ ratio: 1 });
  });
});

for (const width of [320, 768, 1024, 1280]) {
  test(`${width}px 寬：標籤互不重疊`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/skills");
    expect(await overlappingPeaks(page)).toEqual([]);
  });
}

test.describe("手機", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("點一座山，說明與程度會捲進畫面；標籤互不重疊", async ({ page }) => {
    await page.goto("/skills");
    await peak(page, "React").tap();
    await expect(levels(page, "React")).toBeInViewport({ ratio: 1 });
    expect(await overlappingPeaks(page)).toEqual([]);
  });
});

test.describe("減少動態", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("山直接到位，不播放長高的過程", async ({ page }) => {
    await page.goto("/skills");
    await peak(page, "Git").click();
    // 記下每次重畫時第一圈的形狀：直接到位只會變一次
    await page.evaluate(() => {
      const w = window as unknown as { draws: number };
      w.draws = 0;
      new MutationObserver((records) => (w.draws += records.length)).observe(document.querySelector(".skill-map path")!, { attributes: true, attributeFilter: ["d"] });
    });
    await levels(page, "Git").getByRole("button", { name: "4 能獨立應用" }).click();
    await expect.poll(async () => (await rings(page))[3]).toBe(1);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { draws: number }).draws)).toBeLessThanOrEqual(2);
  });
});
