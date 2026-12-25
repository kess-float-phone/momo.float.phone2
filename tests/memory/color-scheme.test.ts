// 深淺色：沒選過不動；美化包在管就不搶；開頁前的 script 跟正式邏輯一致。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { COLOR_SCHEME_BOOT_SCRIPT, COLOR_SCHEME_KEY, isManagedByPack, parseColorScheme, resolvesToDark } from "../../lib/color-scheme";

function boot(stored: string | null, systemDark: boolean): Record<string, string> {
  const attrs: Record<string, string> = {};
  const root = { setAttribute: (k: string, v: string) => { attrs[k] = v; }, classList: { add: (c: string) => { attrs.class = c; } } };
  new Function("localStorage", "document", "matchMedia", COLOR_SCHEME_BOOT_SCRIPT)(
    { getItem: (key: string) => (key === COLOR_SCHEME_KEY ? stored : null) }, { documentElement: root }, () => ({ matches: systemDark }));
  return attrs;
}

test("沒選過就維持原樣，手機是深色也不變", () => {
  assert.equal(resolvesToDark(null, true), false);
  assert.deepEqual(boot(null, true), {});
});

test("開頁前的 script 跟正式邏輯一致", () => {
  for (const raw of [null, "auto", "light", "dark", "壞掉的值"]) {
    for (const system of [true, false]) {
      assert.equal("data-float-dark" in boot(raw, system), resolvesToDark(parseColorScheme(raw), system), `${raw} ${system}`);
    }
  }
});

test("美化包在管深淺色時不搶", () => {
  assert.equal(isManagedByPack(null), false);
  assert.equal(isManagedByPack("app"), false);
  assert.equal(isManagedByPack("chat moments desktop"), true);
});
