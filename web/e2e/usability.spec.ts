import { expect, test, type Page } from "@playwright/test";
import { createAnalyzedJob, ensureKnowledgePage, registerUser } from "./helpers";

/**
 * 整份測試只註冊一個帳號、共用登入狀態：同一個帳號 15 分鐘內最多登入 10 次，
 * 每個測試都用示範使用者登入的話，整套 e2e 會碰到這個上限。
 */
const STATE = "test-results/usability-state.json";
test.use({ storageState: STATE });
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await registerUser(await context.newPage(), "usability");
  await context.storageState({ path: STATE });
  await context.close();
});

/** 頁面寬度沒有超出視窗（手機上不會左右滑動） */
async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

/** 高度不到 44px 的可點目標；包在 label 裡的勾選框以整個 label 計算 */
function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("a, button, input, select, textarea, summary")]
      .map((el) => (el.matches("input[type=checkbox], input[type=radio]") ? (el.closest("label") ?? el) : el))
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      // 1px 的是只給螢幕閱讀器的元素；nextjs-portal 是開發工具，不在 document 的查詢範圍內
      .filter(({ box }) => box.width > 1 && box.height > 1 && box.height < 43.5)
      .map(({ el, box }) => `${Math.round(box.height)}px ${el.tagName} ${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 20)}`),
  );
}

test("對不到路由的網址顯示有品牌樣式的 404，可以回到總覽", async ({ page }) => {
  const res = await page.goto("/no-such-page");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "這個位置不在地圖上。" })).toBeVisible();
  await expect(page).toHaveTitle(/找不到這個頁面/);
  await page.getByRole("main").getByRole("link", { name: "回到總覽" }).click();
  await page.waitForURL("/");
});

test("第一個 Tab 是「跳到主要內容」，按下後焦點移到內容區", async ({ page }) => {
  await page.goto("/skills");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "跳到主要內容" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
});

test("架構圖捲到附近才載入", async ({ page }) => {
  await ensureKnowledgePage(page, "RAG", "rag");
  await page.goto("/knowledge/rag");
  const loading = page.getByText("載入架構圖…");
  await expect(loading).toBeAttached();
  // 停在頁首一段時間也不會載入
  await page.waitForTimeout(1500);
  await expect(loading).toBeAttached();
  await loading.scrollIntoViewIfNeeded();
  await expect(page.locator("figure svg[id^=dk-mermaid]")).toBeVisible();
  await expect(loading).toHaveCount(0);
});

test.describe("手機", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test.describe("未登入", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("登入頁不會水平溢出，可點目標至少 44px 高", async ({ page }) => {
      await page.goto("/login");
      await expect(page.getByRole("tab", { name: "註冊" })).toBeVisible();
      expect(await smallTargets(page)).toEqual([]);
      await expectNoOverflow(page);
    });
  });

  test("主要頁面不會水平溢出，可點目標至少 44px 高", async ({ page }) => {
      await ensureKnowledgePage(page, "RAG", "rag");
    const jobUrl = await createAnalyzedJob(page);
    // 自評過的技能才會出現在 /skills；選項文字最長的程度最容易把版面撐開
    const level = page.getByLabel("React 的程度");
    await level.selectOption("1");
    await expect(level).toBeEnabled();
    await page.reload();
    await page.getByRole("button", { name: /產生(學習計畫|一份計畫)/ }).click();
    await page.waitForURL(/\/plans\/[0-9a-f-]{36}$/);
    const planUrl = page.url();

    for (const url of ["/", "/knowledge/rag", jobUrl, planUrl, "/skills", "/practice", "/settings"]) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect.soft(await smallTargets(page), url).toEqual([]);
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await expectNoOverflow(page);
      }
      await page.setViewportSize({ width: 390, height: 844 });
    }
  });

  test("系統設定減少動態時，選單直接出現", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
      await page.getByRole("button", { name: "開啟選單" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    expect(await drawer.evaluate((el) => parseFloat(getComputedStyle(el).animationDuration))).toBeLessThan(0.001);
    // 動畫縮短後仍要能正常關閉（Radix 等 animationend 才移除元件）
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });
});

test("手機上跳到主要內容後，第一段內容沒有被頂欄蓋住", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/settings");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  const header = await page.locator("header").first().boundingBox();
  const heading = await page.getByRole("heading", { level: 1 }).boundingBox();
  expect(heading!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
});
