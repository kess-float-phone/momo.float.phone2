"use client";
import { useCallback, useMemo, useRef, useState } from "react";
import type { GameSave, MapWorld } from "@/lib/map-types";
import { landBounds, parsePolylines, type InkBounds } from "@/lib/map-ink";
import { InkCompass, InkMap, useInkFrame, useJourney, type InkFrame, type InkPerson, type InkView } from "./map-ink-art";

/** 整塊陸地剛好放進紙面 */
function fitLand(land: InkBounds, frame: InkFrame): InkView {
  const w = Math.max(1, land.right - land.left), h = Math.max(1, land.bottom - land.top);
  return { cx: (land.left + land.right) / 2, cy: (land.top + land.bottom) / 2 - 8, k: Math.min(frame.w * 1.03 / w, frame.h * 0.87 / h) };
}

/** 羅盤放右上；那個角落有陸地就換最空的角 */
function compassCorner(world: MapWorld, view: InkView, frame: InkFrame): string {
  const pts = parsePolylines(world.renderedMap.outerContourPath).flat()
    .map(([x, y]) => [(x - view.cx) * view.k + frame.w / 2, (y - view.cy) * view.k + frame.h / 2]);
  const box = 78;
  let best = "tr", least = Infinity;
  for (const corner of ["tr", "tl", "br", "bl"]) {
    const left = corner[1] === "l" ? 0 : frame.w - box, top = corner[0] === "t" ? 0 : frame.h - box;
    const hits = pts.filter(([x, y]) => x > left && x < left + box && y > top && y < top + box).length;
    if (hits < least) { least = hits; best = corner; }
  }
  return best;
}

function nodeAt(world: MapWorld, id?: string): { x: number; y: number } | undefined {
  const map = world.renderedMap;
  if (!id) return undefined;
  return map.l1Nodes.find(n => n.id === id)
    ?? (id.startsWith("l2_") ? map.l2Nodes[+id.slice(3)] : id.startsWith("l3_") ? map.l3Nodes[+id.slice(3)] : undefined);
}

/** 主線目前要去的地方：只有已經發現的才標，沒發現的不洩漏 */
export function goalOf(world: MapWorld, save?: GameSave): string | undefined {
  const hint = save && !save.completed ? world.skeleton.mainQuest?.stages[save.mainQuestStage]?.locationHint : undefined;
  if (!save || !hint) return undefined;
  const map = world.renderedMap;
  const id = map.l1Nodes.find(n => n.nameCn === hint)?.id
    ?? (map.l2Nodes.some(n => n.name === hint) ? `l2_${map.l2Nodes.findIndex(n => n.name === hint)}`
      : map.l3Nodes.some(n => n.name === hint) ? `l3_${map.l3Nodes.findIndex(n => n.name === hint)}` : undefined);
  return id && save.discoveredNodes.includes(id) ? id : undefined;
}

type StillProps = { world: MapWorld; currentNodeId?: string; goalId?: string; visited?: string[]; discovered?: string[]; label: string };

/** 大廳那張：不能拖，整塊陸地入鏡 */
export function MapStill({ world, label, ...rest }: StillProps) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useInkFrame(ref);
  const land = useMemo(() => landBounds(world.renderedMap), [world]);
  const view = frame && fitLand(land, frame);
  return (
    <div ref={ref} className="ink-board">
      {frame && view && <>
        <InkMap world={world} view={view} frame={frame} detail="quiet" label={label} {...rest} />
        <InkCompass corner={compassCorner(world, view, frame)} />
      </>}
    </div>
  );
}

/** 故事紙上緣那一條：只看得到自己附近 */
export function MapStrip({ world, currentNodeId, goalId, visited, discovered, people, label }: StillProps & { people?: InkPerson[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useInkFrame(ref);
  const here = nodeAt(world, currentNodeId);
  // 換地點時鏡頭跟著頭像沿路走過去
  const walking = useJourney(world, "strip", currentNodeId, here);
  const eye = walking ?? here;
  return (
    <div ref={ref} className="ink-board">
      {frame && eye && <InkMap world={world} view={{ cx: eye.x, cy: eye.y - 14, k: 0.78 }} frame={frame} detail="quiet"
        currentNodeId={currentNodeId} goalId={goalId} visited={visited} discovered={discovered} people={people} walking={walking} label={label} />}
    </div>
  );
}

type Props = {
  world: MapWorld;
  currentNodeId?: string;
  goalId?: string;
  selectedNodeId?: string | null;
  discoveredNodes?: string[];
  visitedNodes?: string[];
  people?: InkPerson[];
  onNodeClick?: (nodeId: string) => void;
};

const MIN_ZOOM = 0.9, MAX_ZOOM = 5;
/** 放大到這裡才寫一般地點、小地點的名字 */
const NAME_MORE = 2.1, NAME_ALL = 2.9;

/** 冒險中的地圖：可以拖、可以縮放、可以點地點 */
export default function MapRenderer({ world, currentNodeId, goalId, selectedNodeId, discoveredNodes, visitedNodes, people, onNodeClick }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useInkFrame(ref);
  const land = useMemo(() => landBounds(world.renderedMap), [world]);
  const base = frame && fitLand(land, frame);
  // 使用者動過之前都用預設取景：偏向所在地
  const [start] = useState(() => nodeAt(world, currentNodeId));
  const [moved, setMoved] = useState<{ cx: number; cy: number; zoom: number } | null>(null);
  const now = moved ?? (base && { cx: start ? base.cx * 0.35 + start.x * 0.65 : base.cx, cy: start ? base.cy * 0.35 + start.y * 0.65 : base.cy, zoom: 1.45 });
  const view = base && now && { cx: now.cx, cy: now.cy, k: base.k * now.zoom };

  const walking = useJourney(world, "map", currentNodeId, nodeAt(world, currentNodeId));

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const travel = useRef(0);

  const change = useCallback((next: { cx: number; cy: number; zoom: number }) => {
    setMoved({
      cx: Math.max(land.left - 40, Math.min(land.right + 40, next.cx)),
      cy: Math.max(land.top - 40, Math.min(land.bottom + 40, next.cy)),
      zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next.zoom)),
    });
  }, [land]);

  /** 以手指中間那一點為中心縮放 */
  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || !now || !view || !base) return;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, now.zoom * factor));
    const dx = clientX - rect.left - rect.width / 2, dy = clientY - rect.top - rect.height / 2, k = base.k * zoom;
    change({ cx: now.cx + dx / view.k - dx / k, cy: now.cy + dy / view.k - dy / k, zoom });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const last = pointers.current.get(e.pointerId);
    if (!last || !now || !view) return;
    const other = Array.from(pointers.current).find(([id]) => id !== e.pointerId)?.[1];
    const point = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, point);
    travel.current += Math.hypot(point.x - last.x, point.y - last.y);
    if (other) {
      const before = Math.hypot(last.x - other.x, last.y - other.y), after = Math.hypot(point.x - other.x, point.y - other.y);
      if (before > 8) zoomAt((point.x + other.x) / 2, (point.y + other.y) / 2, after / before);
      return;
    }
    change({ ...now, cx: now.cx - (point.x - last.x) / view.k, cy: now.cy - (point.y - last.y) / view.k });
  };
  const drop = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); };

  return (
    <div ref={ref} className="ink-board" data-live="true"
      onPointerDown={e => { if (!pointers.current.size) travel.current = 0; pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); }}
      onPointerMove={onPointerMove} onPointerUp={drop} onPointerCancel={drop} onPointerLeave={drop}
      onWheel={e => zoomAt(e.clientX, e.clientY, e.deltaY > 0 ? 0.9 : 1.1)}
    >
      {frame && view && now && (
        <InkMap world={world} view={view} frame={frame} detail="full" depth={now.zoom >= NAME_ALL ? 3 : now.zoom >= NAME_MORE ? 2 : 1} label={`${world.skeleton.world.name}的地圖`}
          currentNodeId={currentNodeId} goalId={goalId} selectedNodeId={selectedNodeId} discovered={discoveredNodes} visited={visitedNodes} people={people} walking={walking}
          onNodeClick={onNodeClick && (id => { if (travel.current < 8) onNodeClick(id); })} />
      )}
    </div>
  );
}
