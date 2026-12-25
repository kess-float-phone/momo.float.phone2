// 冒險地圖的地名排版：大地名先占位，小地名找旁邊的空位放，不疊在別的名字上。

export type MapLabelInput = { x: number; y: number; text: string; size: number; spacing: number };
export type MapLabelBox = { left: number; top: number; right: number; bottom: number };

/** 中日韓字約等於字級寬，其餘約六成；取大概值就夠判斷重疊 */
export function labelWidth(text: string, size: number, spacing: number): number {
  let width = 0;
  for (const char of text) width += (char.charCodeAt(0) > 0x2e7f ? size : size * 0.62) + spacing;
  return width;
}

export function centeredLabelBox(label: MapLabelInput): MapLabelBox {
  const half = labelWidth(label.text, label.size, label.spacing) / 2;
  return { left: label.x - half, right: label.x + half, top: label.y - label.size, bottom: label.y + label.size * 0.25 };
}

const overlapArea = (a: MapLabelBox, b: MapLabelBox) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * 依序替每個點找位置（回傳文字左下角的座標）。先試右上，再試其他方位；
 * 都有重疊就選疊最少的，名字不會不見。
 */
export function placeNodeLabels(nodes: MapLabelInput[], taken: MapLabelBox[]): { x: number; y: number }[] {
  const boxes = [...taken];
  return nodes.map(node => {
    const width = labelWidth(node.text, node.size, node.spacing);
    const rows = [-7, node.size + 5, node.size * 0.36, -node.size - 9, node.size * 2 + 8];
    let best: { x: number; y: number; box: MapLabelBox; area: number } | null = null;
    for (const dy of rows) {
      for (const dx of [9, -9 - width, -width / 2]) {
        // 正中間同一行會壓在點上
        if (dy === rows[2] && dx === -width / 2) continue;
        const x = node.x + dx, y = node.y + dy;
        const box = { left: x, right: x + width, top: y - node.size, bottom: y + node.size * 0.25 };
        const area = boxes.reduce((sum, other) => sum + overlapArea(box, other), 0);
        if (!best || area < best.area) best = { x, y, box, area };
        if (area === 0) break;
      }
      if (best?.area === 0) break;
    }
    boxes.push(best!.box);
    return { x: best!.x, y: best!.y };
  });
}
