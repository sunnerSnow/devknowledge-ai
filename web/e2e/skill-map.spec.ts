import { expect, test, type Locator, type Page } from "@playwright/test";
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

const peak = (page: Page, name: string) => page.getByRole("radiogroup", { name: "地圖上的技能" }).getByRole("radio", { name: new RegExp(`^${name}，`) });
/** 打開技能頁，等 React 接手後才開始操作：在那之前的點擊會落空（WebKit 較慢，常遇到） */
async function openMap(page: Page) {
  await page.goto("/skills");
  await expect.poll(() => page.locator(".skill-map [role=radio]").first().evaluate((el) => Object.keys(el).some((key) => key.startsWith("__reactProps")))).toBe(true);
}
const levels = (page: Page, name: string) => page.getByRole("group", { name: `${name} 在地圖上的程度` });
/** 每一級等高線的圈數 */
const rings = (page: Page) => page.locator(".skill-map [data-contour]").evaluateAll((paths) => paths.map((p) => (p.getAttribute("d")?.match(/M/g) ?? []).length));

/** 可點範圍互相重疊的技能 */
const overlappingPeaks = (page: Page) =>
  page.locator(".skill-map [role=radio]").evaluateAll((els) => {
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

test("職缺要求的技能還沒評估時也看得到世界地圖與地名；選了程度山就長高，重新整理後還在", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  await createAnalyzedJob(page);
  await openMap(page);
  await expect(peak(page, "React")).toHaveAccessibleName("React，未評估");
  expect(await rings(page)).toEqual([0, 0, 0, 0]);
  const land = await page.locator(".skill-map [data-land]").evaluate((el) => (el as SVGGraphicsElement).getBBox().width);
  expect(land).toBeGreaterThan(800);
  await expect(page.locator(".skill-map").getByText("前端", { exact: true })).toBeVisible();

  // 全程只用鍵盤：整張地圖只佔一個 Tab，方向鍵換技能
  await page.getByRole("radio", { checked: true }).focus();
  for (let i = 0; i < 20 && (await levels(page, "React").count()) === 0; i++) await page.keyboard.press("ArrowDown");
  await expect(peak(page, "React")).toBeFocused();
  await expect(peak(page, "React")).toBeChecked();
  const third = levels(page, "React").getByRole("button", { name: "3 能實作" });
  for (let i = 0; i < 6 && !(await third.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(third).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(peak(page, "React")).toHaveAccessibleName("React，能實作");
  await expect.poll(() => rings(page)).toEqual([1, 1, 1, 0]);
  // 圈不能被海岸線裁掉，靠海的山也要數得出程度
  expect(await page.locator(".skill-map [data-contour]").evaluateAll((els) => els.filter((el) => el.closest("[clip-path]")).length)).toBe(0);

  await page.reload();
  await expect(peak(page, "React")).toHaveAccessibleName("React，能實作");
  expect(await rings(page)).toEqual([1, 1, 1, 0]);
  // 伺服器與瀏覽器畫的是同一張圖（沒有 hydration 不一致）
  expect(problems).toEqual([]);
});

test("評估後多出相關技能時，原有的技能留在原地", async ({ page }) => {
  // Docker 有知識頁，評估後才會帶出和它相關的知識
  await ensureKnowledgePage(page, "Docker", "docker");
  await openMap(page);
  const spots = () => page.locator(".skill-map [role=radio]").evaluateAll((els) => Object.fromEntries(els.map((el) => [el.textContent, (el as HTMLElement).style.cssText])));
  const before = await spots();
  await peak(page, "Docker").click();
  await levels(page, "Docker").getByRole("button", { name: "2 能解釋" }).click();
  await expect.poll(async () => Object.keys(await spots()).length).toBeGreaterThan(Object.keys(before).length);
  expect(await spots()).toMatchObject(before);
});

test("沒點過任何山就改程度：說明留在同一項；連續點選以最後一次為準", async ({ page }) => {
  await openMap(page);
  let saved = 0;
  page.on("requestfinished", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/skills")) saved++;
  });
  // 預設顯示最高的 React（3 級）；降到 1 級後最高的是 Docker
  await levels(page, "React").getByRole("button", { name: "1 知道概念" }).click();
  await expect(levels(page, "React")).toBeVisible();
  await levels(page, "React").getByRole("button", { name: "4 能獨立應用" }).click();
  await levels(page, "React").getByRole("button", { name: "2 能解釋" }).click();
  await expect(peak(page, "React")).toHaveAccessibleName("React，能解釋");
  // 三次都存完才重新整理，不然最後一次可能被中斷
  await expect.poll(() => saved).toBe(3);
  await page.reload();
  await expect(peak(page, "React")).toHaveAccessibleName("React，能解釋");
});

test("存檔時斷線：程度退回原本的，並在同一項顯示原因", async ({ page, context }) => {
  await openMap(page);
  await peak(page, "React").click();
  await context.setOffline(true);
  await levels(page, "React").getByRole("button", { name: "4 能獨立應用" }).click();
  await expect(page.getByText("連線失敗，請檢查網路後再試。")).toBeVisible();
  await expect(peak(page, "React")).toHaveAccessibleName("React，能解釋");
  await context.setOffline(false);
});

test("連點兩次，第一次失敗、第二次成功：不留下失敗的訊息", async ({ page }) => {
  await openMap(page);
  await peak(page, "React").click();
  // 扣住兩次存檔，自己決定什麼時候失敗、什麼時候放行
  const held: { fail: () => Promise<void>; pass: () => Promise<void> }[] = [];
  await page.route("**/skills", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    held.push({ fail: () => route.abort(), pass: () => route.continue() });
  });
  await levels(page, "React").getByRole("button", { name: "4 能獨立應用" }).click();
  await levels(page, "React").getByRole("button", { name: "3 能實作" }).click();
  const message = page.getByText("連線失敗，請檢查網路後再試。");
  await expect.poll(() => held.length).toBe(1);
  await held[0].fail();
  await expect.poll(() => held.length).toBe(2);
  await expect(levels(page, "React")).toHaveAttribute("data-saving", "true");
  await held[1].pass();
  // 兩次的結果和「存檔中」的標記會一起更新；標記消失後，訊息不能留下來
  await expect(levels(page, "React")).not.toHaveAttribute("data-saving");
  await expect(message).toHaveCount(0);
  await expect(peak(page, "React")).toHaveAccessibleName("React，能實作");
});

test("方向鍵依序換技能、頭尾相接；Tab 一次就離開地圖；不攔 Alt 組合鍵", async ({ page }) => {
  await openMap(page);
  const all = page.locator(".skill-map [role=radio]");
  const last = (await all.count()) - 1;
  await page.getByRole("radio", { checked: true }).focus();
  for (const [key, index] of [["Home", 0], ["ArrowUp", last], ["ArrowRight", 0], ["ArrowDown", 1], ["ArrowLeft", 0], ["End", last]] as const) {
    await page.keyboard.press(key);
    await expect(all.nth(index)).toBeFocused();
    await expect(all.nth(index)).toBeChecked();
  }
  const prevented = await all.nth(last).evaluate((el) => !el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true })));
  expect(prevented).toBe(false);
  await expect(all.nth(last)).toBeChecked();

  await page.keyboard.press("Home");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.closest("[role=radiogroup]") ?? null)).toBeNull();
});

/** 元素上下緣都露在最上層，沒有被頂欄或固定的說明蓋住 */
const uncovered = (target: Locator) =>
  target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [box.top + 2, box.bottom - 2].every((y) => el.contains(document.elementFromPoint(box.left + box.width / 2, y)));
  });

test("1100px 寬用 Tab 進地圖，焦點不會被底部的說明蓋住", async ({ page }) => {
  await openMap(page);
  const current = page.getByRole("radio", { checked: true });
  // 調整視窗高度，讓選取的山剛好落在固定的說明底下
  const middle = await current.evaluate((el) => el.getBoundingClientRect().top + window.scrollY + 22);
  await page.setViewportSize({ width: 1100, height: Math.round(middle + 60) });
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await uncovered(current)).toBe(false);
  for (let i = 0; i < 20 && !(await current.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(current).toBeFocused();
  await expect.poll(() => uncovered(current)).toBe(true);
});

for (const [name, width, height] of [["桌機矮視窗", 1366, 540], ["手機橫向", 844, 390]] as const) {
  test(`${name}：點任何一座山，山和程度按鈕都在畫面裡`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openMap(page);
    const all = page.locator(".skill-map [role=radio]");
    for (const index of [0, (await all.count()) - 1]) {
      await all.nth(index).dispatchEvent("click");
      await expect.poll(() => uncovered(all.nth(index))).toBe(true);
      await expect(page.getByRole("group", { name: /在地圖上的程度/ })).toBeInViewport({ ratio: 1 });
    }
  });
}

test("視窗矮到說明不固定時，點了山會把程度按鈕捲進畫面", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 340 });
  await openMap(page);
  await page.locator(".skill-map [role=radio]").first().dispatchEvent("click");
  await expect(page.getByRole("group", { name: /在地圖上的程度/ })).toBeInViewport({ ratio: 1 });
});

for (const [name, width, height] of [["桌機矮視窗", 1366, 540], ["說明不固定的矮視窗", 700, 340]] as const) {
  test(`${name}：用方向鍵換技能，取得焦點的山一直在畫面裡`, async ({ page }) => {
    // 關掉捲動動畫，山只是短暫經過畫面時才不會被當成通過
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height });
    await openMap(page);
    const all = page.locator(".skill-map [role=radio]");
    const last = (await all.count()) - 1;
    await page.getByRole("radio", { checked: true }).focus();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    for (const [key, index] of [["End", last], ["Home", 0], ["ArrowDown", 1], ["ArrowUp", 0], ["ArrowUp", last]] as const) {
      await page.keyboard.press(key);
      await expect(all.nth(index)).toBeFocused();
      await expect.poll(() => uncovered(all.nth(index))).toBe(true);
    }
    // 焦點還在山上時按 Enter 或空白鍵，畫面不能跳去說明而看不到焦點
    for (const key of ["Enter", "Space"]) {
      await page.keyboard.press("Home");
      await page.keyboard.press(key);
      await page.waitForTimeout(200);
      await expect(all.first()).toBeFocused();
      expect(await uncovered(all.first())).toBe(true);
    }
  });
}

test.describe("筆電高度", () => {
  test.use({ viewport: { width: 1366, height: 700 } });

  test("點最上面的山，說明看得到，山也還在畫面裡", async ({ page }) => {
    await openMap(page);
    const names = await page.locator(".skill-map [role=radio]").evaluateAll((els) => els.sort((a, b) => parseFloat((a as HTMLElement).style.top) - parseFloat((b as HTMLElement).style.top)).map((el) => el.textContent!));
    await peak(page, names[0]).click();
    await page.waitForTimeout(600);
    await expect(levels(page, names[0])).toBeInViewport({ ratio: 1 });
    await expect(peak(page, names[0])).toBeInViewport({ ratio: 1 });
  });
});

for (const width of [320, 768, 1024, 1280]) {
  test(`${width}px 寬：標籤互不重疊`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openMap(page);
    expect(await overlappingPeaks(page)).toEqual([]);
  });
}

test("1024px 寬：捲軸被說明蓋住時，用說明列的按鈕也能看完整張地圖；放得下時沒有按鈕", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1024, height: 700 });
  await openMap(page);
  const frame = page.locator("[data-map-frame]");
  const [left, right] = [page.getByRole("button", { name: "往左移動地圖" }), page.getByRole("button", { name: "往右移動地圖" })];
  const rest = () => frame.evaluate((el) => ({ left: Math.round(el.scrollLeft), right: Math.round(el.scrollWidth - el.clientWidth - el.scrollLeft) }));
  // 頁面在最上方、還沒往下捲，就看得到按鈕
  await expect(right).toBeInViewport({ ratio: 1 });
  const panToEnd = async (button: Locator) => {
    for (let i = 0; i < 6 && (await button.getAttribute("aria-disabled")) === "false"; i++) {
      await button.click();
      await page.waitForTimeout(100);
    }
  };
  await panToEnd(right);
  expect((await rest()).right).toBeLessThanOrEqual(1);
  await expect(right).toHaveAttribute("aria-disabled", "true");
  await expect(left).toHaveAttribute("aria-disabled", "false");
  await panToEnd(left);
  expect((await rest()).left).toBe(0);
  await expect(left).toHaveAttribute("aria-disabled", "true");

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(right).toHaveCount(0);
});

test.describe("手機", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("地圖比畫面寬：只有地圖左右滑動、整頁不會，一開始就看得到選取的山", async ({ page }) => {
    await openMap(page);
    const widths = await page.locator(".skill-map").evaluate((el) => ({ map: el.clientWidth, frame: el.parentElement!.clientWidth, page: document.documentElement.scrollWidth }));
    expect(widths.map).toBeGreaterThan(widths.frame);
    expect(widths.page).toBe(390);
    // 觸控直接滑動，不放按鈕
    await expect(page.getByRole("button", { name: "往右移動地圖" })).toBeHidden();
    const box = (await page.getByRole("radio", { checked: true }).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  });

  for (const width of [320, 390]) {
    test(`${width}px：點任何一座山，山和程度按鈕都在畫面裡，而且沒被頂欄或說明蓋住`, async ({ page }) => {
      // 關掉捲動動畫：上一次還沒捲完就跳到頁面另一頭，Firefox 會略過這一次
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 844 });
      await openMap(page);
      expect(await overlappingPeaks(page)).toEqual([]);
      const all = page.locator(".skill-map [role=radio]");
      const last = (await all.count()) - 1;
      for (const index of [last, 0, Math.floor(last / 2)]) {
        // 從頁面另一頭觸發。tap() 會自己捲動，驗不到程式有沒有捲，所以直接送 click
        await page.evaluate((top) => window.scrollTo({ top: top ? 0 : document.body.scrollHeight, behavior: "instant" }), index === last);
        await all.nth(index).dispatchEvent("click");
        await expect.poll(() => uncovered(all.nth(index))).toBe(true);
        await expect(page.getByRole("group", { name: /在地圖上的程度/ })).toBeInViewport({ ratio: 1 });
      }
    });
  }
});

test.describe("減少動態", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("山直接到位，不播放長高的過程", async ({ page }) => {
    await openMap(page);
    await peak(page, "Git").click();
    // 記下每次重畫時第一圈的形狀：直接到位只會變一次
    await page.evaluate(() => {
      const w = window as unknown as { draws: number };
      w.draws = 0;
      new MutationObserver((records) => (w.draws += records.length)).observe(document.querySelector(".skill-map [data-contour]")!, { attributes: true, attributeFilter: ["d"] });
    });
    await levels(page, "Git").getByRole("button", { name: "4 能獨立應用" }).click();
    await expect.poll(async () => (await rings(page))[3]).toBe(1);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { draws: number }).draws)).toBeLessThanOrEqual(2);
  });
});
