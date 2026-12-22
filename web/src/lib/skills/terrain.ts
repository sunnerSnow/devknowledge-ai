/**
 * 技能地圖的地形（純函式，伺服器與瀏覽器共用）：
 * 每個技能是一座山，程度幾級就有幾圈等高線；相鄰的山在低處會連成一片。
 * 座標一律是 0–1 的比例，實際寬高由畫面決定，所以手機與桌機共用同一份排版。
 */

/** 分類在地圖上的大致方位 */
export const REGION_ANCHORS: Record<string, { x: number; y: number }> = {
  Frontend: { x: 0.18, y: 0.2 },
  Backend: { x: 0.5, y: 0.24 },
  AI: { x: 0.82, y: 0.18 },
  Testing: { x: 0.18, y: 0.54 },
  General: { x: 0.5, y: 0.58 },
  Database: { x: 0.82, y: 0.5 },
  Security: { x: 0.18, y: 0.86 },
  DevOps: { x: 0.5, y: 0.88 },
  Cloud: { x: 0.82, y: 0.83 },
};

/** 沒有分類或不認得的分類歸在一般；只看自己的鍵，分類叫 constructor 之類的字也不會拿到別的東西 */
const knownCategory = (category: string | null): category is string => category !== null && Object.hasOwn(REGION_ANCHORS, category);
const anchorOf = (item: { category: string | null }) => (knownCategory(item.category) ? REGION_ANCHORS[item.category] : REGION_ANCHORS.General);

export interface MapPoint {
  slug: string;
  x: number;
  y: number;
}

export interface Peak {
  x: number;
  y: number;
  /** 程度 0–4；動畫途中會是小數 */
  level: number;
}

/** 字串雜湊成 0–1，讓同一個技能每次都落在同一個方位 */
function hash01(text: string, seed: number): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const MARGIN_X = 0.17;
const MARGIN_TOP = 0.09;
const MARGIN_BOTTOM = 0.12;
/** 兩個點的標籤不重疊所需的水平距離（手機寬度的比例） */
const MIN_X = 0.27;
/** 浮點誤差的容許值 */
const EPSILON = 1e-6;
const minDistanceY = (count: number) => 56 / mobileMapHeight(count);

const BASE_HEIGHT = 480;
/** 地圖的最小高度（px）：點愈多愈高，每個點才有 44px 以上的空間 */
export function mobileMapHeight(count: number): number {
  return Math.max(BASE_HEIGHT, Math.ceil(count / 3) * 84 + 60);
}

export interface LayoutItem {
  slug: string;
  category: string | null;
  /** related 是可有可無的點：地圖更新時沒有空位就先不放 */
  source?: "skill" | "job" | "related";
}

const bySlug = (a: { slug: string }, b: { slug: string }) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

/** 沒有其他點時想待的位置。只用四則運算（不用 sin／cos），伺服器和瀏覽器算出來才會一模一樣 */
function preferredSpot(item: LayoutItem): MapPoint {
  const anchor = anchorOf(item);
  return { slug: item.slug, x: anchor.x + (hash01(item.slug, 1) - 0.5) * 0.18, y: anchor.y + (hash01(item.slug, 2) - 0.5) * 0.14 };
}

/**
 * 排版：先依分類落在該區附近，再把太近的點推開。
 * 兩點之間至少要能放下標籤（以手機寬度計算：寬約 27%、高約 56px）。
 * previous 是畫面上已有的位置：那些點留在原地，只替新的點找空位，地圖不會因為多一項技能就重排。
 */
export function layoutPoints(items: LayoutItem[], previous: MapPoint[] = []): MapPoint[] {
  return (previous.length ? addPoints(items, previous) : null) ?? spreadPoints(items) ?? packColumns(items);
}

/** 舊的點不動，新的點放到離理想位置最近的空位；必要的點放不下，或舊點已經太擠時回傳 null（整張重排） */
function addPoints(items: LayoutItem[], previous: MapPoint[]): MapPoint[] | null {
  const kept = new Map(previous.map((p) => [p.slug, p]));
  const minY = minDistanceY(items.length);
  const points = items.flatMap((item) => kept.get(item.slug) ?? []);
  // 刪掉技能後地圖會變矮，原本剛好的距離可能不夠
  if (points.some((a, i) => points.slice(i + 1).some((b) => Math.abs(a.x - b.x) < MIN_X - EPSILON && Math.abs(a.y - b.y) < minY - EPSILON))) return null;
  for (const item of items) {
    if (kept.has(item.slug)) continue;
    const want = preferredSpot(item);
    let best: MapPoint | null = null;
    let bestDistance = Infinity;
    for (let x = MARGIN_X; x <= 1 - MARGIN_X; x += 0.02) {
      for (let y = MARGIN_TOP; y <= 1 - MARGIN_BOTTOM; y += 0.01) {
        const distance = (x - want.x) ** 2 + (y - want.y) ** 2;
        if (distance >= bestDistance || points.some((p) => Math.abs(p.x - x) < MIN_X && Math.abs(p.y - y) < minY)) continue;
        best = { slug: item.slug, x, y };
        bestDistance = distance;
      }
    }
    if (best) points.push(best);
    else if (item.source !== "related") return null;
  }
  return points.sort(bySlug);
}

/** 從理想位置開始互相推開；推不開（點很多）時回傳 null */
function spreadPoints(items: LayoutItem[]): MapPoint[] | null {
  const minY = minDistanceY(items.length);
  const points = [...items].sort(bySlug).map(preferredSpot);
  for (let round = 0; round < 400; round++) {
    let moved = false;
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i];
        const b = points[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = MIN_X - Math.abs(dx);
        const overlapY = minY - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        moved = true;
        // 往比較省力的方向推；兩邊各讓一半
        if (overlapX / MIN_X < overlapY / minY) {
          const push = (overlapX / 2 + 0.001) * (dx < 0 ? -1 : 1);
          a.x -= push;
          b.x += push;
        } else {
          const push = (overlapY / 2 + 0.001) * (dy < 0 ? -1 : 1);
          a.y -= push;
          b.y += push;
        }
      }
    }
    for (const p of points) {
      p.x = clamp(p.x, MARGIN_X, 1 - MARGIN_X);
      p.y = clamp(p.y, MARGIN_TOP, 1 - MARGIN_BOTTOM);
    }
    if (!moved) return points;
  }
  return null;
}

/** 點很多時的排法：依方位由西到東分成三欄，欄內由北到南排開，一定不會重疊 */
function packColumns(items: LayoutItem[]): MapPoint[] {
  const rows = Math.ceil(items.length / 3);
  const sorted = [...items].sort((a, b) => anchorOf(a).x - anchorOf(b).x || bySlug(a, b));
  const points = [0, 1, 2].flatMap((column) => {
    const members = sorted.slice(column * rows, (column + 1) * rows).sort((a, b) => anchorOf(a).y - anchorOf(b).y || bySlug(a, b));
    const step = (1 - MARGIN_TOP - MARGIN_BOTTOM) / Math.max(1, members.length - 1);
    // 用掉多餘的空間上下錯開，看起來才不像表格；兩點最多各讓一半，所以不會撞在一起
    const slack = Math.max(0, step - minDistanceY(items.length));
    return members.map((item, i) => ({
      slug: item.slug,
      x: 0.2 + column * 0.3 + (hash01(item.slug, 1) - 0.5) * 0.03,
      y: clamp(MARGIN_TOP + i * step + (hash01(item.slug, 2) - 0.5) * slack, MARGIN_TOP, 1 - MARGIN_BOTTOM),
    }));
  });
  return points.sort(bySlug);
}

export interface RegionLabel {
  category: string;
  x: number;
  y: number;
}

/** 分類地名：放在該分類各點的附近、不會壓到任何技能標籤的空位；附近沒有空位就不放 */
export function layoutRegions(items: LayoutItem[], points: MapPoint[]): RegionLabel[] {
  const pointOf = new Map(points.map((p) => [p.slug, p]));
  const groups = new Map<string, MapPoint[]>();
  for (const item of items) {
    const p = pointOf.get(item.slug);
    if (!p || !knownCategory(item.category)) continue;
    groups.set(item.category, [...(groups.get(item.category) ?? []), p]);
  }
  const gapX = 0.24;
  const gapY = minDistanceY(items.length) * 0.75;
  const labels: RegionLabel[] = [];
  for (const [category, members] of [...groups].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const cx = members.reduce((sum, p) => sum + p.x, 0) / members.length;
    const cy = members.reduce((sum, p) => sum + p.y, 0) / members.length;
    let best: RegionLabel | null = null;
    let bestDistance = 0.05;
    for (let x = 0.12; x <= 0.88; x += 0.04) {
      for (let y = 0.02; y <= 0.98; y += 0.02) {
        const distance = (x - cx) ** 2 + (y - cy) ** 2;
        if (distance >= bestDistance) continue;
        if ([...points, ...labels].some((p) => Math.abs(p.x - x) < gapX && Math.abs(p.y - y) < gapY)) continue;
        best = { category, x, y };
        bestDistance = distance;
      }
    }
    if (best) labels.push(best);
  }
  return labels;
}

// ---------------------------------------------------------------------------
// 等高線
// ---------------------------------------------------------------------------

const COLS = 100;
/** 地圖是基準高度時的列數；地圖變高時跟著增加，線條才一樣細緻 */
const BASE_ROWS = 80;
/** 網格比地圖大一圈：靠邊的山不會被切平（水平方向的外溢要小於手機的頁邊） */
export const PAD_X = 0.05;
export const PAD_Y = 0.19;
const toX = (col: number) => (col / COLS) * (1 + 2 * PAD_X) - PAD_X;
const toY = (row: number, rows: number) => (row / rows) * (1 + 2 * PAD_Y) - PAD_Y;
const SIGMA_X = 0.074;
const SIGMA_Y = 0.088;
/** 第 n 圈代表程度 n：門檻取在 n 的下緣，剛好 n 級的山會有 n 圈 */
export const CONTOUR_LEVELS = [1, 2, 3, 4] as const;
const threshold = (level: number) => level - 0.55;

/** 一座山對網格的影響，只存山附近的範圍；位置不變時可以重複使用，動畫每一格只要重算高度 */
export interface Kernel {
  /** 整張網格的列數 */
  rows: number;
  top: number;
  left: number;
  width: number;
  height: number;
  values: Float32Array;
}

/** 超過這個距離（以 SIGMA 計）的影響小到畫不出線 */
const REACH = 3.4;

/** count 是地圖上的技能數：地圖因為技能多而變高時，山維持原本的大小，不會被拉長 */
export function buildKernel(point: { x: number; y: number }, count = 1): Kernel {
  const stretch = mobileMapHeight(count) / BASE_HEIGHT;
  const rows = Math.round(BASE_ROWS * stretch);
  const sigmaY = SIGMA_Y / stretch;
  const col = (x: number) => ((x + PAD_X) / (1 + 2 * PAD_X)) * COLS;
  const row = (y: number) => ((y + PAD_Y) / (1 + 2 * PAD_Y)) * rows;
  const left = Math.max(0, Math.floor(col(point.x - REACH * SIGMA_X)));
  const right = Math.min(COLS, Math.ceil(col(point.x + REACH * SIGMA_X)));
  const top = Math.max(0, Math.floor(row(point.y - REACH * sigmaY)));
  const bottom = Math.min(rows, Math.ceil(row(point.y + REACH * sigmaY)));
  const width = right - left + 1;
  const height = bottom - top + 1;
  const values = new Float32Array(width * height);
  // 每座山的輪廓各有一點不規則，像手繪的等高線（和品牌圖示同一種線）
  const phase = (point.x * 7.3 + point.y * 11.9) * Math.PI;
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const dx = (toX(left + c) - point.x) / SIGMA_X;
      const dy = (toY(top + r, rows) - point.y) / sigmaY;
      const angle = Math.atan2(dy, dx);
      const wobble = 1 + 0.13 * Math.sin(2 * angle + phase) + 0.07 * Math.sin(3 * angle - phase * 1.7);
      const d2 = (dx * dx + dy * dy) * wobble * wobble;
      values[r * width + c] = Math.exp(-d2 / 2);
    }
  }
  return { rows, top, left, width, height, values };
}

/** 疊出高度。用 4 次方平均而不是相加：山腳會連起來，但山頂的圈數不會因為隔壁也高就多一圈 */
function heightField(kernels: Kernel[], levels: number[], rows: number): Float32Array {
  const W = COLS + 1;
  const field = new Float32Array(W * (rows + 1));
  kernels.forEach((kernel, k) => {
    const level = levels[k];
    if (level <= 0) return;
    for (let r = 0; r < kernel.height; r++) {
      const start = (kernel.top + r) * W + kernel.left;
      for (let c = 0; c < kernel.width; c++) {
        const h = level * kernel.values[r * kernel.width + c];
        field[start + c] += h * h * h * h;
      }
    }
  });
  for (let i = 0; i < field.length; i++) field[i] = Math.sqrt(Math.sqrt(field[i]));
  // 邊界壓到 0，線才會封閉（可以填色）
  for (let col = 0; col <= COLS; col++) field[col] = field[rows * W + col] = 0;
  for (let row = 0; row <= rows; row++) field[row * W] = field[row * W + COLS] = 0;
  return field;
}

/** 每個格子的 16 種情況要連哪兩條邊（0 上、1 右、2 下、3 左） */
const SEGMENTS: [number, number][][] = [
  [], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[0, 3], [2, 1]], [[0, 2]], [[0, 3]],
  [[0, 3]], [[0, 2]], [[0, 1], [3, 2]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], [],
];

/** marching squares：把高度等於 t 的位置連成封閉的線，輸出 SVG path（座標 0–1000） */
function contourPath(field: Float32Array, rows: number, t: number): string {
  const W = COLS + 1;
  const points = new Map<number, [number, number]>();
  const links = new Map<number, number[]>();
  const at = (row: number, col: number) => field[row * W + col];

  /** 邊的編號：水平邊 2i、垂直邊 2i+1（i 是左上角的格點），相鄰格子共用同一條邊 */
  const edge = (row: number, col: number, side: number): number => {
    const r = side === 2 ? row + 1 : row;
    const c = side === 1 ? col + 1 : col;
    const vertical = side === 1 || side === 3;
    const key = (r * W + c) * 2 + (vertical ? 1 : 0);
    if (!points.has(key)) {
      const a = at(r, c);
      const b = vertical ? at(r + 1, c) : at(r, c + 1);
      const f = (t - a) / (b - a);
      points.set(key, vertical ? [toX(c) * 1000, toY(r + f, rows) * 1000] : [toX(c + f) * 1000, toY(r, rows) * 1000]);
    }
    return key;
  };
  const link = (a: number, b: number) => {
    const list = links.get(a);
    if (list) list.push(b);
    else links.set(a, [b]);
  };

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < COLS; col++) {
      const index = (at(row, col) > t ? 8 : 0) | (at(row, col + 1) > t ? 4 : 0) | (at(row + 1, col + 1) > t ? 2 : 0) | (at(row + 1, col) > t ? 1 : 0);
      for (const [from, to] of SEGMENTS[index]) {
        const a = edge(row, col, from);
        const b = edge(row, col, to);
        link(a, b);
        link(b, a);
      }
    }
  }

  let d = "";
  const seen = new Set<number>();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const loop: [number, number][] = [];
    let current: number | undefined = start;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      loop.push(points.get(current)!);
      current = links.get(current)!.find((n) => !seen.has(n));
    }
    if (loop.length < 3) continue;
    // 以每段的中點為端點、原本的點為控制點，折線就會變成平滑曲線
    const mid = (a: [number, number], b: [number, number]) => `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`;
    d += `M${mid(loop[loop.length - 1], loop[0])}`;
    loop.forEach((p, i) => {
      d += `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${mid(p, loop[(i + 1) % loop.length])}`;
    });
    d += "Z";
  }
  return d;
}

/** 一到四級各一條 path；沒有山到那個高度時是空字串 */
export function contourPaths(kernels: Kernel[], levels: number[]): string[] {
  const rows = kernels[0]?.rows ?? BASE_ROWS;
  const field = heightField(kernels, levels, rows);
  return CONTOUR_LEVELS.map((level) => contourPath(field, rows, threshold(level)));
}
