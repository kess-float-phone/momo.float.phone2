import test from "node:test";
import assert from "node:assert/strict";
import { drawInkScene, travelledRoutes } from "../../lib/map-ink";
import { INK_STAMPS } from "../../lib/map-ink-stamps";
import type { MapGenerationOutput } from "../../lib/map-engine";

const square = (l: number, t: number, r: number, b: number) => `M ${l} ${t} L ${r} ${t} L ${r} ${b} L ${l} ${b} Z`;
const map = {
    gridWidth: 60, gridHeight: 45, scale: 10,
    regionPaths: [{ id: "a", path: square(100, 80, 480, 380), color: "" }], outerContourPath: square(100, 80, 480, 380),
    contourPath: "", topoRects: [], rivers: [{ path: "M 300 100 L 320 180 L 300 260", width: 2 }], lakes: [], subBorders: [], subLabels: [],
    trunkRoutes: [{ path: "M 180 300 L 260 280 L 380 300" }], branchL2Routes: [{ path: "M 180 300 L 200 340 L 240 350" }], branchL3Routes: [],
    l1Nodes: [{ id: "a", x: 180, y: 300, nameCn: "霧港", nameEn: "" }, { id: "b", x: 380, y: 300, nameCn: "松嶺", nameEn: "" }],
    l2Nodes: [{ x: 240, y: 350, name: "燈塔", regionIdx: 0 }], l3Nodes: [],
    edges: [["b", "a"], ["a", "l2_0"]], header: "", title: "",
} as MapGenerationOutput;

test("冒險手繪地圖：同一份存檔每次畫出來一樣，而且真的有畫東西", () => {
    const a = drawInkScene(map, ["mountainous"]), b = drawInkScene(map, ["mountainous"]);
    assert.deepEqual(a, b);
    assert.ok(a.layers.reduce((sum, layer) => sum + layer.d.length, 0) > 5000);
    // 山是整片的：至少五座，全部用得到圖上真的有的圖章，腳都踩在陸地範圍裡
    const hills = a.stamps.filter(spot => INK_STAMPS[spot.name].kind === "hill");
    assert.ok(hills.length >= 5);
    for (const { x, y } of hills) assert.ok(x > 60 && x < 520 && y > 60 && y < 420);
    assert.equal(a.layers.some(layer => /NaN|undefined|Infinity/.test(layer.d)), false);
});

test("冒險手繪地圖：只有真的走過、而且有路相通的才畫成走過的路", () => {
    assert.deepEqual(travelledRoutes(map, ["a"]), []);
    assert.deepEqual(travelledRoutes(map, ["b", "a"]), [map.trunkRoutes[0].path]);
    assert.deepEqual(travelledRoutes(map, ["b", "l2_0"]), []);
    assert.deepEqual(travelledRoutes(map, ["b", "a", "l2_0"]), [map.trunkRoutes[0].path, map.branchL2Routes[0].path]);
});
