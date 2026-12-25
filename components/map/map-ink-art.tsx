"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { MapWorld } from "@/lib/map-types";
import { drawInkScene, handDrawnRoute, house, travelledRoutes, type InkTone } from "@/lib/map-ink";
import { labelWidth, placeNodeLabels, type MapLabelBox } from "@/lib/map-label-layout";

/* ── 墨線圖：每個世界畫一次，存成圖重複用 ── */

const INK: Record<"day" | "night", Record<InkTone, string>> = {
  day: { ink: "rgba(43,33,25,.92)", hatch: "rgba(51,40,30,.7)", faint: "rgba(74,59,43,.6)", tree: "#8f9158", treeShade: "rgba(92,96,52,.75)", paper: "#d6bd93" },
  night: { ink: "rgba(9,12,19,.95)", hatch: "rgba(13,18,28,.72)", faint: "rgba(16,22,34,.6)", tree: "#57695c", treeShade: "rgba(30,46,44,.75)", paper: "#a0a09e" },
};
const PIXELS = 2;
const VERSION = 3;
/** 只是畫好的圖，清掉也會重畫；不進備份 */
const CACHE = "float-map-ink";
const CACHE_LIMIT = 12;

const ready = new Map<string, string>();
const working = new Map<string, Promise<string>>();

const idle = () => new Promise<void>(done => {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => done(), { timeout: 400 });
  else setTimeout(done, 60);
});

async function paint(world: MapWorld, night: boolean): Promise<Blob> {
  const scene = drawInkScene(world.renderedMap, world.skeleton.mapInput.regions.map(r => r.geography));
  const canvas = document.createElement("canvas");
  canvas.width = scene.width * PIXELS;
  canvas.height = scene.height * PIXELS;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.scale(PIXELS, PIXELS);
  const tone = INK[night ? "night" : "day"];
  for (const layer of scene.layers) {
    ctx.fillStyle = tone[layer.tone];
    ctx.fill(new Path2D(layer.d));
  }
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/png"));
  canvas.width = canvas.height = 0; // iOS 的畫布記憶體要自己放掉
  if (!blob) throw new Error("no image");
  return blob;
}

async function loadInkArt(world: MapWorld, night: boolean, key: string): Promise<string> {
  const address = `/${CACHE}/${encodeURIComponent(key)}.png`;
  const store = await window.caches?.open(CACHE).catch(() => null) ?? null;
  const saved = await store?.match(address).catch(() => undefined);
  if (saved) return URL.createObjectURL(await saved.blob());
  await idle();
  const blob = await paint(world, night);
  if (store) {
    void (async () => {
      await store.put(address, new Response(blob, { headers: { "Content-Type": "image/png" } }));
      const old = await store.keys();
      for (const request of old.slice(0, Math.max(0, old.length - CACHE_LIMIT))) await store.delete(request);
    })().catch(() => undefined);
  }
  return URL.createObjectURL(blob);
}

export function useNight(): boolean {
  const [night, setNight] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setNight(root.getAttribute("data-float-theme") === "dark" && root.getAttribute("data-float-dark") === "app");
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["data-float-theme", "data-float-dark"] });
    return () => observer.disconnect();
  }, []);
  return night;
}

function useInkArt(world: MapWorld): string | null {
  const night = useNight();
  const key = `${VERSION}:${world.id}:${world.createdAt}:${night ? "night" : "day"}`;
  const [art, setArt] = useState<{ key: string; url: string } | null>(() => (ready.has(key) ? { key, url: ready.get(key)! } : null));
  useEffect(() => {
    if (ready.has(key)) { setArt({ key, url: ready.get(key)! }); return; }
    let alive = true;
    let job = working.get(key);
    if (!job) {
      job = loadInkArt(world, night, key).then(url => { ready.set(key, url); return url; }).finally(() => working.delete(key));
      working.set(key, job);
    }
    job.then(url => { if (alive) setArt({ key, url }); }).catch(() => undefined);
    return () => { alive = false; };
  }, [key, night, world]);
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
      setFrame({ w: el.clientWidth, h: el.clientHeight, text });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return frame;
}

type Spot = { id: string; x: number; y: number; name: string; rank: 1 | 2 | 3 };

/** 安靜的圖最多寫幾個地名 */
const QUIET_NAMES = 4;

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
  onNodeClick?: (nodeId: string) => void;
  label: string;
};

export function InkMap({ world, view, frame, currentNodeId, goalId, visited = [], discovered, detail, depth = 1, selectedNodeId, people = [], onNodeClick, label }: InkMapProps) {
  const map = world.renderedMap;
  const url = useInkArt(world);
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
      const size = (full ? (s.id === currentNodeId ? 14.5 : s.rank === 1 ? 13.5 : 12) : s.id === currentNodeId ? 13 : 12.5) * frame.text;
      const [at] = placeNodeLabels([{ x: s.x * k, y: s.y * k, text: s.name, size, spacing: 0.5 }], taken);
      const box = { left: at.x, right: at.x + labelWidth(s.name, size, 0.5), top: at.y - size, bottom: at.y + size * 0.25 };
      const hit = taken.some(o => o.left < box.right && box.left < o.right && o.top < box.bottom && box.top < o.bottom);
      if (hit && s.id !== currentNodeId && s.id !== selectedNodeId) return [];
      taken.push(spread(box, size));
      return [{ id: s.id, rank: s.rank, text: s.name, size, x: at.x, y: at.y, box }];
    });
    return { labels, crowd };
  }, [shown, groups, k, full, depth, frame.text, currentNodeId, goalId, selectedNodeId]);

  const ox = frame.w / 2 - view.cx * k, oy = frame.h / 2 - view.cy * k;
  const been = new Set(visited);
  // 被紙邊切到的名字不寫
  const inPaper = names.labels.filter(l => l.box.left + ox > 2 && l.box.right + ox < frame.w - 8 && l.box.top + oy > frame.h * 0.03 && l.box.bottom + oy < frame.h * 0.98);
  const blank = `ink-blank-${detail}-${world.id}`;
  return (
    <svg className="ink-map" data-detail={detail} width={frame.w} height={frame.h} viewBox={`0 0 ${frame.w} ${frame.h}`} role="img" aria-label={label}>
      <g transform={`translate(${ox.toFixed(1)} ${oy.toFixed(1)})`}>
        {url && <image className="ink-map-art" href={url} width={map.gridWidth * map.scale * k} height={map.gridHeight * map.scale * k} />}
        {/* 名字底下的墨淡掉，像畫的人先留了空位 */}
        <radialGradient id={blank}><stop offset="0.45" className="ink-blank" /><stop offset="1" className="ink-blank" stopOpacity="0" /></radialGradient>
        {inPaper.map(l => (
          <ellipse key={l.id} cx={(l.box.left + l.box.right) / 2} cy={(l.box.top + l.box.bottom) / 2} rx={(l.box.right - l.box.left) / 2 + l.size * 1.1} ry={l.size * 1.45} fill={`url(#${blank})`} fillOpacity={l.rank === 1 ? 0.75 : 1} />
        ))}
        <g transform={`scale(${k})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {full && roads.main.map((d, i) => <path key={i} className="ink-road" d={d} strokeWidth={1.1 / k} strokeDasharray={`${1 / k} ${4 / k}`} />)}
          {full && roads.side.map((d, i) => <path key={`s${i}`} className="ink-road" d={d} strokeWidth={0.8 / k} strokeDasharray={`${0.6 / k} ${4 / k}`} />)}
          {walked.map((d, i) => <path key={`b${i}`} className="ink-trail-bed" d={d} strokeWidth={3.8 / k} />)}
          {walked.map((d, i) => <path key={`w${i}`} className="ink-trail" d={d} strokeWidth={1.35 / k} strokeDasharray={`${5 / k} ${4.2 / k}`} />)}
          {full && shown.filter(s => s.rank === 2).map(s => <g key={s.id} className="ink-hut">
            {house(s.x - 13, s.y - 3, 8).map((l, i) => <path key={i} data-tone={l.tone} d={l.d} />)}
          </g>)}
        </g>
        {shown.map(s => {
          const x = s.x * k, y = s.y * k, here = s.id === currentNodeId;
          return (
            <g key={s.id} onClick={onNodeClick && (() => onNodeClick(s.id))} style={onNodeClick && { cursor: "pointer" }}>
              {onNodeClick && <circle cx={x} cy={y} r={s.rank === 3 ? 18 : 22} fill="transparent" />}
              {s.id === selectedNodeId && <circle className="ink-pick" cx={x} cy={y} r={10.5} />}
              <circle className={here ? "ink-here" : been.has(s.id) ? "ink-been" : "ink-dot"} cx={x} cy={y} r={here ? 3.9 : been.has(s.id) ? 3.6 : s.rank === 1 ? 2.8 : s.rank === 2 ? 2.4 : 1.8} />
            </g>
          );
        })}
        <g pointerEvents="none">
          {inPaper.map(l => (
            <text key={l.id} className="ink-name" x={l.x} y={l.y} fontSize={l.size} letterSpacing={0.5} data-rank={l.rank}>{l.text}</text>
          ))}
          {names.crowd.map(({ spot, members, y }) => (
            <g key={spot.id}>
              {members.map((m, i) => {
                const cx = spot.x * k + (i - (members.length - 1) / 2) * 22, id = `ink-face-${world.id}-${spot.id}-${i}`;
                return (
                  <g key={i}>
                    <circle className="ink-face" cx={cx} cy={y} r={12.5} />
                    {m.avatar ? (<>
                      <clipPath id={id}><circle cx={cx} cy={y} r={11} /></clipPath>
                      <image href={m.avatar} x={cx - 11} y={y - 11} width={22} height={22} clipPath={`url(#${id})`} preserveAspectRatio="xMidYMid slice" />
                    </>) : <text className="ink-initial" x={cx} y={y + 4.2} textAnchor="middle" fontSize={12}>{m.name.slice(0, 1)}</text>}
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

/** 羅盤：八芒星，右半邊暗 */
export function InkCompass({ corner }: { corner: string }) {
  const ray = (turn: number, length: number, half: number) => (
    <g key={turn} transform={`rotate(${turn} 50 56)`}>
      <path className="ink-line" d={`M50 ${56 - length} L${50 - half} ${56 - half} L50 56 Z`} fill="none" />
      <path className="ink-solid" d={`M50 ${56 - length} L${50 + half} ${56 - half} L50 56 Z`} />
      <path className="ink-line" d={`M50 ${56 - length} L${50 + half} ${56 - half} L50 56 Z`} fill="none" />
    </g>
  );
  return (
    <svg className="ink-compass" data-corner={corner} viewBox="0 -19 100 124" aria-hidden="true">
      {[45, 135, 225, 315].map(a => ray(a, 29, 5))}
      {[0, 90, 180, 270].map(a => ray(a, 47, 6.5))}
      <text x="50" y="2" textAnchor="middle">N</text>
    </svg>
  );
}
