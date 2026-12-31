"use client";
import { firstChar } from "@/lib/first-char";
import { useEffect, useLayoutEffect, useMemo, useState, type MouseEvent, type RefObject } from "react";
import type { MapWorld } from "@/lib/map-types";
import { drawInkScene, handDrawnRoute, house, parsePolylines, travelledRoutes } from "@/lib/map-ink";
import { paintInkScene } from "@/lib/map-ink-paint";
import { INK_STAMPS } from "@/lib/map-ink-stamps";
import { labelWidth, placeNodeLabels, type MapLabelBox } from "@/lib/map-label-layout";

/* ── 墨線圖：每個世界畫一次，存成圖重複用 ── */

const PIXELS = 2;
const VERSION = 8;
const STAMPS = "/art/map/ink.webp";
const STAMPS_SIZE = [1400, 1444] as const;
/** 只是畫好的圖，清掉也會重畫；不進備份 */
const CACHE = "float-map-ink";
const CACHE_LIMIT = 12;

const ready = new Map<string, string>();
const working = new Map<string, Promise<string>>();

const idle = () => new Promise<void>(done => {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => done(), { timeout: 400 });
  else setTimeout(done, 60);
});

let stampSheet: Promise<HTMLImageElement> | null = null;
function loadStamps(): Promise<HTMLImageElement> {
  stampSheet ??= (async () => {
    const image = new Image();
    image.src = STAMPS;
    await image.decode();
    return image;
  })().catch(error => { stampSheet = null; throw error; });
  return stampSheet;
}

async function paint(world: MapWorld): Promise<Blob> {
  const stamps = await loadStamps();
  const scene = drawInkScene(world.renderedMap, world.skeleton.mapInput.regions.map(r => r.geography));
  const canvas = document.createElement("canvas");
  canvas.width = scene.width * PIXELS;
  canvas.height = scene.height * PIXELS;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.scale(PIXELS, PIXELS);
  paintInkScene(ctx, scene, stamps);
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/png"));
  canvas.width = canvas.height = 0; // iOS 的畫布記憶體要自己放掉
  if (!blob) throw new Error("no image");
  return blob;
}

async function loadInkArt(world: MapWorld, key: string): Promise<string> {
  const address = `/${CACHE}/${encodeURIComponent(key)}.png`;
  const store = await window.caches?.open(CACHE).catch(() => null) ?? null;
  const saved = await store?.match(address).catch(() => undefined);
  if (saved) return URL.createObjectURL(await saved.blob());
  await idle();
  const blob = await paint(world);
  if (store) {
    void (async () => {
      await store.put(address, new Response(blob, { headers: { "Content-Type": "image/png" } }));
      const old = await store.keys();
      for (const request of old.slice(0, Math.max(0, old.length - CACHE_LIMIT))) await store.delete(request);
    })().catch(() => undefined);
  }
  return URL.createObjectURL(blob);
}

/** null 是還在畫；空字串是畫不出來（地點和路線照樣要看得到） */
function useInkArt(world: MapWorld): string | null {
  const key = `${VERSION}:${world.id}:${world.createdAt}`;
  const [art, setArt] = useState<{ key: string; url: string } | null>(() => (ready.has(key) ? { key, url: ready.get(key)! } : null));
  useEffect(() => {
    if (ready.has(key)) { setArt({ key, url: ready.get(key)! }); return; }
    let alive = true;
    let job = working.get(key);
    if (!job) {
      job = loadInkArt(world, key).then(url => { ready.set(key, url); return url; }).finally(() => working.delete(key));
      working.set(key, job);
    }
    job.then(url => { if (alive) setArt({ key, url }); }).catch(() => { if (alive) setArt({ key, url: "" }); });
    return () => { alive = false; };
  }, [key, world]);
  return art?.key === key ? art.url : null;
}

/* ── 地圖 ── */

export type InkView = { cx: number; cy: number; /** 每個世界單位幾 px */ k: number };
export type InkFrame = { w: number; h: number; text: number };

/** 量容器大小（px）與字級倍率 */
export function useInkFrame(ref: RefObject<HTMLElement | null>): InkFrame | null {
  const [frame, setFrame] = useState<InkFrame | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      if (!el.clientWidth || !el.clientHeight) return;
      const text = parseFloat(getComputedStyle(el).getPropertyValue("--app-text-scale")) || 1;
      const w = el.clientWidth, h = el.clientHeight;
      setFrame(prev => prev && prev.w === w && prev.h === h && prev.text === text ? prev : { w, h, text });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    // 只改字級時容器大小不變：字級是設在外層的樣式上
    const styles = new MutationObserver(read);
    for (let node: HTMLElement | null = el.parentElement; node; node = node.parentElement) styles.observe(node, { attributes: true, attributeFilter: ["style"] });
    return () => { observer.disconnect(); styles.disconnect(); };
  }, [ref]);
  return frame;
}

type Spot = { id: string; x: number; y: number; name: string; rank: 1 | 2 | 3 };

/** 安靜的圖最多寫幾個地名 */
const QUIET_NAMES = 4;

/** 動效：系統或 App 裡關掉動態就直接給結果 */
export function motionOff(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches || !!document.querySelector('[data-ui-motion="off"]');
}

/** 開過就不再重播：路線沿路畫出、地點依序出現 */
const unveiled = new Set<string>();
/** 每張圖上次把頭像停在哪裡 */
const lastStop = new Map<string, string>();

type Point = { x: number; y: number };

/** 人換了地點：沿著真的那條路走過去（沒有路就直直過去），走完是 null */
export function useJourney(world: MapWorld, surface: string, nodeId: string | undefined, at: Point | undefined): Point | null {
  const slot = `${surface}:${world.id}`;
  const [spot, setSpot] = useState<Point | null>(null);
  const x = at?.x, y = at?.y;
  useLayoutEffect(() => {
    const from = lastStop.get(slot);
    if (!nodeId || x === undefined || y === undefined) return;
    lastStop.set(slot, nodeId);
    if (!from || from === nodeId || motionOff()) { setSpot(null); return; }
    const map = world.renderedMap;
    const start = map.l1Nodes.find(n => n.id === from) ?? (from.startsWith("l2_") ? map.l2Nodes[+from.slice(3)] : from.startsWith("l3_") ? map.l3Nodes[+from.slice(3)] : undefined);
    if (!start) return;
    const [road] = travelledRoutes(map, [from, nodeId]);
    let line = road ? parsePolylines(handDrawnRoute(road))[0] : [[start.x, start.y], [x, y]];
    if (Math.hypot(line[0][0] - start.x, line[0][1] - start.y) > Math.hypot(line[line.length - 1][0] - start.x, line[line.length - 1][1] - start.y)) line = [...line].reverse();
    const sums = [0];
    for (let i = 1; i < line.length; i++) sums.push(sums[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const total = sums[sums.length - 1], time = Math.min(1500, 700 + total * 3);
    let frame = 0, began = 0;
    setSpot({ x: start.x, y: start.y });
    const step = (now: number) => {
      began ||= now;
      const t = Math.min(1, (now - began) / time), way = total * (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
      const i = Math.max(1, sums.findIndex(v => v >= way)), part = (way - sums[i - 1]) / (sums[i] - sums[i - 1] || 1);
      if (t >= 1) { setSpot(null); return; }
      setSpot({ x: line[i - 1][0] + (line[i][0] - line[i - 1][0]) * part, y: line[i - 1][1] + (line[i][1] - line[i - 1][1]) * part });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); setSpot(null); };
  }, [slot, nodeId, x, y, world]);
  return spot;
}

export type InkPerson = { nodeId: string; name: string; avatar?: string };

type InkMapProps = {
  world: MapWorld;
  view: InkView;
  frame: InkFrame;
  currentNodeId?: string;
  visited?: string[];
  discovered?: string[];
  /** 目前要去的地方（已發現才傳） */
  goalId?: string;
  /** quiet：只寫所在地、目的地和最重要的幾個地名；full：所有已發現的地點與道路 */
  detail: "quiet" | "full";
  /** full 才用：1 只寫主要地點，2 加一般地點，3 全部（跟著縮放變） */
  depth?: 1 | 2 | 3;
  selectedNodeId?: string | null;
  people?: InkPerson[];
  /** 正在路上：所在地那群頭像先畫在這裡 */
  walking?: Point | null;
  onNodeClick?: (nodeId: string) => void;
  label: string;
};

export function InkMap({ world, view, frame, currentNodeId, goalId, visited = [], discovered, detail, depth = 1, selectedNodeId, people = [], walking, onNodeClick, label }: InkMapProps) {
  const map = world.renderedMap;
  const url = useInkArt(world);
  const showKey = `${detail}:${world.id}`;
  const [fresh] = useState(() => !unveiled.has(showKey));
  useEffect(() => { if (url) unveiled.add(showKey); }, [url, showKey]);
  const full = detail === "full";

  const spots = useMemo<Spot[]>(() => [
    ...map.l1Nodes.map((n): Spot => ({ id: n.id, x: n.x, y: n.y, name: n.nameCn, rank: 1 })),
    ...map.l2Nodes.map((n, i): Spot => ({ id: `l2_${i}`, x: n.x, y: n.y, name: n.name, rank: 2 })),
    ...map.l3Nodes.map((n, i): Spot => ({ id: `l3_${i}`, x: n.x, y: n.y, name: n.name, rank: 3 })),
  ], [map]);

  const shown = useMemo(() => {
    const known = discovered && new Set(discovered), been = new Set(visited);
    const order = (s: Spot) => (s.id === currentNodeId ? 0 : s.id === selectedNodeId || s.id === goalId ? 1 : been.has(s.id) ? s.rank + 1 : s.rank + 4);
    return spots
      .filter(s => (!known || known.has(s.id) || s.id === currentNodeId) && (full || s.rank === 1 || been.has(s.id) || s.id === currentNodeId || s.id === goalId))
      .sort((a, b) => order(a) - order(b));
  }, [spots, discovered, visited, currentNodeId, goalId, selectedNodeId, full]);

  const roads = useMemo(() => {
    const lines = (list: { path: string }[]) => Array.from(new Set(list.map(r => r.path))).map(handDrawnRoute);
    return { main: lines(map.trunkRoutes), side: lines(map.branchL2Routes) };
  }, [map]);
  const walked = useMemo(() => travelledRoutes(map, visited).map(handDrawnRoute), [map, visited]);

  const { k } = view;
  const ox = frame.w / 2 - view.cx * k, oy = frame.h / 2 - view.cy * k;
  /** 點擊範圍會互相蓋住：以離手指最近的地點為準 */
  const nearest = (e: MouseEvent<SVGGElement>, fallback: string): string => {
    const box = e?.currentTarget?.ownerSVGElement?.getBoundingClientRect();
    if (!box?.width) return fallback;
    const x = (e.clientX - box.left) * frame.w / box.width - ox, y = (e.clientY - box.top) * frame.h / box.height - oy;
    let best = fallback, least = 22;
    for (const s of shown) {
      const far = Math.hypot(s.x * k - x, s.y * k - y);
      if (far < least) { least = far; best = s.id; }
    }
    return best;
  };
  const groups = useMemo(() => {
    const byNode = new Map<string, InkPerson[]>();
    for (const p of people) byNode.set(p.nodeId, [...(byNode.get(p.nodeId) ?? []), p]);
    return Array.from(byNode, ([nodeId, members]) => ({ spot: spots.find(s => s.id === nodeId), members }))
      .filter((g): g is { spot: Spot; members: InkPerson[] } => !!g.spot);
  }, [people, spots]);

  // 地名：重要的先放，彼此至少隔一個字；擠不下就不寫，放大才出現
  const names = useMemo(() => {
    const taken: MapLabelBox[] = shown.map(s => ({ left: s.x * k - 6, right: s.x * k + 6, top: s.y * k - 6, bottom: s.y * k + 6 }));
    // 一般地點左邊的小屋也佔位，名字不壓在屋頂上
    if (full) for (const s of shown) if (s.rank === 2) taken.push({ left: (s.x - 20) * k, right: (s.x - 6) * k, top: (s.y - 14) * k, bottom: s.y * k });
    const spread = (box: MapLabelBox, size: number): MapLabelBox => ({ left: box.left - size, right: box.right + size, top: box.top - size * 0.5, bottom: box.bottom + size * 0.5 });
    const crowd = groups.map(({ spot, members }) => {
      const y = spot.y * k - 27, half = (members.length - 1) * 11 + 14;
      taken.push({ left: spot.x * k - half, right: spot.x * k + half, top: y - 15, bottom: y + 15 });
      return { spot, members, y };
    });
    const must = (id: string) => id === currentNodeId || id === selectedNodeId || id === goalId;
    const wanted = full ? shown.filter(s => s.rank <= depth || must(s.id)) : shown.slice(0, QUIET_NAMES);
    const labels = wanted.flatMap(s => {
      const size = (full && s.id === currentNodeId ? 12.5 : 11.6) * frame.text;
      const [at] = placeNodeLabels([{ x: s.x * k, y: s.y * k, text: s.name, size, spacing: 0.5 }], taken);
      const box = { left: at.x, right: at.x + labelWidth(s.name, size, 0.5), top: at.y - size, bottom: at.y + size * 0.25 };
      const hit = taken.some(o => o.left < box.right && box.left < o.right && o.top < box.bottom && box.top < o.bottom);
      if (hit && s.id !== currentNodeId && s.id !== selectedNodeId) return [];
      taken.push(spread(box, size));
      return [{ id: s.id, rank: s.rank, text: s.name, size, x: at.x, y: at.y, box }];
    });
    return { labels, crowd };
  }, [shown, groups, k, full, depth, frame.text, currentNodeId, goalId, selectedNodeId]);

  const been = new Set(visited);
  // 被紙邊切到的名字不寫
  const inPaper = names.labels.filter(l => l.box.left + ox > 2 && l.box.right + ox < frame.w - 8 && l.box.top + oy > frame.h * 0.03 && l.box.bottom + oy < frame.h * 0.98);
  const blank = `ink-blank-${detail}-${world.id}`, artW = map.gridWidth * map.scale * k, artH = map.gridHeight * map.scale * k;
  const pace = Math.min(700, 1500 / Math.max(1, walked.length));
  return (
    <svg className="ink-map" data-detail={detail} data-fresh={fresh && url !== null} data-wait={url === null} width={frame.w} height={frame.h} viewBox={`0 0 ${frame.w} ${frame.h}`} role="img" aria-label={label}>
      <g transform={`translate(${ox.toFixed(1)} ${oy.toFixed(1)})`}>
        {/* 名字底下的墨淡掉，像畫的人先留了空位（只淡墨，不蓋紙） */}
        {!full && <mask id={blank} maskUnits="userSpaceOnUse" x={0} y={0} width={artW} height={artH}>
          <radialGradient id={`${blank}-fade`}><stop offset="0.5" /><stop offset="1" stopOpacity="0" /></radialGradient>
          <rect width={artW} height={artH} fill="#fff" />
          {inPaper.map(l => (
            <ellipse key={l.id} cx={(l.box.left + l.box.right) / 2} cy={(l.box.top + l.box.bottom) / 2} rx={(l.box.right - l.box.left) / 2 + l.size * 0.9} ry={l.size * 1.2} fill={`url(#${blank}-fade)`} fillOpacity={0.8} />
          ))}
        </mask>}
        {url && <image className="ink-map-art" href={url} width={artW} height={artH} mask={full ? undefined : `url(#${blank})`} />}
        <g transform={`scale(${k})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {full && roads.main.map((d, i) => <path key={i} className="ink-road" d={d} strokeWidth={1.1 / k} strokeDasharray={`${1 / k} ${4 / k}`} />)}
          {full && roads.side.map((d, i) => <path key={`s${i}`} className="ink-road" d={d} strokeWidth={0.8 / k} strokeDasharray={`${0.6 / k} ${4 / k}`} />)}
          {/* 走過的路：照走的順序沿路畫出來 */}
          {fresh && walked.length > 0 && <defs>{walked.map((d, i) => (
            <mask key={i} id={`${blank}-way${i}`} maskUnits="userSpaceOnUse" x={-50} y={-50} width={map.gridWidth * map.scale + 100} height={map.gridHeight * map.scale + 100}>
              <path className="ink-draw" d={d} pathLength={1} stroke="#fff" strokeWidth={5 / k} style={{ animationDuration: `${pace}ms`, animationDelay: `${350 + i * pace}ms` }} />
            </mask>
          ))}</defs>}
          {walked.map((d, i) => <g key={`w${i}`} mask={fresh ? `url(#${blank}-way${i})` : undefined}><path className="ink-trail" d={d} strokeWidth={1.35 / k} strokeDasharray={`${4.4 / k} ${3.6 / k}`} /></g>)}
          {full && shown.filter(s => s.rank === 2).map(s => <g key={s.id} className="ink-hut">
            {house(s.x - 13, s.y - 3, 8).map((l, i) => <path key={i} data-tone={l.tone} d={l.d} />)}
          </g>)}
        </g>
        {shown.map((s, order) => {
          const x = s.x * k, y = s.y * k, here = s.id === currentNodeId;
          return (
            <g key={s.id} className="ink-spot" onClick={onNodeClick && (e => onNodeClick(nearest(e, s.id)))} style={{ animationDelay: `${Math.min(1100, 300 + order * 70)}ms`, cursor: onNodeClick && "pointer" }}>
              {here && <circle className="ink-breath" cx={x} cy={y} r={9} />}
              {onNodeClick && <circle cx={x} cy={y} r={s.rank === 3 ? 18 : 22} fill="transparent" />}
              {s.id === selectedNodeId && <circle className="ink-pick" cx={x} cy={y} r={10.5} />}
              <circle className={here ? "ink-here" : been.has(s.id) ? "ink-been" : "ink-dot"} cx={x} cy={y} r={here ? 3.5 : been.has(s.id) ? 3.5 : s.rank === 1 ? 2.8 : s.rank === 2 ? 2.4 : 1.8} />
            </g>
          );
        })}
        <g pointerEvents="none">
          {inPaper.map(l => (
            <text key={l.id} className="ink-name ink-spot" style={{ animationDelay: `${Math.min(1200, 420 + shown.findIndex(s => s.id === l.id) * 70)}ms` }} x={l.x} y={l.y} fontSize={l.size} letterSpacing={0.5} data-rank={l.rank}>{l.text}</text>
          ))}
          {names.crowd.map(({ spot, members, y }) => (
            <g key={spot.id} transform={walking && spot.id === currentNodeId ? `translate(${((walking.x - spot.x) * k).toFixed(1)} ${((walking.y - spot.y) * k).toFixed(1)})` : undefined}>
              {spot.id === currentNodeId && <circle className="ink-pulse" cx={spot.x * k} cy={y} r={14} />}
              {members.map((m, i) => {
                const cx = spot.x * k + (i - (members.length - 1) / 2) * 22, id = `ink-face-${world.id}-${spot.id}-${i}`;
                return (
                  <g key={i}>
                    <circle className="ink-face" cx={cx} cy={y} r={12.5} />
                    {m.avatar ? (<>
                      <clipPath id={id}><circle cx={cx} cy={y} r={11} /></clipPath>
                      <image href={m.avatar} x={cx - 11} y={y - 11} width={22} height={22} clipPath={`url(#${id})`} preserveAspectRatio="xMidYMid slice" />
                    </>) : <text className="ink-initial" x={cx} y={y + 4.2} textAnchor="middle" fontSize={12}>{firstChar(m.name)}</text>}
                  </g>
                );
              })}
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}

/** 羅盤：設計圖上那一個 */
export function InkCompass({ corner }: { corner: string }) {
  const [x, y, w, h] = INK_STAMPS.rose.at;
  return (
    <svg className="ink-compass" data-corner={corner} viewBox={`${x} ${y} ${w} ${h}`} aria-hidden="true">
      <image href={STAMPS} width={STAMPS_SIZE[0]} height={STAMPS_SIZE[1]} />
    </svg>
  );
}
