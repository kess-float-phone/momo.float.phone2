// 自己的照片當桌布：每個字選深字或淺字，不夠清楚才加字影
import test from "node:test";
import assert from "node:assert/strict";
import { chooseInks, contrast, cover, crop, glyphHalo, haloNeed, HALOS, INKS, luminance, placeWallpaper, soften, textHalo, type Ink, type InkUnit, type Pixels, type Rgb } from "../../lib/wallpaper-ink";
import { DEFAULT_THEME_PROFILE, normalizeThemeProfile } from "../../lib/theme-types";

const paint = (width: number, height: number, at: (x: number, y: number) => Rgb): Pixels => {
    const data = new Float32Array(width * height * 3);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 3);
    return { width, height, data };
};
const flat = (value: number) => paint(8, 4, () => [value, value, value]);
const unit = (row: string, light: number, dark: number): InkUnit => ({ row, need: { light, dark } });
const FIT = { opacity: 1, scale: 100, x: 50, y: 50, blur: 0 };
const SCREEN = { width: 402, height: 874 };

test("亮的地方深字、暗的地方白字就夠，都不用加字影", () => {
    assert.equal(haloNeed(flat(245), "dark"), 0);
    assert.ok(haloNeed(flat(245), "light") > 0.4);
    assert.equal(haloNeed(flat(25), "light"), 0);
    assert.ok(haloNeed(flat(25), "dark") > 0.4);
});

test("要加的量剛好過 4.5：加了就夠，少一點就不夠", () => {
    for (const ink of ["light", "dark"] as Ink[]) for (const value of [90, 130, 160, 200]) {
        const need = haloNeed(flat(value), ink);
        const read = (veil: number) => contrast(luminance(INKS[ink]), luminance(HALOS[ink].map(halo => value + (halo - value) * veil) as unknown as Rgb));
        assert.ok(read(need) >= 4.5);
        if (need > 0.05) assert.ok(read(need - 0.05) < 4.9);
    }
});

test("看最不利的那一塊，不是整塊的平均", () => {
    // 白字：九成很暗，一成全白，平均起來夠清楚，但那個字看不到
    assert.ok(haloNeed(paint(20, 10, x => x >= 18 ? [255, 255, 255] : [20, 20, 20]), "light") > 0.4);
    // 零星一兩個亮點不算
    assert.equal(haloNeed(paint(20, 10, (x, y) => x === 3 && y === 3 ? [255, 255, 255] : [20, 20, 20]), "light"), 0);
});

test("整頁同一個顏色就讀得到時，不會有兩種顏色", () => {
    assert.deepEqual(chooseInks([unit("1", 0.5, 0), unit("1", 0.5, 0), unit("2", 0.4, 0.05)]), ["dark", "dark", "dark"]);
    // 兩種都讀得到：維持原本的白字
    assert.deepEqual(chooseInks([unit("1", 0, 0), unit("2", 0, 0)]), ["light", "light"]);
    assert.deepEqual(chooseInks([]), []);
});

test("上亮下暗：一列一列選", () => {
    assert.deepEqual(
        chooseInks([unit("1", 0.55, 0), unit("1", 0.55, 0), unit("2", 0, 0.55), unit("2", 0, 0.55)]),
        ["dark", "dark", "light", "light"],
    );
});

test("一列的左段或右段整段不一樣才換色，零星的加字影", () => {
    const calm = unit("1", 0, 0.5);
    const bright = unit("1", 0.55, 0);
    assert.deepEqual(chooseInks([calm, calm, calm, bright]), ["light", "light", "light", "light"]);
    assert.deepEqual(chooseInks([calm, calm, bright, bright]), ["light", "light", "dark", "dark"]);
    assert.deepEqual(chooseInks([calm, bright, calm, bright]), ["light", "light", "light", "light"]);
});

test("兩種都要加暈的花照片、中間亮度的照片用白字", () => {
    assert.deepEqual(chooseInks([unit("1", 0.28, 0.05), unit("1", 0.3, 0.08)]), ["light", "light"]);
    assert.deepEqual(chooseInks([unit("1", 0.5, 0.5), unit("1", 0.45, 0.4)]), ["light", "light"]);
});

test("照片的擺法跟桌布一樣：cover 置中、位置、縮放、模糊外擴", () => {
    const near = (box: object, want: object) => {
        for (const [key, value] of Object.entries(want)) assert.ok(Math.abs((box as Record<string, number>)[key] - value) < 0.01, `${key} ${JSON.stringify(box)}`);
    };
    // 橫的照片：高度填滿，左右各切掉一樣多
    near(placeWallpaper({ width: 2000, height: 1000 }, SCREEN, FIT), { width: 1748, height: 874, x: (402 - 1748) / 2, y: 0 });
    near(placeWallpaper({ width: 2000, height: 1000 }, SCREEN, { ...FIT, x: 0 }), { x: 0 });
    near(placeWallpaper({ width: 2000, height: 1000 }, SCREEN, { ...FIT, x: 100 }), { x: 402 - 1748 });
    // 縮放是寬度的幾成
    near(placeWallpaper({ width: 1000, height: 1000 }, SCREEN, { ...FIT, scale: 50, y: 0 }), { width: 201, height: 201, x: 100.5, y: 0 });
    // 模糊時往外擴兩倍半徑
    near(placeWallpaper({ width: 1000, height: 1000 }, SCREEN, { ...FIT, blur: 10 }), { height: 914, y: -20 });
});

test("玻璃、白層疊上去之後才算", () => {
    const glass = cover(flat(255), [65, 78, 128], 0.38);
    assert.ok(Math.abs(glass.data[0] - 182.8) < 0.1);
    assert.equal(haloNeed(glass, "dark"), 0);
    assert.equal(cover(glass, [0, 0, 0], 0), glass);
});

test("裁切只留看得到的，模糊不改平均亮度", () => {
    const half = paint(20, 10, x => x < 10 ? [0, 0, 0] : [255, 255, 255]);
    const right = crop(half, { x: 10, y: 2, width: 50, height: 3 });
    assert.deepEqual([right.width, right.height, right.data[0]], [10, 3, 255]);
    assert.equal(crop(half, { x: 99, y: 99, width: 5, height: 5 }).width, 1);
    const soft = soften(half, 3);
    const mean = soft.data.reduce((sum, value) => sum + value, 0) / soft.data.length;
    assert.ok(Math.abs(mean - 127.5) < 1);
    assert.ok(soft.data[9 * 3] > 60 && soft.data[9 * 3] < 128);
});

test("不需要就沒有字影，需要越多越濃", () => {
    assert.equal(textHalo("light", 0), "none");
    assert.equal(glyphHalo("dark", 0), "none");
    const alpha = (value: string) => Number(/\/ ([\d.]+)\)/.exec(value)?.[1]);
    assert.ok(alpha(textHalo("light", 0.2)) < alpha(textHalo("light", 0.5)));
    assert.ok(alpha(glyphHalo("light", 0.2)) < alpha(glyphHalo("light", 0.5)));
    assert.match(textHalo("dark", 0.3), /255 255 255/);
});

test("桌布不透明度：新的預設 100%，存過的數值照舊", () => {
    assert.equal(DEFAULT_THEME_PROFILE.wallpaperOpacity, 1);
    assert.equal(normalizeThemeProfile({}).wallpaperOpacity, 1);
    assert.equal(normalizeThemeProfile({ wallpaperOpacity: 0.9 }).wallpaperOpacity, 0.9);
    assert.equal(normalizeThemeProfile({ wallpaperOpacity: 0.5 }).wallpaperOpacity, 0.5);
    assert.equal(normalizeThemeProfile({ wallpaperOpacity: 0 }).wallpaperOpacity, 0);
});
