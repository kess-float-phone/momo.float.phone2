import test from "node:test";
import assert from "node:assert/strict";
import { HOME_GLASS_VEIL_MAX, ownsPalette, readWallpaperTone } from "../../lib/home-glass";

const fill = (...colors: number[][]) => colors.flatMap(([r, g, b]) => Array.from({ length: 50 }, () => [r, g, b, 255])).flat();

test("白色桌布用深字，而且不用再蓋東西", () => {
    assert.deepEqual(readWallpaperTone(fill([250, 250, 250])), { tone: "light", veil: 0 });
});

test("暗色桌布用淺字，不再壓暗", () => {
    assert.deepEqual(readWallpaperTone(fill([24, 30, 52])), { tone: "dark", veil: 0 });
});

test("黑白對半的桌布挑一邊，柔化不超過上限", () => {
    const { veil } = readWallpaperTone(fill([255, 255, 255], [0, 0, 0]));
    assert.ok(veil > 0.2 && veil <= HOME_GLASS_VEIL_MAX);
});

test("改過整支手機的配色才照使用者的顏色", () => {
    assert.equal(ownsPalette(":root {\n  --app-font-family: x;\n  --c-desktop-icon: #fff;\n  --c-card-border: #ddd;\n}"), false);
    assert.equal(ownsPalette(":root {\n  --c-panel: #ffeedd;\n}"), true);
    assert.equal(ownsPalette("html[data-x] { --c-text : #333 }"), true);
    assert.equal(ownsPalette(".chat-app { --c-text: #333 }"), false);
    assert.equal(ownsPalette(".phone-shell .chat-app { --c-text: #333 }"), false);
    assert.equal(ownsPalette("/* :root { --c-text: red } */"), false);
});
