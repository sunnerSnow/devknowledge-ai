import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createMockProvider } from "@/lib/ai/providers/mock";
import type { Db } from "@/lib/db/local";
import { knowledgeNodes, knowledgeRelations } from "@/lib/db/schema";
import { withService } from "@/lib/db/with-user";
import { createJob, updateJob } from "@/lib/services/jobs";
import { generateKnowledge } from "@/lib/services/knowledge";
import { getSkillMap, MAP_MAX_UNASSESSED } from "@/lib/services/skill-map";
import { SKILL_CATEGORIES, upsertUserSkill } from "@/lib/services/skills";
import { buildKernel, contourPaths, layoutPoints, layoutRegions, mobileMapHeight, PAD_X, PAD_Y, REGION_ANCHORS } from "@/lib/skills/terrain";
import { createTestDb, createUser } from "./helpers/db";

const loops = (path: string) => (path.match(/M/g) ?? []).length;
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ slug: `skill-${i}`, category: SKILL_CATEGORIES[i % SKILL_CATEGORIES.length] as string }));
const overlaps = (points: { x: number; y: number }[], count: number) =>
  points.flatMap((a, i) => points.slice(i + 1).filter((b) => Math.abs(a.x - b.x) < 0.265 && Math.abs(a.y - b.y) * mobileMapHeight(count) < 55)).length;

describe("地形", () => {
  it("程度幾級就有幾圈；未評估與 0 級沒有圈", () => {
    const kernel = buildKernel({ x: 0.5, y: 0.5 });
    for (const level of [0, 1, 2, 3, 4]) {
      expect(contourPaths([kernel], [level]).map(loops)).toEqual([1, 2, 3, 4].map((n) => (n <= level ? 1 : 0)));
    }
  });

  it("相鄰的山在低處連成一片，山頂仍然分開，圈數不會因為隔壁而變多", () => {
    const kernels = [buildKernel({ x: 0.36, y: 0.5 }), buildKernel({ x: 0.63, y: 0.5 })];
    const paths = contourPaths(kernels, [3, 3]);
    expect(loops(paths[0])).toBe(1);
    expect(loops(paths[2])).toBe(2);
    expect(paths[3]).toBe("");
  });

  it("技能很多、地圖變高時，山維持原本的大小", () => {
    const heightPx = (count: number) => {
      const ys = [...contourPaths([buildKernel({ x: 0.5, y: 0.5 }, count)], [4])[0].matchAll(/Q-?[\d.]+ (-?[\d.]+) /g)].map((m) => Number(m[1]) / 1000);
      return (Math.max(...ys) - Math.min(...ys)) * mobileMapHeight(count);
    };
    expect(mobileMapHeight(60)).toBeGreaterThan(mobileMapHeight(1) * 3);
    expect(Math.abs(heightPx(60) - heightPx(1))).toBeLessThan(6);
  });

  it("靠邊的四級山不會被切平：線到不了網格邊界", () => {
    // 網格邊界的高度固定是 0，線碰到最外面一格就代表山被切掉了
    const cellX = (1 + 2 * PAD_X) / 100;
    const cellY = (1 + 2 * PAD_Y) / 80;
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const corners = [{ x: 0.17, y: 0.09 + t * 0.79 }, { x: 0.83, y: 0.09 + t * 0.79 }, { x: 0.17 + t * 0.66, y: 0.09 }, { x: 0.17 + t * 0.66, y: 0.88 }];
      for (const point of corners) {
        const line = [...contourPaths([buildKernel(point)], [4])[0].matchAll(/Q(-?[\d.]+) (-?[\d.]+) /g)];
        const xs = line.map((m) => Number(m[1]) / 1000);
        const ys = line.map((m) => Number(m[2]) / 1000);
        expect(Math.min(...xs)).toBeGreaterThan(-PAD_X + cellX);
        expect(Math.max(...xs)).toBeLessThan(1 + PAD_X - cellX);
        expect(Math.min(...ys)).toBeGreaterThan(-PAD_Y + cellY);
        expect(Math.max(...ys)).toBeLessThan(1 + PAD_Y - cellY);
      }
    }
  });
});

describe("排版", () => {
  it.each([1, 9, 14, 18, 24, 60])("%i 個技能：標籤不重疊、都在地圖內、每次結果一樣", (n) => {
    const points = layoutPoints(items(n));
    expect(points).toHaveLength(n);
    expect(overlaps(points, n)).toBe(0);
    for (const p of points) {
      expect(p.x).toBeGreaterThan(0.1);
      expect(p.x).toBeLessThan(0.9);
      expect(p.y).toBeGreaterThan(0.05);
      expect(p.y).toBeLessThan(0.95);
    }
    expect(layoutPoints([...items(n)].reverse())).toEqual(points);
  });

  it("全部同一個分類也排得開；沒看過的分類歸在一般", () => {
    const same = Array.from({ length: 20 }, (_, i) => ({ slug: `s${i}`, category: i % 2 ? "AI" : "沒看過" }));
    expect(overlaps(layoutPoints(same), 20)).toBe(0);
  });

  it("分類是 constructor 之類的內建名稱時，座標仍然正常", () => {
    const odd = [{ slug: "a", category: "constructor" }, { slug: "b", category: "__proto__" }];
    const points = layoutPoints(odd);
    expect(points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    expect(layoutRegions(odd, points)).toEqual([]);
  });

  it("加入新的點時，原有的點留在原地", () => {
    const before = layoutPoints(items(8));
    const after = layoutPoints(items(12), before);
    expect(after.filter((p) => before.some((b) => b.slug === p.slug))).toEqual(before);
    expect(overlaps(after, 12)).toBe(0);
  });

  it("沒有空位時：相關技能先不放、舊點不動；自己的技能一定要放，才整張重排", () => {
    const before = layoutPoints(items(9));
    const extra = (source: "related" | "skill") => [...items(9), ...Array.from({ length: 30 }, (_, i) => ({ slug: `x${i}`, category: "DevOps", source }))];
    const related = layoutPoints(extra("related"), before);
    expect(related.length).toBeLessThan(39);
    expect(related.filter((p) => p.slug.startsWith("skill-"))).toEqual(before);
    expect(overlaps(related, 39)).toBe(0);
    const own = layoutPoints(extra("skill"), before);
    expect(own).toHaveLength(39);
    expect(overlaps(own, 39)).toBe(0);
  });

  it("刪掉很多技能、地圖變矮後，留下的點不會擠在一起", () => {
    for (let n = 29; n >= 1; n--) {
      const after = layoutPoints(items(30).slice(0, n), layoutPoints(items(30)));
      expect(after).toHaveLength(n);
      expect(overlaps(after, n)).toBe(0);
    }
  });

  it("地名只放有技能的分類，且不壓到任何標籤", () => {
    const list = items(18).filter((i) => i.category !== "Cloud");
    const points = layoutPoints(list);
    const regions = layoutRegions(list, points);
    expect(regions.length).toBeGreaterThan(0);
    expect(regions.map((r) => r.category)).not.toContain("Cloud");
    const gapY = (56 / mobileMapHeight(list.length)) * 0.75;
    for (const r of regions) expect(points.some((p) => Math.abs(p.x - r.x) < 0.24 && Math.abs(p.y - r.y) < gapY)).toBe(false);
  });

  it("每個技能分類都有方位", () => {
    expect(Object.keys(REGION_ANCHORS).sort()).toEqual([...SKILL_CATEGORIES].sort());
  });
});

describe("技能地圖資料", () => {
  const deps = { provider: createMockProvider({ delayMs: 0 }), hourlyLimit: 20 };
  let db: Db;
  let alice: string;
  let bob: string;
  beforeEach(async () => {
    db = await createTestDb();
    alice = await createUser(db);
    bob = await createUser(db);
  });

  it("沒有技能也沒有職缺時是空的", async () => {
    expect(await getSkillMap(db, alice)).toEqual({ nodes: [], links: [] });
  });

  it("自己的技能帶程度，相關知識是未評估的點，關聯兩端都在地圖上", async () => {
    const { node } = await generateKnowledge(db, alice, { topic: "Docker" }, deps);
    await upsertUserSkill(db, alice, { skillName: "Docker", level: 3 });
    const map = await getSkillMap(db, alice);
    expect(map.nodes.find((n) => n.slug === "docker")).toMatchObject({ level: 3, source: "skill", knowledgeSlug: "docker" });
    const related = map.nodes.filter((n) => n.source === "related");
    expect(related.length).toBeGreaterThan(0);
    expect(related.every((n) => n.level === null)).toBe(true);
    const slugs = map.nodes.map((n) => n.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(map.links.length).toBeGreaterThan(0);
    expect(map.links.every((l) => slugs.includes(l.from) && slugs.includes(l.to) && l.from !== l.to)).toBe(true);
    const stored = await withService(db, (tx) => tx.select().from(knowledgeRelations).where(eq(knowledgeRelations.fromNodeId, node.id)));
    expect(map.links.length).toBeLessThanOrEqual(stored.length);
  });

  it("節點名稱和 slug 不同時（k8s／Kubernetes），評估前後是同一個點", async () => {
    await generateKnowledge(db, alice, { topic: "Docker" }, deps);
    await upsertUserSkill(db, alice, { skillName: "Docker", level: 3 });
    const first = (await getSkillMap(db, alice)).nodes.find((n) => n.source === "related")!;
    await withService(db, (tx) => tx.update(knowledgeNodes).set({ name: "正式名稱 X" }).where(eq(knowledgeNodes.slug, first.knowledgeSlug!)));

    const before = await getSkillMap(db, alice);
    const node = before.nodes.find((n) => n.name === "正式名稱 X")!;
    expect(node).toMatchObject({ source: "related", knowledgeSlug: first.knowledgeSlug });
    await upsertUserSkill(db, alice, { skillName: node.name, level: 2 });
    const after = await getSkillMap(db, alice);
    expect(after.nodes.find((n) => n.slug === node.slug)).toMatchObject({ level: 2, source: "skill", knowledgeSlug: first.knowledgeSlug });
    expect(after.nodes.map((n) => n.slug).sort()).toEqual(before.nodes.map((n) => n.slug).sort());
  });

  it("進行中職缺要求的技能會出現，封存後消失；別人的資料不會混進來", async () => {
    const { job } = await createJob(db, alice, { title: "Full-Stack", rawDescription: "使用 React 開發前端，用 Node.js 建立 API，操作 PostgreSQL" }, deps);
    const map = await getSkillMap(db, alice);
    expect(map.nodes.length).toBeGreaterThan(0);
    expect(map.nodes.length).toBeLessThanOrEqual(MAP_MAX_UNASSESSED);
    expect(map.nodes.every((n) => n.source === "job" && n.level === null)).toBe(true);
    await upsertUserSkill(db, bob, { skillName: "Rust", level: 4 });
    expect((await getSkillMap(db, bob)).nodes.map((n) => n.slug)).toEqual(["rust"]);
    expect((await getSkillMap(db, alice)).nodes.map((n) => n.slug)).not.toContain("rust");
    await updateJob(db, alice, job.id, { status: "archived" });
    expect((await getSkillMap(db, alice)).nodes).toEqual([]);
  });
});
