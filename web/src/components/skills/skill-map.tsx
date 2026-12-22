"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import { setSkillLevelAction } from "@/app/actions";
import { CATEGORY_LABELS } from "@/components/knowledge/progress-badge";
import type { SkillMap as SkillMapData, SkillMapNode } from "@/lib/services/skill-map";
import { levelLabel, SKILL_LEVEL_HINTS, SKILL_LEVEL_LABELS, SKILL_LEVELS } from "@/lib/skills/levels";
import { buildKernel, contourPaths, layoutPoints, layoutRegions, type MapPoint, mobileMapHeight } from "@/lib/skills/terrain";
import { cn } from "@/lib/utils";

const position = (p: { x: number; y: number }) => ({ left: `${(p.x * 100).toFixed(2)}%`, top: `${(p.y * 100).toFixed(2)}%` });
const GROW_MS = 900;
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 技能地圖：每個技能是一座山，程度幾級就有幾圈等高線（和品牌圖示同一種線）。
 * 點一個技能、選程度，山會在眼前長高；還沒評估的是空心點。
 * 下方的技能清單有同樣的資料與操作，看不到圖的人不會少東西。
 */
export function SkillMap({ map }: { map: SkillMapData }) {
  // 資料更新時沿用畫面上的位置，只替新的點找空位（render 時調整 state，不需要 effect）
  const [placed, setPlaced] = useState(() => ({ nodes: map.nodes, points: layoutPoints(map.nodes) }));
  let points = placed.points;
  if (placed.nodes !== map.nodes) {
    points = layoutPoints(map.nodes, placed.points);
    setPlaced({ nodes: map.nodes, points });
  }
  const regions = useMemo(() => layoutRegions(map.nodes, points), [map.nodes, points]);
  const pointOf = useMemo(() => new Map(points.map((p) => [p.slug, p])), [points]);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [error, setError] = useState<{ slug: string; message: string } | null>(null);
  /** 送出中的程度（slug → 最後一次選的）：先畫出來，伺服器回來後清掉，改看 props */
  const [drafts, setDrafts] = useState<ReadonlyMap<string, { level: number }>>(() => new Map());
  const panelRef = useRef<HTMLDivElement>(null);

  // 沒有空位的相關技能這次先不畫，下次開啟頁面重新排版時會出現
  const nodes = map.nodes.filter((n) => pointOf.has(n.slug)).map((n) => ({ ...n, level: drafts.get(n.slug)?.level ?? n.level }));
  const summit = nodes.reduce<SkillMapNode | null>((best, n) => ((n.level ?? -1) > (best?.level ?? -1) ? n : best), null) ?? nodes[0];
  // 選取的技能可能已經從清單刪掉，那就回到最高的那座山
  const selected = nodes.find((n) => n.slug === selectedSlug) ?? summit;
  const [origin] = useState(() => pointOf.get(summit.slug));

  function select(slug: string) {
    setSelectedSlug(slug);
    setError(null);
    // 手機上說明在地圖下面，點了之後要看得到；桌機的說明固定在畫面裡，不會動
    panelRef.current?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  function setLevel(node: SkillMapNode, level: number) {
    if (node.level === level) return;
    // 預設選的是最高的山，改了程度後最高的可能換人；說明要留在使用者正在改的這一項
    setSelectedSlug(node.slug);
    setError(null);
    const draft = { level };
    setDrafts((all) => new Map(all).set(node.slug, draft));
    startTransition(async () => {
      let message: string | undefined;
      try {
        // action 會 revalidate /skills，新的 props 跟著這次回應一起到；連續點選時 Next 會依序送出
        message = (await setSkillLevelAction(node.name, level, { category: node.category })).error;
      } catch (e) {
        unstable_rethrow(e); // 登入過期時的轉址要交還給 Next
        message = "連線失敗，請檢查網路後再試。";
      }
      startTransition(() => {
        // 送出期間又選了別的程度時，留著比較新的那個
        setDrafts((all) => (all.get(node.slug) === draft ? new Map([...all].filter(([slug]) => slug !== node.slug)) : all));
        if (message) setError({ slug: node.slug, message });
      });
    });
  }

  const assessed = nodes.filter((n) => n.level !== null).length;

  return (
    <section aria-labelledby="skill-map-title" className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_15rem] xl:gap-10">
      <h2 id="skill-map-title" className="sr-only">
        地圖：{assessed} 項已評估，{nodes.length - assessed} 項未評估
      </h2>
      <div
        className="skill-map relative mt-6 mb-10 h-(--map-height) xl:mb-16 xl:h-[max(38rem,var(--map-height))]"
        style={{ "--map-height": `${mobileMapHeight(map.nodes.length)}px`, "--map-x": `${(origin?.x ?? 0.5) * 100}%`, "--map-y": `${(origin?.y ?? 0.5) * 100}%` } as React.CSSProperties}
      >
        <Terrain count={map.nodes.length} nodes={nodes} points={points} links={map.links} selected={selected.slug} />
        {/* 分類的地名只是方位；同樣的資訊在右側說明裡 */}
        {regions.map((r) => (
          <span
            key={r.category}
            aria-hidden="true"
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 font-display text-sm tracking-[0.16em] whitespace-nowrap text-muted-foreground xl:text-lg"
            style={position(r)}
          >
            {r.category}
          </span>
        ))}
        <ul aria-label="地圖上的技能">
          {nodes.map((n) => {
            const p = pointOf.get(n.slug);
            if (!p) return null;
            const active = n.slug === selected.slug;
            return (
              <li key={n.slug} className="absolute -translate-x-1/2 -translate-y-1/2" style={position(p)}>
                <button
                  type="button"
                  aria-pressed={active}
                  aria-label={`${n.name}，${levelLabel(n.level)}`}
                  onClick={() => select(n.slug)}
                  className="group/peak flex min-h-11 min-w-11 flex-col items-center justify-center gap-1 px-1 outline-none focus-visible:focus-ring"
                >
                  <span
                    aria-hidden="true"
                    className={cn("size-2 rounded-full border border-primary transition-transform group-hover/peak:scale-150", n.level === null ? "bg-background" : "bg-primary", active && "scale-150")}
                  />
                  <span className={cn("max-w-[22vw] truncate sm:max-w-32 text-xs leading-4 tracking-[0.04em]", active ? "font-medium text-primary underline decoration-1 underline-offset-4" : n.level === null ? "text-muted-foreground" : "text-foreground")}>{n.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div ref={panelRef} className="scroll-mb-6 xl:sticky xl:bottom-6 xl:self-end">
        <p className="text-xs tracking-[0.12em] text-muted-foreground">{CATEGORY_LABELS[selected.category ?? "General"] ?? selected.category}</p>
        <p className="mt-1 text-xl font-medium tracking-[0.06em]">{selected.name}</p>
        <p className="mt-2 text-xs leading-6 text-muted-foreground" aria-live="polite">
          {selected.level === null
            ? selected.source === "job"
              ? "職缺要求這項技能，你還沒評估。"
              : selected.source === "related"
                ? "和你的技能相關，還沒評估。"
                : "還沒評估。"
            : `${levelLabel(selected.level)}：${SKILL_LEVEL_HINTS[selected.level as keyof typeof SKILL_LEVEL_HINTS]}。`}
        </p>
        <div role="group" aria-label={`${selected.name} 在地圖上的程度`} className="mt-4 grid grid-cols-5 border border-border bg-card xl:grid-cols-1">
          {SKILL_LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={selected.level === l}
              aria-label={`${l} ${SKILL_LEVEL_LABELS[l]}`}
              onClick={() => setLevel(selected, l)}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-center transition-colors outline-none focus-visible:z-10 focus-visible:focus-ring xl:flex-row xl:justify-start xl:gap-3 xl:px-4",
                selected.level === l ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-secondary",
              )}
            >
              <span className="font-display text-lg leading-none lining-nums">{l}</span>
              <span className="text-[11px] leading-4 tracking-[0.02em] xl:text-sm xl:tracking-[0.08em]">{SKILL_LEVEL_LABELS[l]}</span>
            </button>
          ))}
        </div>
        {error?.slug === selected.slug ? (
          <p className="mt-2 text-xs text-destructive" role="alert">
            {error.message}
          </p>
        ) : null}
        {selected.knowledgeSlug ? (
          <Link href={`/knowledge/${encodeURIComponent(selected.knowledgeSlug)}`} className="tap dotted-underline mt-5 inline-block text-sm tracking-[0.1em] text-primary">
            讀 {selected.name} 的知識頁
          </Link>
        ) : null}
        <p className="mt-5 border-t border-border pt-4 text-xs leading-6 text-muted-foreground">一圈等高線是一級。空心點還沒評估，虛線是知識之間的關聯。</p>
      </div>
    </section>
  );
}

/** 等高線與關聯線。程度改變時，山從原本的高度長（或降）到新的高度 */
function Terrain({ count, nodes, points, links, selected }: { count: number; nodes: SkillMapNode[]; points: MapPoint[]; links: SkillMapData["links"]; selected: string }) {
  const kernels = useMemo(() => points.map((p) => buildKernel(p, count)), [points, count]);
  const pointOf = useMemo(() => new Map(points.map((p) => [p.slug, p])), [points]);
  const levelOf = new Map(nodes.map((n) => [n.slug, n.level ?? 0]));
  const heights = useAnimatedLevels(points.map((p) => ({ slug: p.slug, level: levelOf.get(p.slug) ?? 0 })));
  // 只有高度變了才重算；換選取的技能不用
  const paths = useMemo(
    () =>
      contourPaths(
        kernels,
        points.map((p) => heights.get(p.slug) ?? 0),
      ),
    [kernels, points, heights],
  );

  return (
    <svg aria-hidden="true" viewBox="0 0 1000 1000" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible text-primary">
      {paths.map((d, i) => (
        <path key={i} d={d} fill="currentColor" fillOpacity={0.055} fillRule="evenodd" stroke="currentColor" strokeWidth={i === 0 ? 1.5 : 1.1} vectorEffect="non-scaling-stroke" suppressHydrationWarning />
      ))}
      {links.map((l) => {
        const a = pointOf.get(l.from);
        const b = pointOf.get(l.to);
        if (!a || !b) return null;
        const active = l.from === selected || l.to === selected;
        return (
          <line
            key={`${l.from} ${l.to}`}
            x1={a.x * 1000}
            y1={a.y * 1000}
            x2={b.x * 1000}
            y2={b.y * 1000}
            stroke="currentColor"
            strokeOpacity={active ? 0.9 : 0.35}
            strokeWidth={1}
            strokeDasharray="2 5"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

/**
 * 程度的補間：目標改變時，用 900ms 從目前的高度走到新的高度；第一次顯示直接是完整的地形。
 * 系統設定減少動態時直接到位。
 */
function useAnimatedLevels(targets: { slug: string; level: number }[]): Map<string, number> {
  const [heights, setHeights] = useState(() => new Map(targets.map((t) => [t.slug, t.level])));
  const current = useRef(heights);
  const key = JSON.stringify(targets.map((t) => [t.slug, t.level]));

  // 同步的外部系統：瀏覽器的繪圖時鐘（requestAnimationFrame）；目標改變或卸載時取消
  useEffect(() => {
    const target = JSON.parse(key) as [string, number][];
    // 新加入的技能從平地長出來
    const from = new Map(target.map(([slug]) => [slug, current.current.get(slug) ?? 0]));
    const still = target.every(([slug, level]) => from.get(slug) === level);
    if (still && from.size === current.current.size) return;
    const duration = prefersReducedMotion() ? 0 : GROW_MS;
    let frame = 0;
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      const eased = 1 - (1 - t) ** 4;
      current.current = new Map(target.map(([slug, level]) => [slug, t === 1 ? level : from.get(slug)! + (level - from.get(slug)!) * eased]));
      setHeights(current.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [key]);

  return heights;
}
