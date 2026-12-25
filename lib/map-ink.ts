// 冒險地圖的手繪墨線：依世界存檔裡的海岸、湖、河、地點與地形算出山、海岸、樹、房子。
// 只讀 renderedMap 的座標，不改存檔；同一份資料每次算出來都一樣（亂數種子取自海岸線）。
// 這裡只算向量路徑（不碰 DOM），畫成圖和快取在 components/map/map-ink-art.tsx。
import type { MapGenerationOutput } from "./map-engine";
import { INK_STAMPS } from "./map-ink-stamps";

export type InkTone = "land" | "ink" | "hatch" | "faint" | "paper";
export type InkLayer = { tone: InkTone; d: string };
export type InkBounds = { left: number; top: number; right: number; bottom: number };
/** 一張手繪圖章：(x, y) 是腳下中間，scale 是圖章一格等於幾個世界單位 */
export type StampSpot = { name: string; x: number; y: number; scale: number; /** 疊放順序，沒寫就照 y */ z?: number };
/** layers 先畫（海岸、河、平地），stamps 再照順序蓋上去（小島、山、樹、房子） */
export type InkScene = { width: number; height: number; layers: InkLayer[]; stamps: StampSpot[] };
export type Geography = "mountainous" | "plains" | "canyon";

type Pt = [number, number];

const CELL = 2;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function makeRandom(seed: number) {
  let s = seed | 0 || 1;
  return () => {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 平滑雜訊，回傳 -1～1 */
function makeNoise(seed: number) {
  const at = (x: number, y: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
  };
  return (x: number, y: number) => {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/** "M x y L x y … Z M …" → 一條條折線 */
export function parsePolylines(d: string): Pt[][] {
  return (d || "").split("M").map(part => {
    const n = part.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g);
    const pts: Pt[] = [];
    if (n) for (let i = 0; i + 1 < n.length; i += 2) pts.push([+n[i], +n[i + 1]]);
    return pts;
  }).filter(p => p.length > 1);
}

function chaikin(pts: Pt[], times: number): Pt[] {
  let p = pts;
  for (let k = 0; k < times; k++) {
    if (p.length < 3) return p;
    const q: Pt[] = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, ay] = p[i], [bx, by] = p[i + 1];
      q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

const f1 = (n: number) => (Math.round(n * 10) / 10).toString();

/** 路線：原本是格子折線，改成手繪的彎路（頭尾不動，仍接在地點上） */
export function handDrawnRoute(d: string): string {
  const pts = parsePolylines(d)[0];
  if (!pts) return "";
  const noise = makeNoise(hashText(d));
  const out = chaikin(pts, 3).map(([x, y], i, all): Pt => {
    const edge = Math.min(i, all.length - 1 - i);
    const amp = Math.min(1, edge / 6) * 5;
    return [x + noise(x / 26, y / 26) * amp, y + noise(x / 26 + 50, y / 26) * amp];
  });
  return "M" + out.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L");
}

/** 一筆：中間粗、兩頭收細的墨線（用填滿的細長形狀畫，不是等寬線） */
function brush(pts: Pt[], width: number, taper: number, wobble: (i: number) => number): string {
  const n = pts.length;
  if (n < 2) return "";
  const a: string[] = [], b: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[Math.max(0, i - 1)], q = pts[Math.min(n - 1, i + 1)];
    const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy) || 1;
    const t = i / (n - 1);
    const thin = taper > 0 ? Math.min(1, 0.18 + t / taper, 0.12 + (1 - t) / taper) : 1;
    const w = width * thin * wobble(i) * 0.5;
    a.push(`${f1(pts[i][0] - dy / len * w)} ${f1(pts[i][1] + dx / len * w)}`);
    b.push(`${f1(pts[i][0] + dy / len * w)} ${f1(pts[i][1] - dx / len * w)}`);
  }
  return `M${a.join("L")}L${b.reverse().join("L")}Z`;
}

type Grid = { w: number; h: number };

function fillPolygons(g: Grid, polys: Pt[][], out: Uint8Array, value: number) {
  const rows: number[][] = Array.from({ length: g.h }, () => []);
  for (const poly of polys) for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
    const [x1, y1] = poly[k], [x2, y2] = poly[i];
    const from = Math.max(0, Math.ceil(Math.min(y1, y2) / CELL - 0.5)), to = Math.min(g.h, Math.ceil(Math.max(y1, y2) / CELL - 0.5));
    for (let j = from; j < to; j++) rows[j].push(x1 + ((j + 0.5) * CELL - y1) / (y2 - y1) * (x2 - x1));
  }
  rows.forEach((xs, j) => {
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil(xs[i] / CELL - 0.5)), to = Math.min(g.w - 1, Math.floor(xs[i + 1] / CELL - 0.5));
      for (let x = from; x <= to; x++) out[j * g.w + x] = value;
    }
  });
}

/** 到最近「起點格」的距離（世界單位） */
function distanceFrom(g: Grid, isSource: (i: number) => boolean): Float32Array {
  const d = new Float32Array(g.w * g.h).fill(1e6);
  for (let i = 0; i < d.length; i++) if (isSource(i)) d[i] = 0;
  const D = CELL, E = CELL * Math.SQRT2;
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const i = y * g.w + x; let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + D);
    if (y > 0) { v = Math.min(v, d[i - g.w] + D); if (x > 0) v = Math.min(v, d[i - g.w - 1] + E); if (x < g.w - 1) v = Math.min(v, d[i - g.w + 1] + E); }
    d[i] = v;
  }
  for (let y = g.h - 1; y >= 0; y--) for (let x = g.w - 1; x >= 0; x--) {
    const i = y * g.w + x; let v = d[i];
    if (x < g.w - 1) v = Math.min(v, d[i + 1] + D);
    if (y < g.h - 1) { v = Math.min(v, d[i + g.w] + D); if (x > 0) v = Math.min(v, d[i + g.w - 1] + E); if (x < g.w - 1) v = Math.min(v, d[i + g.w + 1] + E); }
    d[i] = v;
  }
  return d;
}

function signedDistance(g: Grid, mask: Uint8Array): Float32Array {
  const inside = distanceFrom(g, i => !mask[i]), outside = distanceFrom(g, i => !!mask[i]);
  for (let i = 0; i < inside.length; i++) inside[i] = mask[i] ? inside[i] - CELL / 2 : CELL / 2 - outside[i];
  return inside;
}

function blur(g: Grid, src: Float32Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= g.w || Y >= g.h) continue;
      const w = dx && dy ? 1 : dx || dy ? 2 : 4;
      sum += src[Y * g.w + X] * w; n += w;
    }
    out[y * g.w + x] = sum / n;
  }
  return out;
}

type Line = { pts: Pt[]; closed: boolean };

/** 等值線，串成連續折線 */
function contour(g: Grid, field: Float32Array, level: number): Line[] {
  const next = new Map<number, number>(), pos = new Map<number, Pt>(), prev = new Set<number>();
  // 邊的編號：水平邊 2*i、垂直邊 2*i+1
  const point = (edge: number) => {
    if (pos.has(edge)) return;
    const i = edge >> 1, x = i % g.w, y = (i / g.w) | 0;
    const a = field[i], b = edge & 1 ? field[i + g.w] : field[i + 1];
    const t = clamp((level - a) / (b - a || 1e-6), 0, 1);
    pos.set(edge, edge & 1 ? [(x + 0.5) * CELL, (y + 0.5 + t) * CELL] : [(x + 0.5 + t) * CELL, (y + 0.5) * CELL]);
  };
  const link = (a: number, b: number) => { point(a); point(b); next.set(a, b); prev.add(b); };
  for (let y = 0; y < g.h - 1; y++) for (let x = 0; x < g.w - 1; x++) {
    const i = y * g.w + x;
    const code = (field[i] > level ? 1 : 0) | (field[i + 1] > level ? 2 : 0) | (field[i + g.w + 1] > level ? 4 : 0) | (field[i + g.w] > level ? 8 : 0);
    if (code === 0 || code === 15) continue;
    const T = 2 * i, B = 2 * (i + g.w), L = 2 * i + 1, R = 2 * (i + 1) + 1;
    if (code === 1) link(L, T); else if (code === 2) link(T, R); else if (code === 3) link(L, R); else if (code === 4) link(R, B);
    else if (code === 5) { link(L, T); link(R, B); } else if (code === 6) link(T, B); else if (code === 7) link(L, B);
    else if (code === 8) link(B, L); else if (code === 9) link(B, T); else if (code === 10) { link(T, R); link(B, L); }
    else if (code === 11) link(B, R); else if (code === 12) link(R, L); else if (code === 13) link(R, T); else if (code === 14) link(T, L);
  }
  const lines: Line[] = [];
  const walk = (start: number): Line => {
    const pts: Pt[] = [];
    let at = start;
    while (next.has(at)) {
      pts.push(pos.get(at)!);
      const to = next.get(at)!;
      next.delete(at);
      at = to;
      if (at === start) return { pts, closed: true };
    }
    pts.push(pos.get(at)!);
    return { pts, closed: false };
  };
  const edges = Array.from(next.keys());
  for (const e of edges) if (!prev.has(e) && next.has(e)) lines.push(walk(e));
  for (const e of edges) if (next.has(e)) lines.push(walk(e));
  return lines.filter(l => l.pts.length > 3);
}

const lineLength = (pts: Pt[]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/** 陸地範圍（取景用），不必先畫整張圖 */
export function landBounds(map: MapGenerationOutput): InkBounds {
  const b = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const poly of parsePolylines(map.outerContourPath)) for (const [x, y] of poly) {
    b.left = Math.min(b.left, x); b.right = Math.max(b.right, x);
    b.top = Math.min(b.top, y); b.bottom = Math.max(b.bottom, y);
  }
  return Number.isFinite(b.left) ? b : { left: 0, top: 0, right: map.gridWidth * map.scale, bottom: map.gridHeight * map.scale };
}

/**
 * 走過的路：照到訪順序，每到一個新地點，接回最近一次到過、而且有路相通的地方。
 * 路線和地點在存檔裡沒有對應編號，用頭尾座標對回來。
 */
export function travelledRoutes(map: MapGenerationOutput, visited: string[]): string[] {
  const place = new Map<string, Pt>();
  map.l1Nodes.forEach(n => place.set(n.id, [n.x, n.y]));
  map.l2Nodes.forEach((n, i) => place.set(`l2_${i}`, [n.x, n.y]));
  map.l3Nodes.forEach((n, i) => place.set(`l3_${i}`, [n.x, n.y]));
  const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const linked = new Set((map.edges ?? []).map(([a, b]) => pair(a, b)));
  const ends = new Map<string, string>();
  const spot = (p: Pt) => `${Math.round(p[0])},${Math.round(p[1])}`;
  for (const r of [...map.branchL3Routes, ...map.branchL2Routes, ...map.trunkRoutes]) {
    const line = parsePolylines(r.path)[0];
    if (line) ends.set(pair(spot(line[0]), spot(line[line.length - 1])), r.path);
  }
  const out: string[] = [];
  visited.forEach((id, i) => {
    for (let k = i - 1; k >= 0; k--) {
      if (!linked.has(pair(id, visited[k]))) continue;
      const a = place.get(id), b = place.get(visited[k]);
      const d = a && b && ends.get(pair(spot(a), spot(b)));
      if (d) out.push(d);
      break;
    }
  });
  return out;
}

export function drawInkScene(map: MapGenerationOutput, geography: (Geography | undefined)[]): InkScene {
  const width = map.gridWidth * map.scale, height = map.gridHeight * map.scale;
  const g: Grid = { w: Math.round(width / CELL), h: Math.round(height / CELL) };
  const size = g.w * g.h;
  const seed = hashText(map.outerContourPath + map.l1Nodes.map(n => `${n.x},${n.y}`).join(";"));
  const rnd = makeRandom(seed), noise = makeNoise(seed);
  const range = (a: number, b: number) => a + rnd() * (b - a);
  const at = (x: number, y: number) => clamp(Math.floor(y / CELL), 0, g.h - 1) * g.w + clamp(Math.floor(x / CELL), 0, g.w - 1);

  // 圖章在大廳剛好跟原畫一樣大：整塊陸地入鏡時，一格約 0.224px
  const shape0 = landBounds(map);
  const unit = 0.2236 / Math.min(414 / Math.max(1, shape0.right - shape0.left), 415 / Math.max(1, shape0.bottom - shape0.top));

  // ── 海岸：存檔的外框加上手繪的曲折，地點四周一定留在陸地上 ──
  const nodes = [...map.l1Nodes, ...map.l2Nodes, ...map.l3Nodes];
  const base = new Uint8Array(size);
  const outer = parsePolylines(map.outerContourPath);
  fillPolygons(g, outer, base, 1);
  const baseDist = blur(g, signedDistance(g, base));
  const nodeMask = new Uint8Array(size);
  for (const n of nodes) nodeMask[at(n.x, n.y)] = 1;
  const nodeDist = distanceFrom(g, i => !!nodeMask[i]);
  // 外海小島：在離岸夠遠的地方挑位子，圖是現成的
  const isleSpots: StampSpot[] = [];
  for (const name of ["isleS", "isleN", "isleE", "isleW", "isleT", "isleF", "isleH", "isleB", "isleG", "isleA", "isleD", "isleC"]) {
    const [, , w, h] = INK_STAMPS[name].at, reach = Math.hypot(w, h) / 2 * unit;
    let best: StampSpot | null = null, top = Infinity;
    for (let k = 0; k < 160; k++) {
      const x = range(reach, width - reach), y = range(reach, height - reach), sea = -baseDist[at(x, y)];
      if (sea < reach * 0.92 + 34 || isleSpots.some(o => Math.hypot(o.x - x, o.y - y) < reach + Math.hypot(INK_STAMPS[o.name].at[2], INK_STAMPS[o.name].at[3]) / 2 * unit + 16)) continue;
      const far = sea + rnd() * 90;
      if (far < top) { top = far; best = { name, x, y: y + h / 2 * unit, scale: unit }; }
    }
    if (best) isleSpots.push(best);
  }
  const land = new Uint8Array(size);
  for (let y = 3; y < g.h - 3; y++) for (let x = 3; x < g.w - 3; x++) {
    const i = y * g.w + x, wx = (x + 0.5) * CELL, wy = (y + 0.5) * CELL;
    const rough = noise(wx / 66, wy / 66) * 38 + noise(wx / 29, wy / 29) * 21 + noise(wx / 12, wy / 12) * 11;
    let v = baseDist[i] + rough - 2;
    if (Math.max(v, 15 - nodeDist[i] * 0.8) > 0) land[i] = 1;
  }
  const lakeMask = new Uint8Array(size);
  for (const lake of map.lakes) fillPolygons(g, parsePolylines(lake.path), lakeMask, 1);
  const coast = blur(g, blur(g, signedDistance(g, land)));
  const lakeSigned = map.lakes.length ? blur(g, signedDistance(g, lakeMask)) : null;

  // ── 離路、河、湖多遠：山會讓開 ──
  const trace = (d: string, mask: Uint8Array) => {
    for (const line of parsePolylines(d)) for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], [bx, by] = line[i], steps = Math.ceil(Math.hypot(bx - ax, by - ay) / CELL) || 1;
      for (let s = 0; s <= steps; s++) mask[at(ax + (bx - ax) * s / steps, ay + (by - ay) * s / steps)] = 1;
    }
  };
  const routeMask = new Uint8Array(size), riverMask = new Uint8Array(size);
  for (const r of [...map.trunkRoutes, ...map.branchL2Routes]) trace(handDrawnRoute(r.path), routeMask);
  const riverLines = map.rivers.map(r => handDrawnRoute(r.path));
  riverLines.forEach(d => trace(d, riverMask));
  const routeDist = distanceFrom(g, i => !!routeMask[i]);
  // 山只讓開主要道路和大地點；小地點可以在山腳、山腰上
  const trunkMask = new Uint8Array(size), townMask = new Uint8Array(size);
  for (const r of map.trunkRoutes) trace(handDrawnRoute(r.path), trunkMask);
  for (const n of map.l1Nodes) townMask[at(n.x, n.y)] = 1;
  const placeMask = new Uint8Array(size);
  for (const n of map.l2Nodes) placeMask[at(n.x, n.y)] = 1;
  const placeDist = distanceFrom(g, i => !!placeMask[i]);
  const trunkDist = distanceFrom(g, i => !!trunkMask[i]), townDist = distanceFrom(g, i => !!townMask[i]);
  const riverDist = distanceFrom(g, i => !!riverMask[i] || !!lakeMask[i]);

  // 大地點右上留一塊空地寫地名，字才不會壓在山和樹上
  const nameRoom = new Uint8Array(size);
  for (const n of map.l1Nodes) {
    const long = 26 + Math.min(6, n.nameCn.length) * 27;
    for (let y = n.y - 34; y <= n.y + 8; y += CELL) for (let x = n.x + 2; x <= n.x + long + 12; x += CELL) nameRoom[at(x, y)] = 1;
  }

  const region = new Uint8Array(size);
  map.regionPaths.forEach((r, i) => fillPolygons(g, parsePolylines(r.path), region, i + 1));
  const kindAt = (i: number): Geography => geography[region[i] - 1] ?? "canyon";

  const out = { ink: [] as string[], hatch: [] as string[], faint: [] as string[] };
  let strokeId = 0;
  const wob = (k: number) => (i: number) => 0.66 + 0.7 * Math.abs(noise(i / 5 + k * 17.3, k * 3.1));

  // ── 山脈：手繪的山一座疊一座，擠成連在一起的一大片；前面的蓋住後面的 ──
  const stamps: StampSpot[] = [];
  const cover = new Uint8Array(size); // 被山擋住的格子
  type Body = [number, number, boolean][];
  const bodies = new Map<string, Body>();
  /** 山身裡的取樣點（相對山腳中央）；第三個值是不是下緣 */
  const bodyOf = (name: string): Body => {
    let list = bodies.get(name);
    if (!list) {
      const { at: [, , w, h], shape } = INK_STAMPS[name], n = shape.length / 4;
      list = [];
      for (let i = 0; i < n; i += 2) {
        const x = shape[i * 2], roof = shape[i * 2 + 1], floor = shape[(2 * n - 1 - i) * 2 + 1], rows = Math.max(1, Math.round((floor - roof) / 18));
        for (let r = 0; r <= rows; r++) list.push([x - w / 2, roof + (floor - roof) * r / rows - h, r === rows]);
      }
      bodies.set(name, list);
    }
    return list;
  };
  const hills: StampSpot[] = [];
  const near = (a: StampSpot, b: StampSpot) => {
    const [, , aw, ah] = INK_STAMPS[a.name].at, [, , bw, bh] = INK_STAMPS[b.name].at;
    return Math.abs(a.x - b.x) < (aw * a.scale + bw * b.scale) / 2 && a.y - ah * a.scale < b.y && b.y - bh * b.scale < a.y;
  };
  /** b 的身體有幾成在 a 裡面；high 只看 b 的上半 */
  const overlap = (a: StampSpot, b: StampSpot, high = false) => {
    const { at: [, , w, h], shape } = INK_STAMPS[a.name], n = shape.length / 4, tall = INK_STAMPS[b.name].at[3];
    let hit = 0, all = 0;
    for (const [px, py] of bodyOf(b.name)) {
      if (high && py > -tall * 0.55) continue;
      all++;
      const x = (b.x + px * b.scale - a.x) / a.scale + w / 2, y = (b.y + py * b.scale - a.y) / a.scale + h;
      const i = Math.round((x - shape[0]) / 8);
      if (i >= 0 && i < n && y > shape[i * 2 + 1] && y < shape[(2 * n - 1 - i) * 2 + 1]) hit++;
    }
    return all ? hit / all : 0;
  };
  const passes: [string[], number, number][] = [
    [["massA", "north", "massB", "ridge"], 6, 1],
    [["peakE", "peakM", "lone", "massC", "ridge"], 12, 0.95],
    [["lone", "shoulder", "twin", "massC", "peakE", "peakM"], 16, 0.82],
    [["twin", "shoulder", "east", "small", "sketch"], 30, 0.88],
    [["lone", "peakE", "east", "twin", "massC", "shoulder"], 26, 0.72],
  ];
  passes.forEach(([names, count, size0], pass) => {
    for (let done = 0, miss = 0; done < count && miss < 3;) {
      let best: StampSpot | null = null, top = -Infinity;
      for (let k = 0; k < 900; k++) {
        const name = names[Math.floor(rnd() * names.length)], scale = unit * size0 * range(0.84, 1.08);
        const spot = { name, x: range(10, width - 10), y: range(40, height - 6), scale };
        const kind = kindAt(at(spot.x, spot.y - 20));
        if (kind === "plains" && pass < 2 && rnd() < 0.45) continue;
        const pts = bodyOf(name);
        let bad = false, wet = 0, touch = 0;
        for (const [px, py, low] of pts) {
          const wx = spot.x + px * scale, wy = spot.y + py * scale;
          if (wx < 8 || wy < 8 || wx > width - 8 || wy > height - 8) { bad = true; break; }
          const q = at(wx, wy);
          // 路和小地點可以從山腳經過，不能壓在山身上
          const high = py < -INK_STAMPS[name].at[3] * 0.42;
          if (townDist[q] < 14 || riverDist[q] < 3 || coast[q] < (low ? 2 : -13) || (high && (nameRoom[q] || placeDist[q] < 7 || trunkDist[q] < 3))) { bad = true; break; }
          if (coast[q] < 0) wet++;
          if (cover[q]) touch++;
        }
        if (bad || wet > pts.length * 0.16) continue;
        let clash = false, twinDist = 1;
        for (const h of hills) {
          const [, , hw] = INK_STAMPS[h.name].at;
          if (h.name === name) twinDist = Math.min(twinDist, Math.hypot(h.x - spot.x, (h.y - spot.y) * 1.3) / (hw * unit * 1.7));
          if (!near(h, spot)) continue;
          const front = h.y > spot.y ? h : spot, back = front === h ? spot : h;
          // 山頂要露出來，前後要錯開
          if (overlap(front, back, true) > 0.06 || overlap(front, back) > 0.3 || (overlap(front, back) > 0.03 && front.y - back.y < 16 / unit * 0.3)) { clash = true; break; }
        }
        if (clash || twinDist < 0.42) continue;
        const share = Math.min(0.2, touch / pts.length);
        const score = (hills.length ? share * 11 : coast[at(spot.x, spot.y - 20)] / 60) + (kind === "mountainous" ? 0.7 : kind === "canyon" ? 0.35 : 0) + twinDist * 0.5 + pts.length / 260 + rnd() * 0.3;
        if (score > top) { top = score; best = spot; }
      }
      if (!best || (hills.length > 2 && top < 0.7)) { miss++; continue; }
      done++;
      hills.push(best);
      const { at: [, , w, h], shape } = INK_STAMPS[best.name], poly: Pt[] = [], b = best;
      for (let i = 0; i < shape.length; i += 2) poly.push([b.x + (shape[i] - w / 2) * b.scale, b.y + (shape[i + 1] - h) * b.scale]);
      fillPolygons(g, [poly], cover, 1);
    }
  });
  stamps.push(...hills);

  // 平地上零星的短筆觸
  for (let k = 0; k < 900; k++) {
    const x = range(20, width - 20), y = range(20, height - 20), i = at(x, y);
    if (!land[i] || coast[i] < 9 || nodeDist[i] < 18 || cover[i] || lakeMask[i]) continue;
    const s = y, w = range(5, 15);
    out.faint.push(brush([[x, s], [x + w * 0.4, s - range(0.4, 2)], [x + w * 0.7, s - range(-0.6, 1)], [x + w, s + range(0, 1.6)]], 0.9, 0.5, wob(++strokeId)));
  }

  // 海岸線：粗的一條，外面跟著斷斷續續的水紋；被山擋住的地方不畫
  const seen = ([x, y]: Pt) => !cover[at(x, y)];
  const strokeLoop = (tone: keyof typeof out, line: Line, w: number, broken: number, shake: number) => {
    const pts = chaikin(line.closed ? [...line.pts, line.pts[0]] : line.pts, 1);
    const key = ++strokeId * 7.7;
    let run: Pt[] = [];
    const flush = () => { if (run.length > 4) out[tone].push(brush(run, w, broken ? 0.3 : 0.03, wob(++strokeId))); run = []; };
    pts.forEach((p, i) => {
      if (!seen(p) || (broken > 0 && noise(i / 13 + key, key) > 1 - broken * 2)) { flush(); return; }
      run.push([p[0] + noise(p[0] / 6, p[1] / 6) * shake, p[1] + noise(p[0] / 6 + 40, p[1] / 6) * shake]);
    });
    flush();
  };
  for (const line of contour(g, coast, 0)) if (lineLength(line.pts) > 14) strokeLoop("ink", line, 2.1, 0, 2.2);
  for (const line of contour(g, coast, 5.5)) if (lineLength(line.pts) > 40) strokeLoop("hatch", line, 1, 0.42, 1);
  for (const line of contour(g, coast, -6)) strokeLoop("hatch", line, 1.3, 0.3, 1);
  for (const line of contour(g, coast, -11.5)) strokeLoop("faint", line, 0.9, 0.62, 1);
  // 岸邊往內的短影線
  for (const line of contour(g, coast, 2.5)) line.pts.forEach((p, i) => {
    if (!seen(p) || noise(p[0] / 24, p[1] / 24) < -0.42) return;
    const j = at(p[0], p[1]);
    if (j < g.w || j > size - g.w) return;
    const nx = coast[j + 1] - coast[j - 1], ny = coast[j + g.w] - coast[j - g.w], m = Math.hypot(nx, ny) || 1;
    // 左岸受光，排線疏一點
    if (rnd() < (nx / m > 0.4 ? 0.95 : 0.84)) return;
    const l = range(3.5, 10.5);
    out[rnd() < 0.55 ? "hatch" : "faint"].push(brush([p, [p[0] + nx / m * l * 0.5, p[1] + ny / m * l * 0.5 + 0.4], [p[0] + nx / m * l, p[1] + ny / m * l + 1]], 0.85, 0.5, wob(++strokeId)));
  });
  // 海面的小水紋
  for (let k = 0; k < 90; k++) {
    const x = range(20, width - 30), y = range(20, height - 20), c = coast[at(x, y)];
    if (c > -16 || c < -46) continue;
    const w = range(6, 16);
    out.faint.push(brush([[x, y], [x + w * 0.35, y - 1.3], [x + w * 0.7, y + 0.5], [x + w, y - 0.6]], 0.85, 0.5, wob(++strokeId)));
  }

  // 河與湖
  for (const d of riverLines) {
    const line = parsePolylines(d)[0];
    if (!line) continue;
    const run = chaikin(line, 1).filter(p => land[at(p[0], p[1])] && !lakeMask[at(p[0], p[1])]);
    for (const side of [-1, 1]) out.hatch.push(brush(run.map(([x, y], i): Pt => { const w = 1 + i / run.length * 1.4; return [x + side * w, y + side * w * 0.5]; }), 1, 0.05, wob(++strokeId)));
  }
  if (lakeSigned) {
    for (const line of contour(g, lakeSigned, 0)) strokeLoop("ink", line, 2, 0, 0.8);
    for (const line of contour(g, lakeSigned, 4)) strokeLoop("faint", line, 0.9, 0.3, 0.7);
    for (let y = 10; y < height - 10; y += 6) for (let x = 10; x < width - 10; x += 15) {
      const px = x + range(-5, 5), py = y + range(-1.5, 1.5);
      if (lakeSigned[at(px, py)] < 8 || lakeSigned[at(px + 9, py)] < 7) continue;
      out.faint.push(brush([[px, py], [px + 4, py - 0.8], [px + 9, py]], 0.8, 0.5, wob(++strokeId)));
    }
  }

  // ── 聚落：每個大地點旁邊一小群房子 ──
  map.l1Nodes.forEach((n, turn) => {
    const name = turn === 0 ? "town" : ["house", "cabin", "shed"][turn % 3], half = INK_STAMPS[name].at[2] / 2 * unit;
    for (const [dx, dy] of [[-half - 10, 2], [-half - 8, -14], [-half - 8, 16], [-half - 26, -4], [-half * 0.4, 34], [-half * 0.4, -26]]) {
      const x = n.x + dx, y = n.y + dy, i = at(x, y);
      if (!land[i] || coast[i] < 3 || lakeMask[i] || routeDist[i] < 5 || nodes.some(o => o !== n && Math.abs(o.x - x) < half + 6 && Math.abs(o.y - y) < 18)) continue;
      stamps.push({ name, x, y, scale: unit });
      // 樹不要長進村子裡
      for (let v = y - 26; v <= y + 6; v += CELL) for (let u = x - half - 4; u <= x + half + 4; u += CELL) nameRoom[at(u, v)] = 1;
      break;
    }
  });

  // ── 樹林：順著山腳一叢一叢 ──
  const woods: StampSpot[] = [];
  const woodNames = Object.keys(INK_STAMPS).filter(n => INK_STAMPS[n].kind === "wood");
  for (let miss = 0; miss < 3 && woods.length < 36;) {
    let best: StampSpot | null = null, top = -1;
    for (let k = 0; k < 260; k++) {
      const name = woodNames[Math.floor(rnd() * woodNames.length)], scale = unit * range(0.92, 1.1);
      const spot: StampSpot = { name, x: range(20, width - 20), y: range(30, height - 10), scale };
      const [, , sw] = INK_STAMPS[name].at;
      if (woods.some(o => Math.hypot(o.x - spot.x, (o.y - spot.y) * 1.6) < (sw + INK_STAMPS[o.name].at[2]) / 2 * unit * (o.name === name ? 2.4 : 0.8))) continue;
      const pts = bodyOf(name);
      let onHill = 0, bad = false;
      for (const [px, py, low] of pts) {
        const q = at(spot.x + px * scale, spot.y + py * scale);
        if (coast[q] < (low ? 6 : 1) || !land[q] || nameRoom[q] || nodeDist[q] < 11 || trunkDist[q] < 5 || riverDist[q] < 4) { bad = true; break; }
        if (cover[q]) onHill++;
      }
      const share = onHill / pts.length;
      if (bad || share > 0.95) continue;
      // 長在山腳和緩坡上，不蓋到任何一座山的上半
      const under = share > 0 ? hills.filter(h => near(h, spot)) : [];
      if (under.some(h => overlap(spot, h, true) > 0.14)) continue;
      spot.z = Math.max(spot.y, ...under.map(h => h.y + 1));
      const foot = share > 0.04 ? 1 + Math.min(share, 0.4) : 0.35 + (kindAt(at(spot.x, spot.y)) === "plains" ? 0.35 : 0);
      const score = foot + sw / 900 + rnd() * 0.25;
      if (score > top) { top = score; best = spot; }
    }
    if (!best || top < 0.6) { miss++; continue; }
    woods.push(best);
  }
  stamps.push(...woods);

  stamps.sort((a, b) => (a.z ?? a.y) - (b.z ?? b.y));

  return {
    width, height,
    layers: [
      { tone: "land", d: contour(g, coast, 0).map(l => `M${l.pts.map(p => `${f1(p[0])} ${f1(p[1])}`).join("L")}Z`).join("") },
      { tone: "faint", d: out.faint.join("") }, { tone: "hatch", d: out.hatch.join("") }, { tone: "ink", d: out.ink.join("") },
    ],
    stamps: [...isleSpots, ...stamps],
  };
}

/** 一間小屋：正面、斜屋頂；tower 是尖塔。(x, y) 是屋腳中間 */
export function house(x: number, y: number, s: number, tower = false): InkLayer[] {
  const line = (pts: Pt[], w = 0.95) => brush(pts, w, 0, () => 1);
  const area = (pts: Pt[]) => `M${pts.map(p => `${f1(p[0])} ${f1(p[1])}`).join("L")}Z`;
  let shade = "";
  if (tower) {
    const w = s * 0.32, h = s * 1.35;
    const body: Pt[] = [[x - w, y], [x - w, y - h], [x, y - h - s * 1.15], [x + w, y - h], [x + w, y]];
    for (let k = 0; k < 4; k++) shade += line([[x + w * 0.2, y - h * k / 4], [x + w, y - h * k / 4 - 1]], 0.6);
    return [{ tone: "paper", d: area(body) }, { tone: "ink", d: line([...body, body[0]]) + line([[x - w * 1.3, y - h], [x + w * 1.3, y - h]]) + shade }];
  }
  const w = s * 0.55, h = s * 0.5, d = s * 0.55, r = s * 0.5;
  const A: Pt = [x - w, y], B: Pt = [x, y + 1], C: Pt = [x + d, y - 1], D: Pt = [x - w, y - h], E: Pt = [x, y - h + 1], F: Pt = [x + d, y - h - 1];
  const G: Pt = [x - w * 0.5, y - h - r], H: Pt = [x + d * 0.62, y - h - r - 1];
  const outline = [A, B, C, F, H, G, D];
  for (let k = 1; k < 5; k++) shade += line([[G[0] + (H[0] - G[0]) * k / 5, G[1] + (H[1] - G[1]) * k / 5], [E[0] + (F[0] - E[0]) * k / 5, E[1] + (F[1] - E[1]) * k / 5]], 0.55);
  shade += line([[x + d * 0.35, y - h * 0.6], [x + d * 0.35, y - 0.4]], 0.9);
  return [{ tone: "paper", d: area(outline) }, { tone: "ink", d: line([...outline, A]) + line([D, G, E, F]) + line([E, B]) + shade }];
}
