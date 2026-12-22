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
/** 被頂欄或固定的說明遮住時捲出來；留多少距離由元素自己的 scroll-margin 決定 */
const reveal = (el: HTMLElement | null | undefined) => el?.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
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
  const peaksRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // 沒有空位的相關技能這次先不畫，下次開啟頁面重新排版時會出現
  const nodes = map.nodes.filter((n) => pointOf.has(n.slug)).map((n) => ({ ...n, level: drafts.get(n.slug)?.level ?? n.level }));
  const summit = nodes.reduce<SkillMapNode | null>((best, n) => ((n.level ?? -1) > (best?.level ?? -1) ? n : best), null) ?? nodes[0];
  // 選取的技能可能已經從清單刪掉，那就回到最高的那座山
  const selected = nodes.find((n) => n.slug === selectedSlug) ?? summit;
  const [origin] = useState(() => pointOf.get(summit.slug));

  // 由上到下、由左到右，方向鍵的順序才和畫面一致
  const ordered = [...nodes].sort((a, b) => pointOf.get(a.slug)!.y - pointOf.get(b.slug)!.y || pointOf.get(a.slug)!.x - pointOf.get(b.slug)!.x);

  function select(index: number, byKeyboard = false) {
    setSelectedSlug(ordered[index].slug);
    setError(null);
    const peak = peaksRef.current?.querySelectorAll<HTMLElement>("[role=radio]")[index];
    peak?.focus({ preventScroll: true });
    // 說明固定在底部時，把山捲出來就好（scroll-margin 已留出說明的高度）。
    // 說明在旁邊（xl）或視窗太矮沒有固定時，可能有一截在畫面下方，要先讓程度按鈕看得到
    const panel = panelRef.current;
    // 用方向鍵時焦點在山上，一律露出山；程度按鈕按 Tab 過去時瀏覽器會自己捲
    if (!panel || byKeyboard) return reveal(peak);
    const pinnedBelow = getComputedStyle(panel).position === "sticky" && !window.matchMedia("(min-width: 80rem)").matches;
    reveal(!pinnedBelow && panel.getBoundingClientRect().bottom > window.innerHeight + 1 ? panel : peak);
  }

  function onPeakKeyDown(event: React.KeyboardEvent, index: number) {
    // Alt+← 是瀏覽器的上一頁，帶修飾鍵的組合都不攔
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = ordered.length - 1;
    const target = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: last }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    select(target < 0 ? last : target > last ? 0 : target, true);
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
        // 後來存成功時，要清掉前一次失敗的訊息
        setError((current) => (message ? { slug: node.slug, message } : current?.slug === node.slug ? null : current));
      });
    });
  }

  const assessed = nodes.filter((n) => n.level !== null).length;

  return (
    <section aria-labelledby="skill-map-title" className="flex flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_15rem] xl:gap-x-10">
      <h2 id="skill-map-title" className="sr-only">
        地圖：{assessed} 項已評估，{nodes.length - assessed} 項未評估
      </h2>
      <div
        className="skill-map relative mt-6 mb-10 h-(--map-height) xl:mb-12 xl:h-[max(38rem,var(--map-height))]"
        style={{ "--map-height": `${mobileMapHeight(map.nodes.length)}px`, "--map-x": `${(origin?.x ?? 0.5) * 100}%`, "--map-y": `${(origin?.y ?? 0.5) * 100}%` } as React.CSSProperties}
      >
        <Terrain count={map.nodes.length} nodes={nodes} points={points} links={map.links} selected={selected.slug} />
        {/* 分類的地名只是方位；同樣的資訊在說明裡 */}
        {regions.map((r) => (
          <span
            key={r.category}
            aria-hidden="true"
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 map-halo text-xs tracking-[0.24em] whitespace-nowrap text-muted-foreground"
            style={position(r)}
          >
            {CATEGORY_LABELS[r.category] ?? r.category}
          </span>
        ))}
        <div ref={peaksRef} role="radiogroup" aria-label="地圖上的技能">
          {ordered.map((n, i) => {
            const active = n.slug === selected.slug;
            return (
              <button
                key={n.slug}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${n.name}，${levelLabel(n.level)}`}
                tabIndex={active ? 0 : -1}
                onClick={() => select(i)}
                onKeyDown={(e) => onPeakKeyDown(e, i)}
                // 往上移 12px：圓點（不是整個按鈕）的中心落在山頂
                className="group/peak absolute flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-3 scroll-mt-24 scroll-mb-4 max-xl:[@media(min-height:24rem)]:scroll-mb-60 flex-col items-center justify-center gap-1 px-1 outline-none focus-visible:focus-ring xl:scroll-my-6"
                style={position(pointOf.get(n.slug)!)}
              >
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-full border border-primary transition-transform group-hover/peak:scale-150", n.level === null ? "bg-background" : "bg-primary", active && "scale-150")}
                />
                <span
                  className={cn(
                    "max-w-[22vw] truncate px-1 text-xs leading-4 tracking-[0.04em] transition-colors sm:max-w-32",
                    active ? "bg-primary font-medium text-primary-foreground" : "map-halo text-foreground group-hover/peak:text-primary",
                  )}
                >
                  {n.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 手機與平板：固定在畫面底部，改程度時看得到山長高；視窗太矮時不固定，免得擋住地圖 */}
      <div
        ref={panelRef}
        className="bottom-0 z-10 scroll-mb-4 -mx-5 border-t border-border bg-background px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-10 sm:px-10 lg:-mx-16 lg:px-16 xl:bottom-6 xl:sticky xl:row-span-2 xl:mx-0 xl:self-end xl:border-0 xl:p-0 [@media(min-height:24rem)]:sticky"
      >
        <div className="flex items-baseline justify-between gap-4 xl:block">
          <div className="flex min-w-0 items-baseline gap-3 xl:block">
            <p className="truncate text-lg font-medium tracking-[0.06em] xl:text-xl xl:whitespace-normal">{selected.name}</p>
            <p className="shrink-0 text-xs tracking-[0.12em] text-muted-foreground xl:mt-1">{CATEGORY_LABELS[selected.category ?? "General"] ?? selected.category}</p>
          </div>
          {selected.knowledgeSlug ? (
            <Link href={`/knowledge/${encodeURIComponent(selected.knowledgeSlug)}`} aria-label={`讀 ${selected.name} 的知識頁`} className="tap dotted-underline shrink-0 text-sm tracking-[0.1em] text-primary xl:mt-3 xl:inline-block">
              讀知識頁
            </Link>
          ) : null}
        </div>
        <p className="text-xs leading-6 text-muted-foreground xl:mt-3 xl:min-h-12" aria-live="polite">
          {selected.level === null
            ? selected.source === "job"
              ? "職缺要求這項技能，你還沒評估。"
              : selected.source === "related"
                ? "和你的技能相關，還沒評估。"
                : "還沒評估。"
            : `${levelLabel(selected.level)}：${SKILL_LEVEL_HINTS[selected.level as keyof typeof SKILL_LEVEL_HINTS]}。`}
        </p>
        <div role="group" aria-label={`${selected.name} 在地圖上的程度`} data-saving={drafts.has(selected.slug) || undefined} className="mt-2 grid grid-cols-5 border border-border bg-card xl:mt-3 xl:grid-cols-1">
          {SKILL_LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={selected.level === l}
              aria-label={`${l} ${SKILL_LEVEL_LABELS[l]}`}
              onClick={() => setLevel(selected, l)}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center gap-1 px-1 py-1.5 text-center transition-colors outline-none focus-visible:z-10 focus-visible:focus-ring xl:flex-row xl:justify-start xl:gap-3 xl:px-4",
                selected.level === l ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-secondary",
              )}
            >
              <Rings level={l} className={selected.level === l ? undefined : "text-primary"} />
              <span className="text-[11px] leading-4 tracking-[0.02em] xl:text-sm xl:tracking-[0.08em]">{SKILL_LEVEL_LABELS[l]}</span>
            </button>
          ))}
        </div>
        {error?.slug === selected.slug ? (
          <p className="mt-2 text-xs text-destructive" role="alert">
            {error.message}
          </p>
        ) : null}
      </div>

      <ul aria-label="圖例" className="flex flex-wrap gap-x-6 gap-y-2 pt-5 text-xs leading-5 text-muted-foreground xl:pt-0">
        <li className="flex items-center gap-2">
          <Rings level={2} className="text-primary" />
          一圈是一級
        </li>
        <li className="flex items-center gap-2">
          <Rings level={null} className="text-primary" />
          還沒評估
        </li>
        <li className="flex items-center gap-2">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0 text-primary">
            <path d="M1 12H23" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 4" />
          </svg>
          知識之間的關聯
        </li>
      </ul>
    </section>
  );
}

/** 程度的小圖示：幾級就有幾圈，和地圖上的山同一種讀法；null 是還沒評估的空心點 */
function Rings({ level, className }: { level: number | null; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" className={cn("size-6 shrink-0", className)}>
      <circle cx="12" cy="12" r={level === null ? 3.5 : 1.5} fill={level === null ? "none" : "currentColor"} strokeWidth={level === null ? 1 : 0} />
      {Array.from({ length: level ?? 0 }, (_, i) => (
        <circle key={i} cx="12" cy="12" r={4 + i * 2.5} strokeWidth="0.9" />
      ))}
    </svg>
  );
}

/** 每升一級，底色加深多少：越高的地方越深，不數圈數也看得出高低 */
const TINTS = [0.05, 0.06, 0.08, 0.1];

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
        <path key={i} d={d} fill="currentColor" fillOpacity={TINTS[i]} fillRule="evenodd" stroke="currentColor" strokeWidth={i === 0 ? 1.5 : 1.1} vectorEffect="non-scaling-stroke" suppressHydrationWarning />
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
