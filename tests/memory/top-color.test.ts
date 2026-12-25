// 狀態列取色：看得懂瀏覽器算完的各種寫法，漸層取最上緣正中的顏色
import test from "node:test";
import assert from "node:assert/strict";
import { gradientTopColor, parseAnyColor } from "../../lib/top-color";
import { tintOver } from "../../lib/ios-status-bar-edge";
import { parseStatusBarColor, translateYOf } from "../../lib/ios-status-bar-edge";

const near = (actual: readonly number[] | null, expected: number[]) => {
    assert.ok(actual);
    expected.forEach((value, i) => assert.ok(Math.abs(actual![i] - value) <= (i === 3 ? 0.02 : 2), `${actual} ≠ ${expected}`));
};

test("顏色：rgb、百分比透明度、color(srgb) 都讀得懂", () => {
    near(parseAnyColor("rgb(22 37 76 / 58%)"), [22, 37, 76, 0.58]);
    near(parseAnyColor("rgba(1, 2, 3, 0.5)"), [1, 2, 3, 0.5]);
    near(parseAnyColor("color(srgb 0.1 0.2 0.3 / 0.4)"), [25.5, 51, 76.5, 0.4]);
    near(parseStatusBarColor("color(srgb 1 1 1)"), [255, 255, 255, 1]);
    assert.equal(parseStatusBarColor("inherit-nothing"), null);
});

test("直線漸層：由上往下取第一個；斜的取正中；由下往上取最後一個", () => {
    near(gradientTopColor("linear-gradient(rgb(10, 20, 30), rgb(200, 200, 200))", 402, 812), [10, 20, 30, 1]);
    near(gradientTopColor("linear-gradient(0deg, rgb(0, 0, 0), rgb(200, 100, 50))", 402, 812), [200, 100, 50, 1]);
    near(gradientTopColor("linear-gradient(90deg, rgb(0, 0, 0), rgb(200, 100, 50))", 402, 812), [100, 50, 25, 1]);
    near(gradientTopColor("linear-gradient(to right, rgb(0, 0, 0) 0%, rgb(200, 100, 50) 100%)", 402, 812), [100, 50, 25, 1]);
});

test("淡出到透明：顏色不變灰，只變淡", () => {
    near(gradientTopColor("linear-gradient(90deg, rgb(200, 0, 0), rgba(0, 0, 0, 0))", 402, 812), [200, 0, 0, 0.5]);
});

test("圓形漸層：圓心在下面的，上緣是最後一個顏色；圓心在上緣的是第一個", () => {
    near(gradientTopColor("radial-gradient(58% 45% at 98% 88%, rgba(248, 154, 83, 0.28), rgba(0, 0, 0, 0) 86%)", 402, 812), [0, 0, 0, 0]);
    // 工坊右上角的光暈：正中離圓心 131px，半徑 240px 的七成就淡完
    near(gradientTopColor("radial-gradient(240px at calc(100% - 70px) 20px, rgba(115, 89, 230, 0.07) 0%, rgba(0, 0, 0, 0) 70%)", 402, 96), [115, 89, 230, 0.015]);
    near(gradientTopColor("radial-gradient(80% 50% at 50% 0%, rgb(10, 20, 30), rgb(255, 255, 255))", 402, 812), [10, 20, 30, 1]);
});

test("小花紋和讀不懂的不算", () => {
    assert.equal(gradientTopColor("radial-gradient(rgb(0, 0, 0) 0.8px, rgba(0, 0, 0, 0) 1px)", 402, 812, 1, "9px 9px"), null);
    assert.equal(gradientTopColor("url(a.png)", 402, 812), null);
});

test("用 transform 拉走的幕：讀得到往上移了多少", () => {
    assert.equal(translateYOf("none"), 0);
    assert.equal(translateYOf("matrix(1, 0, 0, 1, 0, -410.06)"), -410.06);
    assert.equal(translateYOf("matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, -20, 0, 1)"), -20);
    assert.equal(translateYOf("translateY(-101%)"), 0);
});

test("只染色的濾鏡：換色相、明暗照底下，跟瀏覽器畫的一樣", () => {
    const lum = (c: readonly number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    for (const backing of [[120, 140, 160, 1], [250, 240, 235, 1], [5, 8, 12, 1]] as [number, number, number, number][]) {
        const out = tintOver([16, 41, 71, 1], backing);
        assert.ok(Math.abs(lum(out) - lum(backing)) < 0.5);
        assert.ok(out.every(v => v >= -0.01 && v <= 255.01));
        assert.ok(out[2] >= out[0]);
    }
});
