import { and, desc, eq, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "@/lib/db/local";
import { jobPostings, jobSkills, knowledgeNodes, knowledgeRelations, userSkills } from "@/lib/db/schema";
import { withUser } from "@/lib/db/with-user";
import { cleanTopic, normalizeSlug } from "@/lib/knowledge/slug";

/** 還沒評估的點最多放幾個（使用者自己的技能一定全部顯示） */
export const MAP_MAX_UNASSESSED = 12;

export interface SkillMapNode {
  /** 存成使用者技能時的 slug（由名稱推得，見 upsertUserSkill）；評估前後相同，點才會留在原地 */
  slug: string;
  name: string;
  category: string | null;
  /** null＝未評估：地圖上是空心點，不是高度 0 */
  level: number | null;
  /** 為什麼出現在地圖上：自己的技能、進行中的職缺要求、和自己的技能相關 */
  source: "skill" | "job" | "related";
  /** 有對應的知識節點時可以點進去（stub 也可以，頁面上能建立內容） */
  knowledgeSlug: string | null;
}

export interface SkillMap {
  nodes: SkillMapNode[];
  /** 兩端都在地圖上的知識關聯，以節點 slug 表示；同一對只留一條 */
  links: { from: string; to: string }[];
}

/**
 * 技能地圖的資料：使用者的技能，加上進行中職缺要求但還沒評估的技能，
 * 以及和已有技能直接相關的知識節點（一步之內可以往哪裡走）。
 */
export async function getSkillMap(db: Db, userId: string): Promise<SkillMap> {
  return withUser(db, userId, async (tx) => {
    const own = await tx
      .select({ slug: userSkills.skillSlug, name: userSkills.skillName, category: userSkills.category, level: userSkills.level, nodeId: knowledgeNodes.id, nodeSlug: knowledgeNodes.slug, nodeCategory: knowledgeNodes.category })
      .from(userSkills)
      .leftJoin(knowledgeNodes, eq(knowledgeNodes.id, userSkills.knowledgeNodeId))
      .where(eq(userSkills.userId, userId))
      .orderBy(userSkills.skillSlug);

    const wanted = await tx
      .select({ slug: jobSkills.skillSlug, name: jobSkills.skillName, category: jobSkills.category, nodeId: knowledgeNodes.id, nodeSlug: knowledgeNodes.slug })
      .from(jobSkills)
      .innerJoin(jobPostings, and(eq(jobPostings.id, jobSkills.jobPostingId), eq(jobPostings.status, "active")))
      .leftJoin(knowledgeNodes, eq(knowledgeNodes.id, jobSkills.knowledgeNodeId))
      .where(and(eq(jobSkills.userId, userId), eq(jobPostings.userId, userId)))
      .orderBy(desc(jobSkills.importance), jobSkills.skillSlug);

    const nodes = new Map<string, SkillMapNode>();
    /** 知識節點 id → 地圖上的 slug；別名不同的技能可能指到同一個節點，先到先得 */
    const bySlugOfNode = new Map<string, string>();
    let unassessed = 0;
    const add = (node: SkillMapNode, nodeId: string | null) => {
      if (nodes.has(node.slug) || (nodeId && node.source !== "skill" && bySlugOfNode.has(nodeId))) return;
      if (node.source !== "skill") {
        if (unassessed >= MAP_MAX_UNASSESSED) return;
        unassessed++;
      }
      nodes.set(node.slug, node);
      if (nodeId && !bySlugOfNode.has(nodeId)) bySlugOfNode.set(nodeId, node.slug);
    };

    for (const s of own) add({ slug: s.slug, name: s.name, category: s.category ?? s.nodeCategory, level: s.level, source: "skill", knowledgeSlug: s.nodeSlug }, s.nodeId);
    for (const s of wanted) add({ slug: s.slug, name: s.name, category: s.category, level: null, source: "job", knowledgeSlug: s.nodeSlug }, s.nodeId);

    const ownNodeIds = own.flatMap((s) => (s.nodeId ? [s.nodeId] : []));
    if (ownNodeIds.length && unassessed < MAP_MAX_UNASSESSED) {
      const from = alias(knowledgeNodes, "from_node");
      const to = alias(knowledgeNodes, "to_node");
      const around = await tx
        .select({ from: { id: from.id, slug: from.slug, name: from.name, category: from.category }, to: { id: to.id, slug: to.slug, name: to.name, category: to.category } })
        .from(knowledgeRelations)
        .innerJoin(from, eq(from.id, knowledgeRelations.fromNodeId))
        .innerJoin(to, eq(to.id, knowledgeRelations.toNodeId))
        .where(or(inArray(knowledgeRelations.fromNodeId, ownNodeIds), inArray(knowledgeRelations.toNodeId, ownNodeIds)))
        .orderBy(desc(knowledgeRelations.strength), from.slug, to.slug)
        .limit(100);
      for (const n of around.flatMap((r) => [r.from, r.to])) {
        // 節點的 slug 是最初輸入的字（k8s），名稱是 AI 給的正式名稱（Kubernetes），兩者可能不同
        const slug = normalizeSlug(cleanTopic(n.name)) || n.slug;
        add({ slug, name: n.name, category: n.category, level: null, source: "related", knowledgeSlug: n.slug }, n.id);
      }
    }

    const ids = [...bySlugOfNode.keys()];
    const relations = ids.length
      ? await tx
          .select({ from: knowledgeRelations.fromNodeId, to: knowledgeRelations.toNodeId })
          .from(knowledgeRelations)
          .where(and(inArray(knowledgeRelations.fromNodeId, ids), inArray(knowledgeRelations.toNodeId, ids)))
      : [];
    const links = new Map<string, { from: string; to: string }>();
    for (const r of relations) {
      const [a, b] = [bySlugOfNode.get(r.from)!, bySlugOfNode.get(r.to)!].sort();
      if (a !== b) links.set(`${a} ${b}`, { from: a, to: b });
    }
    return { nodes: [...nodes.values()], links: [...links.values()] };
  });
}
