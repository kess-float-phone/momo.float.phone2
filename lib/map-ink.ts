// 冒險地圖的手繪墨線：依世界存檔裡的海岸、湖、河、地點與地形算出山、海岸、樹、房子。
// 只讀 renderedMap 的座標，不改存檔；同一份資料每次算出來都一樣（亂數種子取自海岸線）。
// 這裡只算向量路徑（不碰 DOM），畫成圖和快取在 components/map/map-ink-art.tsx。
import type { MapGenerationOutput } from "./map-engine";

export type InkTone = "ink" | "hatch" | "faint" | "tree" | "treeShade" | "paper";
export type InkLayer = { tone: InkTone; d: string };
export type InkBounds = { left: number; top: number; right: number; bottom: number };
export type InkScene = { width: number; height: number; layers: InkLayer[] };
export type Geography = "mountainous" | "plains" | "canyon";

type Pt = [number, number];

const CELL = 2;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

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

  // ── 海岸：存檔的外框加上手繪的曲折，地點四周一定留在陸地上 ──
  const nodes = [...map.l1Nodes, ...map.l2Nodes, ...map.l3Nodes];
  const base = new Uint8Array(size);
  const outer = parsePolylines(map.outerContourPath);
  fillPolygons(g, outer, base, 1);
  const baseDist = blur(g, signedDistance(g, base));
  const nodeMask = new Uint8Array(size);
  for (const n of nodes) nodeMask[at(n.x, n.y)] = 1;
  const nodeDist = distanceFrom(g, i => !!nodeMask[i]);
  // 外海小島
  const isles: { x: number; y: number; a: number; b: number; turn: number }[] = [];
  for (let tries = 0; tries < 400 && isles.length < 13; tries++) {
    const x = range(60, width - 60), y = range(50, height - 50), big = isles.length < 4;
    const a = big ? range(26, 44) : range(7, 17), sea = -baseDist[at(x, y)];
    if (sea < a + 34 || sea > 170 || isles.some(o => Math.hypot(o.x - x, o.y - y) < o.a + a + 40)) continue;
    isles.push({ x, y, a, b: a * range(0.38, 0.6), turn: range(-0.9, 0.3) });
  }
  const land = new Uint8Array(size);
  for (let y = 3; y < g.h - 3; y++) for (let x = 3; x < g.w - 3; x++) {
    const i = y * g.w + x, wx = (x + 0.5) * CELL, wy = (y + 0.5) * CELL;
    const rough = noise(wx / 66, wy / 66) * 38 + noise(wx / 29, wy / 29) * 21 + noise(wx / 12, wy / 12) * 11;
    let v = baseDist[i] + rough - 2;
    for (const o of isles) {
      const dx = wx - o.x, dy = wy - o.y;
      if (Math.abs(dx) > o.a * 2 || Math.abs(dy) > o.a * 2) continue;
      const c = Math.cos(o.turn), s = Math.sin(o.turn);
      const e = Math.hypot((dx * c + dy * s) / o.a, (dy * c - dx * s) / o.b);
      v = Math.max(v, (1 - e + noise(wx / 19 + 5, wy / 19) * 0.55 + noise(wx / 8, wy / 8) * 0.24) * o.b);
    }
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
  const trunkDist = distanceFrom(g, i => !!trunkMask[i]), townDist = distanceFrom(g, i => !!townMask[i]);
  const riverDist = distanceFrom(g, i => !!riverMask[i] || !!lakeMask[i]);

  // 大地點右上留一塊空地寫地名，字才不會壓在山和樹上
  const nameRoom = new Uint8Array(size);
  for (const n of map.l1Nodes) {
    const long = 26 + Math.min(6, n.nameCn.length) * 27;
    for (let y = n.y - 46; y <= n.y + 8; y += CELL) for (let x = n.x + 2; x <= n.x + long + 12; x += CELL) nameRoom[at(x, y)] = 1;
  }

  const region = new Uint8Array(size);
  map.regionPaths.forEach((r, i) => fillPolygons(g, parsePolylines(r.path), region, i + 1));
  const kindAt = (i: number): Geography => geography[region[i] - 1] ?? "canyon";

  const out = { ink: [] as string[], hatch: [] as string[], faint: [] as string[] };
  let strokeId = 0;
  const wob = (k: number) => (i: number) => 0.82 + 0.36 * Math.abs(noise(i / 5 + k * 17.3, k * 3.1));

  // ── 山脈：一條高低起伏的天際線，每個小峰往下伸一道山脊，山脊右邊是暗面 ──
  type Ridge = { sky: Pt[]; foot: (x: number) => number; tall: number; base: number; left: number; right: number };
  const ridges: Ridge[] = [];
  const cover = new Uint8Array(size); // 被山擋住的格子
  const scaleOf = { mountainous: 1, canyon: 0.86, plains: 0.56 };
  const lean = range(-0.24, -0.04);
  for (let k = 0; k < 9000 && ridges.length < 120; k++) {
    const early = 1 - k / 9000, x = range(30, width - 30), y = range(50, height - 20), i = at(x, y), kind = kindAt(i);
    const isle = !region[i];
    if (!land[i] || (!isle && k < 2600 && kind !== "mountainous" && rnd() > (kind === "canyon" ? 0.4 : 0.06))) continue;
    const tall = isle ? Math.min(30, coast[i] * 1.6) : range(26 + 74 * early, 50 + 108 * early) * scaleOf[kind];
    if (tall < 11 || (!isle && kind === "plains" && k < 2600 && rnd() > 0.35)) continue;
    // 幾座峰串成一脈
    const count = tall > 46 ? 2 + Math.floor(rnd() * 4) : 1 + Math.floor(rnd() * 3);
    const tops: { x: number; h: number; l: number; r: number }[] = [];
    let px = x;
    const way = rnd() < 0.5 ? -1 : 1;
    for (let c = 0, h = tall; c < count; c++) {
      tops.push({ x: px, h, l: range(0.5, 0.92), r: range(0.54, 0.95) });
      px += way * h * range(0.8, 1.5); h *= range(0.55, 0.92);
    }
    let left = Math.min(...tops.map(t => t.x - t.h / t.l)), right = Math.max(...tops.map(t => t.x + t.h / t.r));
    const slope = lean * range(0.3, 1.5), foot = (v: number) => y + (v - x) * slope;
    // 山腳只留在陸地上的那一段
    const dry = (v: number) => { const q = at(v, foot(v)); return land[q] && coast[q] > 3 && v > 14 && v < width - 14; };
    for (let v = x; v >= left; v -= 3) if (!dry(v)) { left = v + 3; break; }
    for (let v = x; v <= right; v += 3) if (!dry(v)) { right = v - 3; break; }
    if (right - left < tall * 1.1) continue;
    // 海邊被切掉太多就會變成懸崖，不要
    const rise = (v: number) => Math.max(...tops.map(t => t.h - (v < t.x ? (t.x - v) * t.l : (v - t.x) * t.r)));
    if (rise(left) > tall * 0.42 || rise(right) > tall * 0.42) continue;
    const seedX = rnd() * 500, soft = Math.min(tall * 0.55, 34);
    const sky: Pt[] = [];
    for (let v = left; v <= right; v += 2) {
      let h = 0;
      for (const t of tops) h = Math.max(h, t.h - (v < t.x ? (t.x - v) * t.l : (v - t.x) * t.r));
      const ends = smooth(0, soft, v - left) * smooth(0, soft, right - v);
      const jag = noise(v / 13 + seedX, 3) * 0.085 + noise(v / 6 + seedX, 9) * 0.045 + noise(v / 2.6 + seedX, 5) * 0.016;
      sky.push([v, foot(v) - Math.max(0, (h + tall * jag * 1.25) * ends)]);
    }
    // 山頂伸到海上太多會像浮在半空
    const crown = sky.reduce((a, b) => (b[1] < a[1] ? b : a));
    if (coast[at(crown[0], crown[1])] < -14 - tall * 0.12) continue;
    // 山身不蓋到地點和路（山腳低處可以靠近，筆畫會自己讓開），也不跟別座山擠成一團
    let ok = true;
    for (let n = 0; n < sky.length && ok; n += 2) {
      const [v, top] = sky[n], b = foot(v);
      if (b - top < tall * 0.24) continue;
      for (let w = b - tall * 0.16; w > top && ok; w -= 5) {
        const m = at(v, w);
        if (townDist[m] < 15 || nameRoom[m] || trunkDist[m] < 4 || riverDist[m] < 3 || (nodeDist[m] < 9 && w < top + (b - top) * 0.45)) ok = false;
      }
    }
    if (!ok) continue;
    if (ridges.some(o => {
      const share = Math.min(o.right, right) - Math.max(o.left, left);
      if (share < 0.2 * Math.min(right - left, o.right - o.left)) return false;
      return Math.abs(o.base - y) < 0.25 * (o.base > y ? o.tall : tall) + 6;
    })) continue;
    ridges.push({ sky, foot, tall, base: y, left, right });
  }

  // 前面的先畫，畫過的地方記下來，後面的筆畫碰到就斷開
  const clipped = (pts: Pt[], inside: (p: Pt) => boolean): Pt[][] => {
    const runs: Pt[][] = [];
    let run: Pt[] = [];
    for (const p of pts) {
      const i = at(p[0], p[1]);
      if (cover[i] || nodeDist[i] < 8 || townDist[i] < 13 || nameRoom[i] || trunkDist[i] < 3.5 || riverDist[i] < 3 || !inside(p)) { if (run.length > 1) runs.push(run); run = []; } else run.push(p);
    }
    if (run.length > 1) runs.push(run);
    return runs;
  };
  let inside: (p: Pt) => boolean = () => true;
  const put = (tone: keyof typeof out, pts: Pt[], w: number, taper: number) => {
    for (const run of clipped(pts, inside)) if (run.length > 2) out[tone].push(brush(run, w, taper, wob(++strokeId)));
  };
  ridges.sort((a, b) => b.base - a.base);
  for (const { sky, foot, tall } of ridges) {
    const n = sky.length, height0 = (k: number) => foot(sky[k][0]) - sky[k][1];
    // 天際線：越高越粗，兩端淡掉
    // 筆畫不超出這座山
    inside = ([px, py]) => { const c = sky[Math.round((px - sky[0][0]) / 2)]; return !!c && py >= c[1] - 1.5 && py <= foot(px) + 4; };
    put("ink", sky, 1.05 + tall / 85, 0.34);
    // 小峰與鞍部
    const peaks: number[] = [], dips: number[] = [0];
    const reach = Math.max(3, Math.round(tall / 16));
    for (let k = reach; k < n - reach; k++) {
      let top = true;
      for (let d = 1; d <= reach && top; d++) if (sky[k - d][1] < sky[k][1] || sky[k + d][1] <= sky[k][1]) top = false;
      // 斜坡上的肩膀也算一個小峰
      const shoulder = !top && k - (peaks[peaks.length - 1] ?? -99) > reach * 2.4 && noise(k / 3.1 + sky[0][0], 2) > 0.42;
      if ((top || shoulder) && height0(k) > tall * 0.14) peaks.push(k);
    }
    for (let p = 0; p + 1 < peaks.length; p++) {
      let low = peaks[p];
      for (let k = peaks[p]; k <= peaks[p + 1]; k++) if (sky[k][1] > sky[low][1]) low = k;
      dips.push(low);
    }
    dips.push(n - 1);
    peaks.forEach((k, p) => {
      const h = height0(k), from = dips[p], to = Math.max(k + 2, dips[p + 1]);
      const big = h / tall;
      const down = h * range(0.72, 0.98), drift = h * range(-0.16, 0.34);
      const zig = rnd() * 90;
      // 沿山脊往下 v（0～1）的位置，u 是從山脊（0）到右邊鞍部（1）
      const spine = (v: number): Pt => [drift * v + noise(v * 5 + zig, 1) * h * 0.09 * Math.min(1, v * 4) + noise(v * 13 + zig, 7) * h * 0.028, down * v];
      const far: Pt = [Math.max(h * 0.3, (sky[to][0] - sky[k][0]) * 0.35 + h * range(0.34, 0.62)), height0(to) * 0.9 + 2];
      const face = (u: number, v: number): Pt => {
        const q = k + u * (to - k), a = Math.min(n - 1, Math.floor(q)), b = Math.min(n - 1, a + 1), t = q - a;
        const S: Pt = [sky[a][0] * (1 - t) + sky[b][0] * t, sky[a][1] * (1 - t) + sky[b][1] * t];
        const R = spine(v);
        return [S[0] + R[0] * (1 - u) + far[0] * u * v, S[1] + R[1] * (1 - u) + far[1] * u * v + u * (1 - u) * v * h * 0.12];
      };
      const spinePts: Pt[] = [];
      const reachDown = range(0.55, 0.95);
      for (let v = 0; v <= reachDown; v += 3 / Math.max(6, down)) spinePts.push(face(0, v));
      put("ink", spinePts, 0.75 + big * tall / 95, 0.6);

      // 暗面的排線：山頂密、往下散
      const area = (sky[to][0] - sky[k][0] + far[0] * 0.6) * h * 0.62;
      const strokes = Math.min(1100, Math.round(area / 2.5));
      for (let c = 0; c < strokes; c++) {
        const u = Math.pow(rnd(), 1.12) * 0.97, v0 = Math.pow(rnd(), 1.3) * 0.92;
        const patchy = 0.5 + noise(u * 6 + zig, v0 * 5) * 0.62;
        if (rnd() > (1.28 - v0 * 0.76 - u * 0.36) * (0.42 + patchy)) continue;
        const dv = range(0.1, 0.3) * (1.1 - v0 * 0.4) * Math.min(1, 26 / Math.max(14, h)) * 1.5;
        const pts: Pt[] = [];
        for (let t = 0; t <= 4; t++) pts.push(face(clamp(u + t * 0.01, 0, 1), Math.min(1, v0 + dv * t / 4)));
        put("hatch", pts, range(0.55, 0.9), 0.5);
      }
      // 亮面：幾筆長而淡的坡線
      const width0 = sky[k][0] - sky[from][0];
      for (let c = 0; c < width0 * h / 70; c++) {
        const q = Math.round(from + rnd() * (k - from)), hq = height0(q);
        if (hq < 7) continue;
        const v0 = rnd() * 0.75, len = range(0.1, 0.24) * hq + 3, tilt = range(-0.62, -0.18);
        const sx = sky[q][0] + tilt * v0 * hq * 0.7, sy = sky[q][1] + 2 + v0 * hq * 0.85;
        const pts: Pt[] = [];
        for (let t = 0; t <= 4; t++) pts.push([sx + tilt * len * t / 4 + noise(t + c, zig) * 0.7, sy + len * t / 4]);
        put(rnd() < 0.4 ? "hatch" : "faint", pts, range(0.6, 0.95), 0.5);
      }
    });
    // 整座山（天際線到山腳）擋住後面
    const body: Pt[] = [...sky, ...sky.filter((_, k) => k % 4 === 0).reverse().map(([x]): Pt => [x, foot(x) + 1])];
    fillPolygons(g, [body], cover, 1);
  }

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
  for (const line of contour(g, coast, 0)) if (lineLength(line.pts) > 14) strokeLoop("ink", line, 1.8, 0, 1.9);
  for (const line of contour(g, coast, 5.5)) if (lineLength(line.pts) > 40) strokeLoop("hatch", line, 1, 0.42, 1);
  for (const line of contour(g, coast, -6)) strokeLoop("hatch", line, 1.05, 0.3, 1);
  for (const line of contour(g, coast, -11.5)) strokeLoop("faint", line, 0.9, 0.62, 1);
  // 岸邊往內的短影線
  for (const line of contour(g, coast, 2.5)) line.pts.forEach((p, i) => {
    if (!seen(p) || noise(p[0] / 24, p[1] / 24) < -0.42) return;
    const j = at(p[0], p[1]);
    if (j < g.w || j > size - g.w) return;
    const nx = coast[j + 1] - coast[j - 1], ny = coast[j + g.w] - coast[j - g.w], m = Math.hypot(nx, ny) || 1;
    // 左岸受光，排線疏一點
    if (rnd() < (nx / m > 0.4 ? 0.72 : 0.24)) return;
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
    for (const line of contour(g, lakeSigned, 0)) strokeLoop("ink", line, 1.7, 0, 0.8);
    for (const line of contour(g, lakeSigned, 4)) strokeLoop("faint", line, 0.9, 0.3, 0.7);
    for (let y = 10; y < height - 10; y += 6) for (let x = 10; x < width - 10; x += 15) {
      const px = x + range(-5, 5), py = y + range(-1.5, 1.5);
      if (lakeSigned[at(px, py)] < 8 || lakeSigned[at(px + 9, py)] < 7) continue;
      out.faint.push(brush([[px, py], [px + 4, py - 0.8], [px + 9, py]], 0.8, 0.5, wob(++strokeId)));
    }
  }

  // ── 樹林：順著山腳一叢一叢，後排先畫 ──
  const trees: { x: number; y: number; h: number }[] = [];
  const woods: Pt[] = [];
  for (let k = 0; k < 2600 && woods.length < 40; k++) {
    const x = range(40, width - 40), y = range(40, height - 40), i = at(x, y);
    if (!region[i] || cover[i] || coast[i] < 16 || nodeDist[i] < 40 || routeDist[i] < 18 || riverDist[i] < 14) continue;
    const nearHill = [i - g.w * 9, i - 13, i + 13].some(j => cover[clamp(j, 0, size - 1)]);
    if (!nearHill && rnd() > (kindAt(i) === "plains" ? 0.3 : 0.04)) continue;
    if (woods.some(w => Math.hypot(w[0] - x, w[1] - y) < 84)) continue;
    woods.push([x, y]);
    const a = range(28, 58), count = Math.round(a * range(0.95, 1.35)), dir = lean * range(0.8, 2.2);
    for (let t = 0; t < count; t++) {
      const u = range(-1, 1), v = range(-1, 1) * Math.sqrt(1 - u * u) * 0.27;
      const tx = x + (u * Math.cos(dir) - v * Math.sin(dir)) * a, ty = y + (u * Math.sin(dir) + v * Math.cos(dir)) * a, j = at(tx, ty);
      if (!land[j] || (cover[j] && !cover[clamp(j - g.w * 3, 0, size - 1)]) || coast[j] < 9 || nameRoom[j] || nodeDist[j] < 24 || routeDist[j] < 9 || riverDist[j] < 7) continue;
      trees.push({ x: tx, y: ty, h: range(11, 18) * (1 - Math.abs(u) * 0.35) });
    }
  }
  for (let k = 0, spots = 0; k < 900 && spots < 70; k++) {
    const x = range(40, width - 40), y = range(40, height - 40), i = at(x, y);
    if (!region[i] || cover[i] || coast[i] < 14 || nodeDist[i] < 26 || routeDist[i] < 10 || riverDist[i] < 8) continue;
    spots++;
    for (let t = 0, n = 1 + Math.floor(rnd() * 4); t < n; t++) {
      const tx = x + range(-13, 13), ty = y + range(-4, 4), j = at(tx, ty);
      if (land[j] && !cover[j] && !nameRoom[j] && nodeDist[j] > 22 && routeDist[j] > 7) trees.push({ x: tx, y: ty, h: range(9, 15) });
    }
  }
  trees.sort((a, b) => a.y - b.y);
  const join = (q: Pt[]) => q.map(([x, y]) => `${f1(x)} ${f1(y)}`).join("L");
  const plain = () => 1;
  const treeLayers: InkLayer[] = [];
  for (const t of trees) {
    const s = t.y, w = t.h * range(0.3, 0.38), tiers = 4;
    const L: Pt[] = [], R: Pt[] = [];
    for (let k = 1; k <= tiers; k++) {
      const yk = s - t.h + t.h * 0.94 * k / tiers, wk = w * Math.pow(k / tiers, 0.85);
      L.push([t.x - wk - range(0, 0.9), yk + range(-0.4, 0.5)], [t.x - wk * 0.52, yk - 0.5]);
      R.push([t.x + wk + range(0, 0.9), yk + range(-0.4, 0.5)], [t.x + wk * 0.5, yk - 0.5]);
    }
    const tip: Pt = [t.x + range(-0.4, 0.4), s - t.h];
    let lines = "";
    for (let k = 0; k < 5; k++) { const y = s - t.h * range(0.1, 0.72), x = t.x + range(-0.55, 0.4) * w; lines += brush([[x, y - 1.2], [x + 0.7, y], [x + 1.7, y + 1.3]], 0.5, 0, plain); }
    lines += brush([tip, ...L.slice(0, -1)], 0.62, 0, plain) + brush([tip, ...R.slice(0, -1)], 0.85, 0, plain) + brush([[t.x, s - 1], [t.x, s + 1.6]], 0.9, 0, plain);
    treeLayers.push(
      { tone: "tree", d: `M${join([tip, ...R.slice(0, -1), ...L.slice(0, -1).reverse()])}Z` },
      { tone: "treeShade", d: `M${join([tip, ...R.slice(0, -1), [t.x - w * 0.1, s - t.h * 0.08], [t.x + w * 0.12, s - t.h * 0.5]])}Z` },
      { tone: "ink", d: lines },
    );
  }

  // ── 聚落：每個大地點旁邊一小群房子 ──
  const houseLayers: InkLayer[] = [];
  for (const n of map.l1Nodes) {
    const homes: { x: number; y: number; s: number; tower: boolean }[] = [];
    const count = 5 + Math.floor(rnd() * 3);
    for (let k = 0; k < 90 && homes.length < count; k++) {
      const x = n.x - range(12, 52), y = n.y - range(-3, 13), i = at(x, y);
      if (!land[i] || coast[i] < 5 || routeDist[i] < 4 || lakeMask[i] || cover[i] || homes.some(h => Math.abs(h.x - x) < 8.5 && Math.abs(h.y - y) < 6)) continue;
      homes.push({ x, y, s: range(7, 9.5), tower: homes.length === 1 });
    }
    homes.sort((a, b) => a.y - b.y).forEach(h => houseLayers.push(...house(h.x, h.y, h.s, h.tower)));
  }

  return {
    width, height,
    layers: [{ tone: "faint", d: out.faint.join("") }, { tone: "hatch", d: out.hatch.join("") }, { tone: "ink", d: out.ink.join("") }, ...houseLayers, ...treeLayers],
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
