import { GLOBE, LAND, WORLD_HEIGHT, WORLD_WIDTH } from "@/lib/skills/world";

/**
 * 技能地圖的地形（純函式，伺服器與瀏覽器共用）：
 * 一張世界地圖，每個分類佔一塊大陸；程度幾級，那個位置的山就有幾圈等高線。
 * 座標一律是地圖單位（寬 1000），實際大小由畫面決定；要放得下文字的距離以 px 計，再依地圖寬度換算。
 */

type Pair = [number, number];
const parse = (text: string): Pair[] => text.split(" ").map((p) => p.split(",").map(Number) as Pair);

interface Region {
  /** 這個分類的技能最想待的地方 */
  anchor: Pair;
  /** 大致範圍；和陸地重疊的部分就是這個分類的領土 */
  area: string;
}

/** 分類在世界上的位置：通常技能最多的（AI、後端、DevOps）放在空間最大的北美、非洲、北亞 */
export const REGIONS: Record<string, Region> = {
  Security: { anchor: [398, 32], area: "350,0 470,0 470,60 390,88 375,60 345,25" },
  AI: { anchor: [228, 128], area: "80,20 340,20 372,60 372,130 300,258 180,258 80,120" },
  Database: { anchor: [308, 322], area: "235,250 400,250 400,470 235,470" },
  Testing: { anchor: [520, 100], area: "440,40 616,20 619,96 598,116 574,127 565,146 565,165 520,166 500,149 440,153" },
  Backend: { anchor: [520, 235], area: "420,153 500,149 520,166 559,168 580,215 620,240 640,345 600,420 420,420" },
  DevOps: { anchor: [715, 66], area: "616,20 940,0 940,112 819,112 765,97 717,102 668,99 640,92 619,96" },
  General: { anchor: [660, 188], area: "565,146 574,127 598,116 627,141 667,148 706,176 731,179 739,218 750,262 600,262 580,215 559,169" },
  Frontend: { anchor: [752, 150], area: "619,96 640,92 668,99 717,102 765,97 819,112 880,112 880,262 750,262 739,218 731,179 706,176 667,148 627,141 598,116" },
  Cloud: { anchor: [826, 358], area: "690,262 900,262 980,470 690,470" },
};
/** 歐亞大陸上各分類之間的界線 */
export const BORDERS = ["616,20 619,96 598,116 574,127 565,146", "619,96 640,92 668,99 717,102 765,97 819,112", "598,116 627,141 667,148 706,176 731,179 739,218"];

/** 沒有分類或不認得的分類歸在一般；只看自己的鍵，分類叫 constructor 之類的字也不會拿到別的東西 */
const categoryOf = (item: { category: string | null }) => (item.category !== null && Object.hasOwn(REGIONS, item.category) ? item.category : "General");

export interface MapPoint {
  slug: string;
  x: number;
  y: number;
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

const BASE_WIDTH = 960;
/** 地圖的最小寬度（px）：手機上左右滑動；技能很多時跟著放大，每個標籤才有自己的位置 */
export const mapWidth = (count: number) => Math.round(BASE_WIDTH * Math.sqrt(Math.max(1, count / 20)));
/** 一個 px 是多少地圖單位（以最小寬度計） */
const unit = (count: number) => WORLD_WIDTH / mapWidth(count);

/** 標籤互不重疊所需的距離（px） */
const LABEL_W = 116;
const LABEL_H = 47;
/** 有空位時，希望再寬鬆一點 */
const ROOMY_W = 140;
const ROOMY_H = 66;

// ---------------------------------------------------------------------------
// 哪裡是陸地
// ---------------------------------------------------------------------------

const LOOKUP = 4;
const LOOKUP_COLS = WORLD_WIDTH / LOOKUP;
const LOOKUP_ROWS = Math.ceil(WORLD_HEIGHT / LOOKUP);
const SEA = 0;
const REGION_NAMES = Object.keys(REGIONS);

/** 逐列掃描，把多邊形內的格子交給 paint */
function scan(ring: Pair[], paint: (index: number) => void) {
  for (let row = 0; row < LOOKUP_ROWS; row++) {
    const y = (row + 0.5) * LOOKUP;
    const cuts: number[] = [];
    ring.forEach(([x1, y1], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length];
      if (y1 > y !== y2 > y) cuts.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
    });
    cuts.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      for (let col = Math.max(0, Math.ceil(cuts[i] / LOOKUP - 0.5)); col < LOOKUP_COLS && (col + 0.5) * LOOKUP < cuts[i + 1]; col++) paint(row * LOOKUP_COLS + col);
    }
  }
}

let lookup: { land: Uint8Array; globe: Uint8Array } | null = null;
/** 每一格屬於哪個分類（0 是海、255 是沒有分類的陸地），以及在不在地球外框內；第一次用到時才算 */
function world() {
  if (lookup) return lookup;
  const land = new Uint8Array(LOOKUP_COLS * LOOKUP_ROWS);
  const globe = new Uint8Array(land.length);
  scan(parse(GLOBE), (i) => (globe[i] = 1));
  for (const ring of LAND) scan(parse(ring), (i) => (land[i] = 255));
  REGION_NAMES.forEach((name, n) => {
    scan(parse(REGIONS[name].area), (i) => {
      if (land[i] === 255) land[i] = n + 1;
    });
  });
  return (lookup = { land, globe });
}
const cellAt = (x: number, y: number) => (x < 0 || y < 0 || x >= WORLD_WIDTH || y >= WORLD_HEIGHT ? -1 : Math.floor(y / LOOKUP) * LOOKUP_COLS + Math.floor(x / LOOKUP));
const landAt = (x: number, y: number) => world().land[cellAt(x, y)] ?? SEA;
/** 12 個方向；固定的表（不用 sin／cos），伺服器和瀏覽器算出來才會一樣 */
const COMPASS: Pair[] = [[1, 0], [0.87, 0.5], [0.5, 0.87], [0, 1], [-0.5, 0.87], [-0.87, 0.5], [-1, 0], [-0.87, -0.5], [-0.5, -0.87], [0, -1], [0.5, -0.87], [0.87, -0.5]];
const inGlobe = (x: number, y: number) => world().globe[cellAt(x, y)] === 1;
/** 四級的山最外圈（半徑約 44px）整個在地球外框內 */
const fitsGlobe = (x: number, y: number, u: number) => COMPASS.every(([dx, dy]) => inGlobe(x + dx * 46 * u, y + dy * 46 * u));
/** 這個位置在哪個分類的領土上；海上是 null */
export const regionAt = (x: number, y: number): string | null => REGION_NAMES[landAt(x, y) - 1] ?? null;

// ---------------------------------------------------------------------------
// 排版
// ---------------------------------------------------------------------------

export interface LayoutItem {
  slug: string;
  category: string | null;
  /** related 是可有可無的點：地圖更新時沒有空位就先不放 */
  source?: "skill" | "job" | "related";
}

const bySlug = (a: { slug: string }, b: { slug: string }) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

/**
 * 排版：每個技能放在自己分類的大陸上，離中心近、又不和別的標籤重疊；大陸放滿了就放到附近的海上（會畫成小島）。
 * previous 是畫面上已有的位置：那些點留在原地，只替新的點找空位，地圖不會因為多一項技能就重排。
 */
export function layoutPoints(items: LayoutItem[], previous: MapPoint[] = []): MapPoint[] {
  return (previous.length ? place(items, previous) : null) ?? place(items, []) ?? packRows(items);
}

/** 放不下必要的點，或舊的點已經太擠時回傳 null */
function place(items: LayoutItem[], previous: MapPoint[]): MapPoint[] | null {
  const u = unit(items.length);
  const [w, h] = [LABEL_W * u, LABEL_H * u];
  const kept = new Map(previous.map((p) => [p.slug, p]));
  const points = items.flatMap((item) => kept.get(item.slug) ?? []);
  // 刪掉技能後地圖會變小，原本剛好的距離可能不夠
  if (points.some((a, i) => points.slice(i + 1).some((b) => Math.abs(a.x - b.x) < w && Math.abs(a.y - b.y) < h))) return null;

  const step = 8 * u;
  for (const item of [...items].sort(bySlug)) {
    if (kept.has(item.slug)) continue;
    const category = categoryOf(item);
    const [ax, ay] = REGIONS[category].anchor;
    const wantX = ax + (hash01(item.slug, 1) - 0.5) * 60;
    const wantY = ay + (hash01(item.slug, 2) - 0.5) * 40;
    let best: MapPoint | null = null;
    let lowest = Infinity;
    for (let y = 40 * u; y <= WORLD_HEIGHT - 40 * u; y += step) {
      for (let x = 62 * u; x <= WORLD_WIDTH - 62 * u; x += step) {
        // 上下比左右更容易看出「離開了這塊大陸」，所以垂直距離算重一點
        let cost = (x - wantX) ** 2 + ((y - wantY) * 1.3) ** 2;
        if (cost >= lowest || !inGlobe(x, y)) continue;
        const land = landAt(x, y);
        if (land === SEA) {
          cost += 16000;
          // 小島不要貼著別的分類的大陸，才不會看錯屬於誰
          for (const [dx, dy] of [[-45, 0], [45, 0], [0, -40], [0, 40]]) if (![null, category].includes(regionAt(x + dx * u, y + dy * u))) cost += 9000;
        }
        else if (REGION_NAMES[land - 1] !== category) cost += 60000;
        // 山和標籤盡量整個落在陸地上
        else for (const [dx, dy] of [[-22, 0], [22, 0], [0, -18], [0, 20]]) if (regionAt(x + dx * u, y + dy * u) !== category) cost += 2500;
        for (const p of points) {
          const nearX = Math.abs(p.x - x);
          const nearY = Math.abs(p.y - y);
          if (nearX < w && nearY < h) cost = Infinity;
          else if (nearX < ROOMY_W * u && nearY < ROOMY_H * u) cost += 2500;
          if (cost >= lowest) break;
        }
        if (cost >= lowest || !fitsGlobe(x, y, u)) continue;
        lowest = cost;
        best = { slug: item.slug, x, y };
      }
    }
    if (best) points.push(best);
    else if (!previous.length || item.source !== "related") return null;
  }
  return points.sort(bySlug);
}

/** 最後的退路：由西到東排成整齊的列，一定不會重疊 */
function packRows(items: LayoutItem[]): MapPoint[] {
  const u = unit(items.length);
  const rows = Math.floor((WORLD_HEIGHT / u - 84) / LABEL_H) + 1;
  const columns = Math.ceil(items.length / rows);
  const step = columns > 1 ? (WORLD_WIDTH - 124 * u) / (columns - 1) : 0;
  return [...items]
    .sort((a, b) => REGIONS[categoryOf(a)].anchor[0] - REGIONS[categoryOf(b)].anchor[0] || bySlug(a, b))
    .map((item, i) => ({ slug: item.slug, x: 62 * u + Math.floor(i / rows) * step, y: (42 + (i % rows) * LABEL_H) * u }))
    .sort(bySlug);
}

export interface RegionLabel {
  category: string;
  x: number;
  y: number;
  /** 這個分類還沒有技能：地名畫淡一點 */
  empty: boolean;
}

/** 地名的一半寬度（px）；沒列的是兩個中文字 */
const REGION_HALF_WIDTH: Record<string, number> = { AI: 16, Database: 34, DevOps: 38 };

/** 分類地名：放在自己的大陸上、不壓到任何技能標籤的地方；大陸上放滿了就放旁邊的海上 */
export function layoutRegions(items: LayoutItem[], points: MapPoint[]): RegionLabel[] {
  const u = unit(items.length);
  const used = new Set(items.map(categoryOf));
  const labels: RegionLabel[] = [];
  for (const [category, { anchor }] of Object.entries(REGIONS)) {
    const half = REGION_HALF_WIDTH[category] ?? 25;
    let best: RegionLabel | null = null;
    let lowest = Infinity;
    for (let y = 16 * u; y <= WORLD_HEIGHT - 16 * u; y += 5 * u) {
      for (let x = 44 * u; x <= WORLD_WIDTH - 44 * u; x += 8 * u) {
        // 放在中心偏北，像地圖上的國名
        let cost = (x - anchor[0]) ** 2 + (y - anchor[1] + 24 * u) ** 2;
        if (cost >= lowest || !inGlobe(x, y)) continue;
        for (const dx of [-half, 0, half]) {
          const land = landAt(x + dx * u, y);
          if (land === SEA) cost += 700;
          else if (REGION_NAMES[land - 1] !== category) cost += 4000;
        }
        // 技能標籤在圓點下方（約 −8 到 +32px）
        if (cost >= lowest || points.some((p) => Math.abs(p.x - x) < (half + 58) * u && y - p.y < 44 * u && p.y - y < 20 * u)) continue;
        if (labels.some((l) => Math.abs(l.x - x) < 80 * u && Math.abs(l.y - y) < 26 * u)) continue;
        lowest = cost;
        best = { category, x, y, empty: !used.has(category) };
      }
    }
    if (best) labels.push(best);
  }
  return labels;
}

/** 山腳下是不是陸地：中心在陸地上，程度 1 那一圈也至少有四分之一在陸地上（碎島不算） */
const onGround = (p: MapPoint, u: number) => landAt(p.x, p.y) !== SEA && COMPASS.filter(([dx, dy]) => landAt(p.x + dx * 21 * u, p.y + dy * 21 * u) !== SEA).length >= 3;

/** 在海上或碎島上的技能，腳下畫一座小島。海岸邊的不用：大陸保持真實的形狀，等高線可以超出海岸 */
export function isletPath(points: MapPoint[], count: number): string {
  const u = unit(count);
  return points
    .filter((p) => !onGround(p, u))
    .map((p) => {
      const shore = COMPASS.map(([dx, dy], i): Pair => {
        const r = (0.85 + hash01(p.slug, i + 10) * 0.3) * u;
        return [p.x + dx * 42 * r, p.y + 2 * u + dy * 38 * r];
      });
      // 以每段的中點為端點、原本的點為控制點，輪廓才會圓滑
      const mid = (i: number) => {
        const [a, b] = [shore[i % shore.length], shore[(i + 1) % shore.length]];
        return `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`;
      };
      return `M${mid(shore.length - 1)}${shore.map(([x, y], i) => `Q${x.toFixed(1)} ${y.toFixed(1)} ${mid(i)}`).join("")}Z`;
    })
    .join("");
}

const line = (text: string) => `M${text.replaceAll(" ", "L").replaceAll(",", " ")}`;
/** 大陸的輪廓 */
export const LAND_PATH = LAND.map((ring) => `${line(ring)}Z`).join("");
export const GLOBE_PATH = `${line(GLOBE)}Z`;
export const linePath = (lines: string[]) => lines.map(line).join("");

// ---------------------------------------------------------------------------
// 等高線
// ---------------------------------------------------------------------------

/** 一格多大、山有多寬（px）。程度 1 的圈半徑約 21px，四級最外圈約 36px */
const CELL = 5;
const SIGMA = 17;
/** 網格比地圖大一圈，靠邊的山不會被切平 */
const PAD = 50;
/** 第 n 圈代表程度 n：門檻取在 n 的下緣，剛好 n 級的山會有 n 圈 */
export const CONTOUR_LEVELS = [1, 2, 3, 4] as const;
const threshold = (level: number) => level - 0.55;

interface Grid {
  cols: number;
  rows: number;
  /** 一格是多少地圖單位 */
  cell: number;
}

/** 一座山對網格的影響，只存山附近的範圍；位置不變時可以重複使用，動畫每一格只要重算高度 */
export interface Kernel {
  grid: Grid;
  top: number;
  left: number;
  width: number;
  height: number;
  values: Float32Array;
}

/** 超過這個距離（以 SIGMA 計）的影響小到畫不出線 */
const REACH = 3.4;

/** count 是地圖上的技能數：地圖因為技能多而放大時，山在畫面上維持原本的大小 */
export function buildKernel(point: { x: number; y: number }, count = 1): Kernel {
  const cell = CELL * unit(count);
  const grid = { cols: Math.ceil((WORLD_WIDTH + 2 * PAD) / cell), rows: Math.ceil((WORLD_HEIGHT + 2 * PAD) / cell), cell };
  const col = (point.x + PAD) / cell;
  const row = (point.y + PAD) / cell;
  const sigma = SIGMA / CELL;
  const left = Math.max(0, Math.floor(col - REACH * sigma));
  const right = Math.min(grid.cols, Math.ceil(col + REACH * sigma));
  const top = Math.max(0, Math.floor(row - REACH * sigma));
  const bottom = Math.min(grid.rows, Math.ceil(row + REACH * sigma));
  const width = right - left + 1;
  const height = bottom - top + 1;
  const values = new Float32Array(width * height);
  // 每座山的輪廓各有一點不規則，像手繪的等高線（和品牌圖示同一種線）
  const phase = (point.x * 0.0073 + point.y * 0.0253) * Math.PI;
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const dx = (left + c - col) / sigma;
      const dy = (top + r - row) / sigma;
      const angle = Math.atan2(dy, dx);
      const wobble = 1 + 0.13 * Math.sin(2 * angle + phase) + 0.07 * Math.sin(3 * angle - phase * 1.7);
      values[r * width + c] = Math.exp((-(dx * dx + dy * dy) * wobble * wobble) / 2);
    }
  }
  return { grid, top, left, width, height, values };
}

/** 疊出高度。用 4 次方平均而不是相加：山腳會連起來，但山頂的圈數不會因為隔壁也高就多一圈 */
function heightField(kernels: Kernel[], levels: number[], grid: Grid): Float32Array {
  const W = grid.cols + 1;
  const field = new Float32Array(W * (grid.rows + 1));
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
  return field;
}

/** 每個格子的 16 種情況要連哪兩條邊（0 上、1 右、2 下、3 左） */
const SEGMENTS: [number, number][][] = [
  [], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[0, 3], [2, 1]], [[0, 2]], [[0, 3]],
  [[0, 3]], [[0, 2]], [[0, 1], [3, 2]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], [],
];

/** marching squares：把高度等於 t 的位置連成封閉的線，輸出 SVG path（地圖單位） */
function contourPath(field: Float32Array, grid: Grid, t: number): string {
  const { cols, rows, cell } = grid;
  const W = cols + 1;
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
      points.set(key, vertical ? [c * cell - PAD, (r + f) * cell - PAD] : [(c + f) * cell - PAD, r * cell - PAD]);
    }
    return key;
  };
  const link = (a: number, b: number) => {
    const list = links.get(a);
    if (list) list.push(b);
    else links.set(a, [b]);
  };

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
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
  if (!kernels.length || levels.every((level) => level <= 0)) return CONTOUR_LEVELS.map(() => "");
  const field = heightField(kernels, levels, kernels[0].grid);
  return CONTOUR_LEVELS.map((level) => contourPath(field, kernels[0].grid, threshold(level)));
}

/** 還沒評估的技能：虛線的一圈。製圖上，虛線等高線就是「還沒實測」 */
export function surveyPath(kernels: Kernel[], unassessed: boolean[]): string {
  return contourPaths(
    kernels,
    unassessed.map((v) => (v ? 1 : 0)),
  )[0];
}
