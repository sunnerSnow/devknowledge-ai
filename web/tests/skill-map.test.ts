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
import { buildKernel, contourPaths, isletPath, layoutPoints, layoutRegions, mapWidth, REGIONS, regionAt, surveyPath } from "@/lib/skills/terrain";
import { GLOBE, LAND, WORLD_HEIGHT } from "@/lib/skills/world";
import { createTestDb, createUser } from "./helpers/db";

const loops = (path: string) => (path.match(/M/g) ?? []).length;
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ slug: `skill-${i}`, category: SKILL_CATEGORIES[i % SKILL_CATEGORIES.length] as string }));
/** 標籤寬 116px、高 47px；地圖以最小寬度計算 */
const overlaps = (points: { x: number; y: number }[], count: number) => {
  const px = mapWidth(count) / 1000;
  return points.flatMap((a, i) => points.slice(i + 1).filter((b) => Math.abs(a.x - b.x) * px < 115.9 && Math.abs(a.y - b.y) * px < 46.9)).length;
};
/** 點在不在多邊形內 */
const contains = (ring: number[][], x: number, y: number) =>
  ring.reduce((inside, [x1, y1], i) => {
    const [x2, y2] = ring[(i + 1) % ring.length];
    return y1 > y !== y2 > y && x < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1) ? !inside : inside;
  }, false);
const kinds = (list: Record<string, string[]>) => Object.entries(list).flatMap(([category, slugs]) => slugs.map((slug) => ({ slug, category })));

describe("地形", () => {
  it("程度幾級就有幾圈；未評估與 0 級沒有圈", () => {
    const kernel = buildKernel({ x: 500, y: 235 });
    for (const level of [0, 1, 2, 3, 4]) {
      expect(contourPaths([kernel], [level]).map(loops)).toEqual([1, 2, 3, 4].map((n) => (n <= level ? 1 : 0)));
    }
  });

  it("相鄰的山在低處連成一片，山頂仍然分開，圈數不會因為隔壁而變多", () => {
    const paths = contourPaths([buildKernel({ x: 470, y: 235 }), buildKernel({ x: 530, y: 235 })], [3, 3]);
    expect(loops(paths[0])).toBe(1);
    expect(loops(paths[2])).toBe(2);
    expect(paths[3]).toBe("");
  });

  it("技能很多、地圖放大時，山在畫面上維持原本的大小", () => {
    const heightPx = (count: number) => {
      const ys = [...contourPaths([buildKernel({ x: 500, y: 235 }, count)], [4])[0].matchAll(/Q-?[\d.]+ (-?[\d.]+) /g)].map((m) => Number(m[1]));
      return ((Math.max(...ys) - Math.min(...ys)) * mapWidth(count)) / 1000;
    };
    expect(mapWidth(80)).toBe(mapWidth(1) * 2);
    expect(Math.abs(heightPx(80) - heightPx(1))).toBeLessThan(4);
  });

  it("只有還沒評估的技能有虛線圈", () => {
    const kernels = [buildKernel({ x: 230, y: 130 }), buildKernel({ x: 750, y: 150 })];
    expect(loops(surveyPath(kernels, [true, false]))).toBe(1);
    expect(surveyPath(kernels, [false, false])).toBe("");
  });
});

describe("排版", () => {
  it.each([1, 9, 14, 18, 24, 40, 60])("%i 個技能：標籤不重疊、都在地圖內、每次結果一樣", (n) => {
    const points = layoutPoints(items(n));
    expect(points).toHaveLength(n);
    expect(overlaps(points, n)).toBe(0);
    for (const p of points) {
      expect(p.x).toBeGreaterThan(20);
      expect(p.x).toBeLessThan(980);
      expect(p.y).toBeGreaterThan(15);
      expect(p.y).toBeLessThan(WORLD_HEIGHT - 15);
    }
    expect(layoutPoints([...items(n)].reverse())).toEqual(points);
  });

  it("一般的技能數，每個技能都在自己分類的大陸上，地名也是", () => {
    const list = kinds({
      AI: ["ai-assisted-coding", "rag", "vllm", "llm"], Database: ["vector-database"], DevOps: ["mlops-llmops", "ci-cd"], Backend: ["python"],
      Testing: ["unit-testing", "test-driven-development"], General: ["full-stack-development"], Cloud: ["gpu-architecture"],
    });
    const points = layoutPoints(list);
    for (const p of points) expect([p.slug, regionAt(p.x, p.y)]).toEqual([p.slug, list.find((i) => i.slug === p.slug)!.category]);
    const regions = layoutRegions(list, points);
    expect(regions.map((r) => r.category).sort()).toEqual(Object.keys(REGIONS).sort());
    expect(regions.filter((r) => r.empty).map((r) => r.category).sort()).toEqual(["Frontend", "Security"]);
  });

  it("全部同一個分類也排得開，大陸放不下的在海上有小島；沒看過的分類歸在一般", () => {
    const same = Array.from({ length: 20 }, (_, i) => ({ slug: `s${i}`, category: "Security" }));
    const points = layoutPoints(same);
    expect(overlaps(points, 20)).toBe(0);
    expect(points.some((p) => regionAt(p.x, p.y) === null)).toBe(true);
    const [odd] = layoutPoints([{ slug: "x", category: "沒看過" }]);
    expect(regionAt(odd.x, odd.y)).toBe("General");
  });

  it("每座山腳下都是陸地：在海上或碎島上的有自己的小島", () => {
    const land = LAND.map((ring) => ring.split(" ").map((p) => p.split(",").map(Number)));
    const sets = [...SKILL_CATEGORIES.map((category) => Array.from({ length: 6 }, (_, i) => ({ slug: `${category}-skill-${i}`, category: category as string }))), items(12), items(24), items(60)];
    for (const list of sets) {
      const points = layoutPoints(list);
      // 小島的輪廓以控制點間的中點為端點，用端點連成的多邊形檢查（比實際的曲線小一點）
      const islets = isletPath(points, list.length).split("Z").filter(Boolean).map((d) => [...d.matchAll(/(?:M|Q-?[\d.]+ -?[\d.]+ )(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]));
      const u = 1000 / mapWidth(list.length);
      for (const p of points) {
        // 程度 1 那一圈的半徑約 21px
        const dry = (radius: number) => Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12).filter((a) => [...land, ...islets].some((ring) => contains(ring, p.x + Math.cos(a) * radius * u, p.y + Math.sin(a) * radius * u))).length / 24;
        expect([p.slug, dry(21) >= 0.15]).toEqual([p.slug, true]);
      }
    }
  });

  it("四級的山整座都在地球外框內，最外圈不會畫到外面", () => {
    const globe = GLOBE.split(" ").map((p) => p.split(",").map(Number));
    for (const n of [6, 12, 20, 40, 60]) {
      for (const set of ["a", "b", "c"]) {
        const points = layoutPoints(items(n).map((i) => ({ ...i, slug: `${set}-${i.slug}` })));
        for (const p of points) {
          const ends = [...contourPaths([buildKernel(p, n)], [4])[0].matchAll(/Q-?[\d.]+ -?[\d.]+ (-?[\d.]+) (-?[\d.]+)/g)];
          expect([p.slug, ends.filter((m) => !contains(globe, Number(m[1]), Number(m[2]))).length]).toEqual([p.slug, 0]);
        }
      }
    }
  });

  it("分類是 constructor 之類的內建名稱時，座標仍然正常", () => {
    const points = layoutPoints([{ slug: "a", category: "constructor" }, { slug: "b", category: "__proto__" }]);
    expect(points.every((p) => regionAt(p.x, p.y) === "General")).toBe(true);
  });

  it("加入新的點時，原有的點留在原地", () => {
    const before = layoutPoints(items(8));
    const after = layoutPoints(items(12), before);
    expect(after.filter((p) => before.some((b) => b.slug === p.slug))).toEqual(before);
    expect(overlaps(after, 12)).toBe(0);
  });

  it("刪掉很多技能、地圖變小後，留下的點不會擠在一起", () => {
    for (const n of [59, 45, 30, 21, 20, 10, 1]) {
      const after = layoutPoints(items(60).slice(0, n), layoutPoints(items(60)));
      expect(after).toHaveLength(n);
      expect(overlaps(after, n)).toBe(0);
    }
  });

  it("地名不壓到任何技能標籤", () => {
    for (const n of [9, 18, 40]) {
      const points = layoutPoints(items(n));
      const px = mapWidth(n) / 1000;
      // 標籤在圓點下方：地名在點的上方要離 20px、下方要離 43px，或左右錯開
      for (const r of layoutRegions(items(n), points)) expect(points.filter((p) => Math.abs(p.x - r.x) * px < 72 && (r.y - p.y) * px < 43 && (p.y - r.y) * px < 19)).toEqual([]);
    }
  });

  it("每個技能分類都有自己的大陸", () => {
    expect(Object.keys(REGIONS).sort()).toEqual([...SKILL_CATEGORIES].sort());
    for (const [category, { anchor }] of Object.entries(REGIONS)) expect(regionAt(...anchor)).toBe(category);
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
