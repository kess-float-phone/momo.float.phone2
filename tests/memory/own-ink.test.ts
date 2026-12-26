// 使用者只鋪底、沒寫字色時自動選深字或淺字
import test from "node:test";
import assert from "node:assert/strict";
import { flatten, inkColor, inkOn } from "../../lib/own-ink";
import { contrast, luminance, PHOTO_GLASS } from "../../lib/photo-tone";

test("米色、粉紅底用深字，深藍、深粉底用淺字", () => {
  assert.equal(inkOn([243, 230, 208]), "dark");
  assert.equal(inkOn([232, 160, 180]), "dark");
  assert.equal(inkOn([42, 26, 34]), "light");
  assert.equal(inkOn([59, 74, 107]), "light");
  assert.equal(inkColor("dark"), "rgb(30 38 56)");
});

test("任何灰階底，選出來的字色都是兩個裡比較清楚的，最差也有 3.5", () => {
  for (let v = 0; v <= 255; v++) {
    const under = luminance(v, v, v);
    const picked = contrast(under, luminance(...PHOTO_GLASS[inkOn([v, v, v]) === "dark" ? "light" : "dark"].ink));
    assert.ok(picked >= 3.5, `${v}: ${picked}`);
  }
});

test("半透明的底疊在天空上算；太透就知道不算鋪底", () => {
  assert.deepEqual(flatten([[255, 255, 255, 1]], false), { rgb: [255, 255, 255], solid: 1 });
  assert.ok(flatten([[243, 230, 208, 0.12]], false).solid < 0.35);
  assert.equal(inkOn(flatten([[255, 255, 255, 0.55]], false).rgb), "dark");
  // 兩層各一半：上面那層佔一半，下面佔四分之一
  assert.equal(flatten([[0, 0, 0, 0.5], [0, 0, 0, 0.5]], true).solid, 0.75);
});
