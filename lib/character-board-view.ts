// lib/character-board-view.ts
// 角色看板的視角計算（純函式）：只決定畫面看哪裡，不改照片存的座標。

export type BoardView = { x: number; y: number; zoom: number };
export type BoardPoint = { x: number; y: number };
export type BoardSize = { width: number; height: number };

// 照片以左上角定位；直式最長約 270
const PHOTO_W = 170;
const PHOTO_H = 270;
const PAD = 16;
/** 底部工具列浮在畫布上，會蓋住最下面一截 */
const TOOLBAR_H = 96;
/** 再小名字就看不清楚了 */
const MIN_ZOOM = 0.6;

function boundsOf(points: BoardPoint[]) {
  return {
    minX: Math.min(...points.map(p => p.x)) - PAD,
    minY: Math.min(...points.map(p => p.y)) - PAD,
    maxX: Math.max(...points.map(p => p.x)) + PHOTO_W + PAD,
    maxY: Math.max(...points.map(p => p.y)) + PHOTO_H + PAD,
  };
}

/** 全部照片都放得進畫面的視角；要縮到看不清楚才放得下就回 null。 */
function fitAll(size: BoardSize, points: BoardPoint[]): BoardView | null {
  if (points.length === 0) return null;
  const { minX, minY, maxX, maxY } = boundsOf(points);
  const usableH = Math.max(200, size.height - TOOLBAR_H);
  const zoom = Math.min(1, size.width / (maxX - minX), usableH / (maxY - minY));
  if (zoom < MIN_ZOOM) return null;
  return { x: size.width / 2 - zoom * ((minX + maxX) / 2), y: usableH / 2 - zoom * ((minY + maxY) / 2), zoom };
}

/** 沒存過視角時一打開看哪裡：放得下就全部框進來，放不下就從最上面看起、左右盡量不切。 */
export function openingBoardView(size: BoardSize, points: BoardPoint[]): BoardView {
  if (points.length === 0) return { x: 0, y: 0, zoom: 1 };
  const all = fitAll(size, points);
  if (all) return all;
  const { minX, minY, maxX } = boundsOf(points);
  const boxW = maxX - minX;
  const zoom = Math.max(MIN_ZOOM, Math.min(1, size.width / boxW));
  return { x: Math.max(0, (size.width - boxW * zoom) / 2) - minX * zoom, y: -minY * zoom, zoom };
}

export function isPhotoInView(size: BoardSize, view: BoardView, p: BoardPoint): boolean {
  const left = view.x + p.x * view.zoom;
  const top = view.y + p.y * view.zoom;
  return left >= 0 && top >= 0
    && left + PHOTO_W * view.zoom <= size.width
    && top + PHOTO_H * view.zoom <= size.height - TOOLBAR_H;
}

/** 剛放好新照片：已經整張看得到就不動；看不到時，能跟其他人一起框進來就一起框，不行就把新照片擺到畫面最下面。 */
export function viewForNewPhoto(size: BoardSize, view: BoardView, others: BoardPoint[], added: BoardPoint): BoardView {
  if (isPhotoInView(size, view, added)) return view;
  const all = fitAll(size, [...others, added]);
  if (all) return all;
  // 框不下全部：縮到還看得清楚的大小，新照片放在最下面，上面還看得到其他人
  const zoom = MIN_ZOOM;
  const { minX, maxX } = boundsOf([...others, added]);
  const centerX = (maxX - minX) * zoom <= size.width ? (minX + maxX) / 2 : added.x + PHOTO_W / 2;
  return { x: size.width / 2 - zoom * centerX, y: size.height - TOOLBAR_H - zoom * (added.y + PHOTO_H + PAD), zoom };
}
