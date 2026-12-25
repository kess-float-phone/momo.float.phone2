import test from "node:test";
import assert from "node:assert/strict";
import { centeredLabelBox, labelWidth, placeNodeLabels, type MapLabelBox } from "../../lib/map-label-layout";

const box = (pos: { x: number; y: number }, text: string, size: number): MapLabelBox =>
    ({ left: pos.x, right: pos.x + labelWidth(text, size, 1), top: pos.y - size, bottom: pos.y + size * 0.25 });
const hit = (a: MapLabelBox, b: MapLabelBox) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test("冒險地圖地名：小地名避開大地名，也不互相疊", () => {
    const city = centeredLabelBox({ x: 100, y: 126, text: "鹽灣", size: 18, spacing: 2 });
    const nodes = ["沉船礁", "走私碼頭", "燈塔酒館"].map((text, i) => ({ x: 88 + i * 6, y: 122 + i * 5, text, size: 13, spacing: 1 }));
    const boxes = [city, ...placeNodeLabels(nodes, [city]).map((pos, i) => box(pos, nodes[i].text, 13))];
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => assert.equal(hit(a, b), false)));
});

test("冒險地圖地名：旁邊沒東西時照舊放在點的右上；完全沒空位也還是給位置", () => {
    const [free] = placeNodeLabels([{ x: 10, y: 50, text: "斷橋", size: 13, spacing: 1 }], []);
    assert.deepEqual(free, { x: 19, y: 43 });
    const full = [{ left: -999, right: 999, top: -999, bottom: 999 }];
    assert.equal(placeNodeLabels([{ x: 0, y: 0, text: "斷橋", size: 13, spacing: 1 }], full).length, 1);
});
