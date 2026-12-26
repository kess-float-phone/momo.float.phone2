// 自己放背景圖：看圖選玻璃、算厚度
import test from "node:test";
import assert from "node:assert/strict";
import { contrast, glassFor, luminance, MAX_VEIL, mistFor, nightGlass, PHOTO_GLASS, photoKey, safeGlass, veilFor, visiblePixels, type PhotoSample } from "../../lib/photo-tone";

type Rgb = [number, number, number];
const paint = (width: number, height: number, at: (x: number, y: number) => Rgb): PhotoSample => {
    const data: number[] = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.push(...at(x, y), 255);
    return { width, height, data };
};
const SCREEN = 402 / 874;
const of = (color: (x: number, y: number) => Rgb, night = false) => glassFor(visiblePixels(paint(40, 87, color), SCREEN), night);
/** 這塊玻璃蓋上去之後字的對比 */
const read = (pixel: Rgb, tone: "light" | "dark", veil: number) => {
    const { glass, ink } = PHOTO_GLASS[tone];
    const under = pixel.map((value, i) => value + (glass[i] - value) * veil) as Rgb;
    return contrast(luminance(...under), luminance(...ink));
};

test("淺色模式：亮的圖用很薄的白玻璃，暗的圖用很薄的暗玻璃", () => {
    const bright = of(() => [244, 240, 232]);
    assert.deepEqual([bright.tone, bright.veil, bright.halo], ["light", PHOTO_GLASS.light.min, 0]);
    const dark = of(() => [20, 26, 36]);
    assert.deepEqual([dark.tone, dark.lift, dark.halo], ["dark", true, 0]);
    // 夠暗就用薄薄一層白，白字還是讀得到
    assert.ok(contrast(luminance(...[20, 26, 36].map(v => v + (255 - v) * dark.veil) as Rgb), luminance(...PHOTO_GLASS.dark.ink)) >= 4.5);
    assert.equal(of(() => [120, 120, 130], true).lift, false);
});

test("淺色模式：整張偏暗、只有一小塊亮的圖用暗玻璃，不會變成灰塊", () => {
    assert.equal(of((_, y) => y > 30 && y < 40 ? [200, 195, 200] : [12, 14, 16]).tone, "dark");
});

test("深色模式：圖本來就亮才用白玻璃，中間亮度和暗的圖還是暗玻璃", () => {
    const bright = of(() => [244, 240, 232], true);
    assert.deepEqual([bright.tone, bright.veil, bright.halo, bright.color], ["light", PHOTO_GLASS.light.min, 0, null]);
    for (const v of [20, 90, 130, 160, 180]) assert.equal(of(() => [v, v, v], true).tone, "dark");
    // 海邊：下半是很亮的沙灘，上半的海中等亮，暗玻璃在沙灘上會變灰塊
    assert.equal(of((_, y) => y < 40 ? [30, 140, 175] : [205, 210, 220], true).tone, "light");
    // 很花的圖白字深字都要蓋很厚，照深色模式用暗玻璃
    assert.equal(of((x, y) => ((x >> 2) + (y >> 2)) % 2 ? [250, 250, 250] : [8, 8, 8], true).tone, "dark");
    assert.equal(safeGlass(true).tone, "dark");
    assert.equal(safeGlass(false).tone, "light");
});

test("臨界值附近不會來回換：沿用上次選的", () => {
    const edge = visiblePixels(paint(40, 87, () => [193, 193, 193]), SCREEN);
    assert.equal(glassFor(edge, true, "light").tone, "light");
    assert.equal(glassFor(edge, true, "dark").tone, "dark");
});

test("很花的圖才在泡泡裡鋪柔焦；糊開後字在哪裡都讀得到，還留著圖的顏色", () => {
    const flat = visiblePixels(paint(40, 87, (_, y) => [240 - y, 200, 180 + y / 2]), SCREEN);
    assert.equal(mistFor(flat, glassFor(flat, false)), null);
    assert.equal(mistFor([], safeGlass(false)), null);
    const busy = visiblePixels(paint(160, 348, (x, y) => ([[250, 210, 60], [20, 60, 90], [217, 59, 74], [255, 255, 255], [17, 17, 17]] as Rgb[])[((x >> 3) * 7 + (y >> 3) * 3) % 5]), SCREEN);
    for (const night of [false, true]) {
        const glass = glassFor(busy, night);
        const mist = mistFor(busy, glass);
        assert.ok(mist);
        assert.equal(mist.pixels.length, busy.length);
        const text = luminance(...PHOTO_GLASS[glass.tone].ink);
        const poor = mist.pixels.filter(pixel => contrast(luminance(...pixel), text) < 4.5).length;
        assert.ok(poor <= mist.pixels.length * 0.01);
        assert.ok(mist.pixels.some(pixel => Math.max(...pixel) - Math.min(...pixel) > 20));
    }
});

test("花的圖比乾淨的圖厚，但不超過上限；全黑全白之間最不利的地方也讀得到", () => {
    const busy = of((x, y) => ((x >> 2) + (y >> 2)) % 2 ? [250, 250, 250] : [8, 8, 8]);
    assert.ok(busy.veil > 0.4 && busy.veil <= MAX_VEIL);
    assert.ok(read([8, 8, 8], busy.tone, busy.veil) >= 4.5);
    assert.ok(read([250, 250, 250], busy.tone, busy.veil) >= 4.5);
});

test("深色模式配又亮又花的圖：到上限還不夠就加暗暈", () => {
    const glass = of((x, y) => ((x >> 2) + (y >> 2)) % 2 ? [255, 255, 255] : [8, 8, 8], true);
    assert.equal(glass.veil, MAX_VEIL);
    assert.ok(glass.halo > 0);
});

test("厚度是剛好讀得到的最少量", () => {
    for (const pixel of [[120, 90, 60], [200, 40, 60], [10, 60, 120]] as Rgb[]) for (const tone of ["light", "dark"] as const) {
        const veil = veilFor(pixel, tone, 4.5);
        assert.ok(read(pixel, tone, veil) >= 4.49);
        if (veil > 0.02) assert.ok(read(pixel, tone, veil - 0.02) < 4.5);
    }
});

test("照 cover、置中取樣：橫的圖只看中間那一條", () => {
    const wide = paint(400, 100, x => Math.abs(x - 200) < 30 ? [250, 250, 250] : [0, 0, 0]);
    assert.ok(visiblePixels(wide, SCREEN).every(([r]) => r === 250));
    assert.equal(visiblePixels(wide, SCREEN).length, 24 * 52);
    assert.deepEqual(visiblePixels(paint(2, 2, () => [0, 0, 0]), 0), []);
});

test("透明的地方當成白底；沒有像素就用保守值", () => {
    const clear = visiblePixels({ width: 1, height: 1, data: [0, 0, 0, 0] }, 1);
    assert.deepEqual(clear[0], [255, 255, 255]);
    assert.deepEqual(glassFor([], false), safeGlass(false));
});

test("整張塞在字串裡的圖用指紋認，不同圖不會撞在一起", () => {
    const a = `data:image/png;base64,${"A".repeat(4000)}`;
    assert.ok(photoKey(a).length < 400);
    assert.notEqual(photoKey(a), photoKey(a.replace(/A$/, "B")));
    assert.equal(photoKey("https://example.com/a.png"), "https://example.com/a.png");
});

test("暗玻璃有顏色：圖淡就跟著淡，沒有顏色就是深灰，濃的跟著圖的色相；最亮的底蓋到上限白字都過 4.5", () => {
    const spread = (glass: readonly number[]) => Math.max(...glass) - Math.min(...glass);
    assert.ok(spread(nightGlass([[128, 128, 128]])) === 0);
    assert.ok(spread(nightGlass([[244, 240, 232]])) <= 4);
    // 灰青的雪山：還是灰青，不會跳成飽和的藍
    const slate = nightGlass([[60, 72, 83]]);
    assert.ok(slate[2] > slate[1] && slate[1] > slate[0] && spread(slate) < slate[2] * 0.45);
    assert.ok(spread(nightGlass([])) < 12);
    const warm = nightGlass([[220, 130, 70], [200, 110, 60]]);
    assert.ok(warm[0] > warm[1] && warm[1] > warm[2]);
    const pink = nightGlass([[240, 150, 200]]);
    assert.ok(pink[0] > pink[2] && pink[2] > pink[1]);
    for (const glass of [PHOTO_GLASS.dark.glass, warm, pink, slate, nightGlass([[90, 200, 120]]), nightGlass([[250, 230, 90]])]) {
        const under = glass.map(value => 255 + (value - 255) * MAX_VEIL) as Rgb;
        assert.ok(contrast(1, luminance(...under)) >= 4.5);
    }
    // 只有暗玻璃才帶顏色
    assert.equal(of(() => [244, 240, 232]).color, null);
    assert.ok(of(() => [150, 146, 140], true).color);
});

test("大半張暗、只有一小塊雪：玻璃薄、字加暗暈，標題列和輸入列看自己後面那一段", () => {
    const snow = (_: number, y: number): Rgb => y > 34 && y < 40 ? [205, 208, 215] : [24, 32, 42];
    {
        const glass = of(snow, true);
        assert.equal(glass.tone, "dark");
        assert.ok(glass.veil <= 0.35 && glass.halo > 0.4 && glass.bars);
        assert.ok(glass.bars.top < 0.2 && glass.bars.bottom < 0.2 && glass.bars.more > 0.3);
    }
    // 雪在最上面：標題列照樣夠厚
    const top = of((_, y) => y < 6 ? [205, 208, 215] : [24, 32, 42], true);
    assert.ok(top.bars && top.bars.top > 0.45 && top.bars.bottom < 0.2);
    // 整張一樣亮、很花的圖照舊
    assert.equal(of(() => [120, 120, 130], true).bars, null);
    assert.equal(of((x, y) => ((x >> 2) + (y >> 2)) % 2 ? [255, 255, 255] : [8, 8, 8], true).bars, null);
});
