"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { startTransition, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { setSkillLevelAction } from "@/app/actions";
import { CATEGORY_LABELS } from "@/components/knowledge/progress-badge";
import type { SkillMap as SkillMapData, SkillMapNode } from "@/lib/services/skill-map";
import { levelLabel, SKILL_LEVEL_HINTS, SKILL_LEVEL_LABELS, SKILL_LEVELS } from "@/lib/skills/levels";
import { BORDERS, buildKernel, contourPaths, GLOBE_PATH, isletPath, LAND_PATH, layoutPoints, layoutRegions, linePath, type MapPoint, mapWidth, surveyPath } from "@/lib/skills/terrain";
import { GRATICULE, WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/skills/world";
import { cn } from "@/lib/utils";

const position = (p: { x: number; y: number }) => ({ left: `${((p.x / WORLD_WIDTH) * 100).toFixed(2)}%`, top: `${((p.y / WORLD_HEIGHT) * 100).toFixed(2)}%` });
/** 被頂欄或固定的說明遮住、或在地圖的左右範圍外時捲出來；上下留多少距離由元素自己的 scroll-margin 決定 */
function reveal(el: HTMLElement | null | undefined) {
  if (!el) return;
  // 左右先直接就位：上下和左右都要用動畫捲時，WebKit（Safari）只會捲上下
  const frame = el.closest<HTMLElement>("[data-map-frame]");
  if (frame) {
    const [box, view] = [el.getBoundingClientRect(), frame.getBoundingClientRect()];
    const gap = 48;
    if (box.left < view.left + gap) frame.scrollLeft -= view.left + gap - box.left;
    else if (box.right > view.right - gap) frame.scrollLeft += box.right - view.right + gap;
  }
  el.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
}
const GROW_MS = 900;
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * 技能地圖：一張世界地圖。每個分類佔一塊大陸，還沒評估的技能是虛線（未測量）；
 * 選了程度，山會在眼前長高，程度幾級就有幾圈等高線（和品牌圖示同一種線）。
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

  const frameRef = useRef<HTMLDivElement>(null);
  /** 地圖左右還有沒有內容；整張都放得下時兩邊都是 false */
  const [more, setMore] = useState({ left: false, right: false });
  const updateMore = useCallback((el: HTMLElement) => {
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft < el.scrollWidth - el.clientWidth - 1;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  }, []);
  // 掛上 DOM 時：地圖比畫面寬就停在選取的山那裡，並開始留意寬度變化（視窗縮放、技能變多）；卸載時停止
  const attachFrame = useCallback(
    (el: HTMLDivElement | null) => {
      frameRef.current = el;
      if (!el) return;
      if (origin) el.scrollLeft = (origin.x / WORLD_WIDTH) * el.scrollWidth - el.clientWidth / 2;
      const observer = new ResizeObserver(() => updateMore(el));
      observer.observe(el);
      observer.observe(el.firstElementChild!);
      return () => observer.disconnect();
    },
    [origin, updateMore],
  );
  function pan(direction: -1 | 1) {
    const el = frameRef.current;
    el?.scrollBy({ left: direction * el.clientWidth * 0.6, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  function select(index: number, byKeyboard = false) {
    setSelectedSlug(ordered[index].slug);
    setError(null);
    const peak = peaksRef.current?.querySelectorAll<HTMLElement>("[role=radio]")[index];
    peak?.focus({ preventScroll: true });
    // 說明固定在底部時，把山捲出來就好（scroll-margin 已留出說明的高度）。
    // 視窗太矮沒有固定時，說明可能在畫面下方，要先讓程度按鈕看得到
    const panel = panelRef.current;
    // 用方向鍵時焦點在山上，一律露出山；程度按鈕按 Tab 過去時瀏覽器會自己捲
    if (!panel || byKeyboard) return reveal(peak);
    const pinned = getComputedStyle(panel).position === "sticky";
    reveal(!pinned && panel.getBoundingClientRect().bottom > window.innerHeight + 1 ? panel : peak);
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
    <section aria-labelledby="skill-map-title" className="flex min-w-0 flex-col">
      <h2 id="skill-map-title" className="sr-only">
        地圖：{assessed} 項已評估，{nodes.length - assessed} 項未評估
      </h2>
      {/* 地圖比畫面寬時左右滑動；relative 讓裡面的絕對定位跟著捲 */}
      <div ref={attachFrame} data-map-frame onScroll={(e) => updateMore(e.currentTarget)} className="relative -mx-5 overflow-x-auto overflow-y-hidden overscroll-x-contain pb-3 sm:-mx-10 lg:mx-0">
        <div
          className="skill-map relative w-full"
          style={
            {
              minWidth: mapWidth(map.nodes.length),
              aspectRatio: `${WORLD_WIDTH} / ${WORLD_HEIGHT}`,
              "--map-x": `${((origin?.x ?? 500) / WORLD_WIDTH) * 100}%`,
              "--map-y": `${((origin?.y ?? 235) / WORLD_HEIGHT) * 100}%`,
            } as React.CSSProperties
          }
        >
          <Terrain items={map.nodes} nodes={nodes} points={points} links={map.links} selected={selected.slug} />
          {/* 分類的地名只是方位；同樣的資訊在說明裡 */}
          {regions.map((r) => (
            <span
              key={r.category}
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 map-halo text-base whitespace-nowrap",
                r.empty ? "text-muted-foreground" : "font-medium text-primary-strong",
                /^[A-Za-z]+$/.test(CATEGORY_LABELS[r.category] ?? r.category) ? "tracking-[0.12em]" : "pl-[0.3em] tracking-[0.3em]",
              )}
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
                  // 焦點框看得見就是在用鍵盤（方向鍵之後按 Enter 或空白鍵），畫面要留在山上
                  onClick={(e) => select(i, e.currentTarget.matches(":focus-visible"))}
                  onKeyDown={(e) => onPeakKeyDown(e, i)}
                  // 用 Tab 進來時，瀏覽器會把被固定的說明蓋住的山當成看得見，不會自己捲；滑鼠按下時不捲，免得點到一半目標跑掉
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible")) reveal(e.currentTarget);
                  }}
                  // 往上移 12px：圓點（不是整個按鈕）的中心落在山頂
                  className="group/peak absolute flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-3 scroll-mt-24 scroll-mb-4 flex-col items-center justify-center gap-1 px-1 outline-none focus-visible:focus-ring [@media(min-height:24rem)]:scroll-mb-60 xl:[@media(min-height:24rem)]:scroll-mb-36"
                  style={position(pointOf.get(n.slug)!)}
                >
                  <span
                    aria-hidden="true"
                    className={cn("size-2 rounded-full border border-primary transition-transform group-hover/peak:scale-150", n.level === null ? "bg-card" : "bg-primary", active && "scale-150")}
                  />
                  <span
                    className={cn(
                      "max-w-27 truncate px-1 text-xs leading-4 tracking-[0.04em] transition-colors",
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
      </div>

      {/* 手機與平板：固定在畫面底部，改程度時看得到山長高；視窗太矮時不固定，免得擋住地圖 */}
      <div
        ref={panelRef}
        className="bottom-0 z-10 -mx-5 scroll-mb-4 border-t border-border bg-background px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-10 sm:px-10 lg:mx-0 lg:px-0 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)] xl:items-center xl:gap-x-10 [@media(min-height:24rem)]:sticky"
      >
        <div className="min-w-0">
          <div className="flex items-baseline gap-4">
            <div className="flex min-w-0 items-baseline gap-3 max-xl:mr-auto">
              <p className="truncate text-lg font-medium tracking-[0.06em]">{selected.name}</p>
              <p className="shrink-0 text-xs tracking-[0.12em] text-muted-foreground">{CATEGORY_LABELS[selected.category ?? "General"] ?? selected.category}</p>
            </div>
            {selected.knowledgeSlug ? (
              <Link href={`/knowledge/${encodeURIComponent(selected.knowledgeSlug)}`} aria-label={`讀 ${selected.name} 的知識頁`} className="tap dotted-underline shrink-0 text-sm tracking-[0.1em] text-primary">
                讀知識頁
              </Link>
            ) : null}
            {/* 用滑鼠時，地圖底部的捲軸可能被這塊說明蓋住，所以左右移動的按鈕放在這裡；觸控直接滑動 */}
            {more.left || more.right ? (
              <div role="group" aria-label="左右移動地圖" className="flex shrink-0 self-center xl:ml-auto pointer-coarse:hidden">
                {([[-1, "往左移動地圖", more.left, ArrowLeft], [1, "往右移動地圖", more.right, ArrowRight]] as const).map(([direction, label, enabled, Icon]) => (
                  <button
                    key={direction}
                    type="button"
                    aria-label={label}
                    // 給滑鼠用的。鍵盤用方向鍵換技能時地圖會跟著移動，不必多按兩次 Tab 才到程度按鈕
                    tabIndex={-1}
                    // 到底時用 aria-disabled：真的停用會讓點過的按鈕失去焦點
                    aria-disabled={!enabled}
                    onClick={() => pan(direction)}
                    className="flex h-7 w-10 items-center justify-center text-primary transition-colors outline-none hover:bg-secondary focus-visible:focus-ring aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:hover:bg-transparent"
                  >
                    <Icon className="size-4" aria-hidden="true" strokeWidth={1.5} />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <p className="text-xs leading-6 text-muted-foreground" aria-live="polite">
            {selected.level === null
              ? selected.source === "job"
                ? "職缺要求這項技能。選一個程度，山就會長出來。"
                : selected.source === "related"
                  ? "和你的技能相關。選一個程度，山就會長出來。"
                  : "還沒評估，選一個程度，山就會長出來。"
              : `${levelLabel(selected.level)}：${SKILL_LEVEL_HINTS[selected.level as keyof typeof SKILL_LEVEL_HINTS]}。`}
          </p>
        </div>
        <div role="group" aria-label={`${selected.name} 在地圖上的程度`} data-saving={drafts.has(selected.slug) || undefined} className="mt-2 grid grid-cols-5 border border-border bg-card xl:mt-0">
          {SKILL_LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={selected.level === l}
              aria-label={`${l} ${SKILL_LEVEL_LABELS[l]}`}
              onClick={() => setLevel(selected, l)}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center gap-1 px-1 py-1.5 text-center transition-colors outline-none focus-visible:z-10 focus-visible:focus-ring",
                selected.level === l ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-secondary",
              )}
            >
              <Rings level={l} className={selected.level === l ? undefined : "text-primary"} />
              <span className="text-[11px] leading-4 tracking-[0.02em] sm:text-xs">{SKILL_LEVEL_LABELS[l]}</span>
            </button>
          ))}
        </div>
        {error?.slug === selected.slug ? (
          <p className="mt-2 text-xs text-destructive xl:col-start-2" role="alert">
            {error.message}
          </p>
        ) : null}
      </div>

      <ul aria-label="圖例" className="flex flex-wrap gap-x-6 gap-y-2 pt-4 text-xs leading-5 text-muted-foreground">
        <li className="flex items-center gap-2">
          <Rings level={2} className="text-primary" />
          一圈是一級
        </li>
        <li className="flex items-center gap-2">
          <Rings level={null} className="text-primary" />
          虛線是還沒評估
        </li>
        <li className="flex items-center gap-2">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0 text-primary">
            <path d="M1 16Q12 4 23 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="1 3" strokeLinecap="round" />
          </svg>
          知識之間的關聯
        </li>
      </ul>
    </section>
  );
}

/** 程度的小圖示：幾級就有幾圈，和地圖上的山同一種讀法；null 是還沒評估的空心點加虛線 */
function Rings({ level, className }: { level: number | null; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" className={cn("size-6 shrink-0", className)}>
      <circle cx="12" cy="12" r={level === null ? 2.5 : 1.5} fill={level === null ? "none" : "currentColor"} strokeWidth={level === null ? 1 : 0} />
      {level === null ? <circle cx="12" cy="12" r="8" strokeWidth="0.9" strokeDasharray="3 2.6" /> : null}
      {Array.from({ length: level ?? 0 }, (_, i) => (
        <circle key={i} cx="12" cy="12" r={4 + i * 2.5} strokeWidth="0.9" />
      ))}
    </svg>
  );
}

/** 航線：像世界地圖上的飛行路線，往北邊彎的弧線 */
function route(a: MapPoint, b: MapPoint): string {
  const [from, to] = a.x <= b.x ? [a, b] : [b, a];
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const x = (from.x + to.x) / 2 + dy * 0.22;
  const y = (from.y + to.y) / 2 - dx * 0.22;
  return `M${from.x.toFixed(1)} ${from.y.toFixed(1)}Q${x.toFixed(1)} ${y.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}

/** 每升一級，底色加深多少：越高的地方越深，不數圈數也看得出高低 */
const TINTS = [0.1, 0.12, 0.15, 0.2];
/** 海岸外淺水帶的寬度（px，含陸地內側的一半） */
const SHALLOWS = [26, 16, 8];

/** 大陸、等高線與航線（知識關聯）。程度改變時，山從原本的高度長（或降）到新的高度 */
function Terrain({ items, nodes, points, links, selected }: { items: SkillMapNode[]; nodes: SkillMapNode[]; points: MapPoint[]; links: SkillMapData["links"]; selected: string }) {
  const count = items.length;
  const kernels = useMemo(() => points.map((p) => buildKernel(p, count)), [points, count]);
  const pointOf = useMemo(() => new Map(points.map((p) => [p.slug, p])), [points]);
  const id = useId();
  const islets = useMemo(() => isletPath(points, count), [points, count]);
  const levelOf = new Map(nodes.map((n) => [n.slug, n.level ?? 0]));
  // 以字串當依賴：只有「哪些還沒評估」變了才重算，長高的動畫每一格不用
  const unassessed = nodes.filter((n) => n.level === null).map((n) => n.slug).join("\n");
  const survey = useMemo(() => {
    const slugs = new Set(unassessed.split("\n"));
    return surveyPath(kernels, points.map((p) => slugs.has(p.slug)));
  }, [kernels, points, unassessed]);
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
    <svg aria-hidden="true" viewBox={`0 0 ${WORLD_WIDTH} ${WORLD_HEIGHT}`} className="absolute inset-0 size-full text-primary">
      <defs>
        <path id={`${id}land`} d={LAND_PATH + islets} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        <clipPath id={`${id}clip`}>
          <use href={`#${id}land`} />
        </clipPath>
        <clipPath id={`${id}globe`}>
          <path d={GLOBE_PATH} />
        </clipPath>
      </defs>
      <path d={GLOBE_PATH} fill="var(--accent)" />
      <g clipPath={`url(#${id}globe)`}>
        <path d={linePath(GRATICULE)} fill="none" stroke="currentColor" strokeOpacity={0.18} vectorEffect="non-scaling-stroke" />
        {/* 近岸的淺水：同一條海岸線疊上越來越窄的寬邊 */}
        {SHALLOWS.map((width) => (
          <use key={width} href={`#${id}land`} fill="none" stroke="var(--card)" strokeOpacity={0.3} strokeWidth={width} />
        ))}
        {/* 先描邊再蓋上陸地：小島和大陸重疊時會連成一塊，陸地裡不會有線 */}
        <use href={`#${id}land`} fill="none" stroke="currentColor" strokeWidth={2.6} />
        <use data-land href={`#${id}land`} fill="var(--card)" />
      </g>
      <path d={GLOBE_PATH} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      <path clipPath={`url(#${id}clip)`} d={linePath(BORDERS)} fill="none" stroke="currentColor" strokeOpacity={0.4} strokeDasharray="6 3 1 3" vectorEffect="non-scaling-stroke" />
      {/* 等高線不用海岸裁切：靠海的山也要看得到完整的圈數 */}
      <path d={survey} fill="none" stroke="currentColor" strokeOpacity={0.55} strokeWidth={1} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" suppressHydrationWarning />
      {paths.map((d, i) => (
        <path key={i} data-contour={i + 1} d={d} fill="currentColor" fillOpacity={TINTS[i]} fillRule="evenodd" stroke="currentColor" strokeWidth={1.1} vectorEffect="non-scaling-stroke" suppressHydrationWarning />
      ))}
      {links.map((l) => {
        const a = pointOf.get(l.from);
        const b = pointOf.get(l.to);
        if (!a || !b) return null;
        const active = l.from === selected || l.to === selected;
        return (
          <path
            key={`${l.from} ${l.to}`}
            d={route(a, b)}
            fill="none"
            stroke="currentColor"
            strokeOpacity={active ? 1 : 0.5}
            strokeWidth={active ? 2 : 1.4}
            strokeDasharray="0.1 5"
            strokeLinecap="round"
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
