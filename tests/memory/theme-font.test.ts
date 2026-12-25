// 字體模式：舊主題存著舊預設字型時也要切得動；選過模式優先於美化包，上傳字型最優先。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FONT_FAMILY, normalizeThemeProfile } from "../../lib/theme-types";
import { TYPE_MODE_KEY, fontDecision, specifiedFontFamily } from "../../lib/theme-font";

const OLD = '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "SF Pro Text", "Inter", "Segoe UI", sans-serif';
const MODES = ["mixed", "sans", "serif"];
const decide = (raw: Record<string, unknown>, uploaded = false) => {
  const theme = normalizeThemeProfile(raw);
  return fontDecision(uploaded, theme, theme.cssOverrides);
};

test("存過舊預設字型的主題，當成沒指定字型", () => {
  assert.equal(normalizeThemeProfile({ fontFamily: OLD }).fontFamily, DEFAULT_FONT_FAMILY);
  assert.equal(decide({ fontFamily: OLD }), "default");
  assert.equal(decide({}), "default");
  for (const mode of MODES) assert.equal(decide({ fontFamily: OLD, cssOverrides: { [TYPE_MODE_KEY]: mode } }), "mode");
});

test("美化包有設字型：沒選過模式照美化包，選過就照模式", () => {
  for (const pack of [
    { globalCustomCSS: ":root { --app-font-family: \"Pack Font\", serif; }" },
    { cssOverrides: { "--app-font-family": "\"Pack Font\", serif" } },
    { fontFamily: "\"Pack Font\", serif" },
  ] as Record<string, unknown>[]) {
    const theme = normalizeThemeProfile(pack);
    assert.equal(specifiedFontFamily(theme, theme.cssOverrides), "\"Pack Font\", serif");
    assert.equal(decide(pack), "specified");
    for (const mode of MODES) {
      assert.equal(decide({ ...pack, cssOverrides: { ...(pack.cssOverrides as object), [TYPE_MODE_KEY]: mode } }), "mode");
    }
  }
});

test("上傳字型一直最優先", () => {
  for (const mode of MODES) assert.equal(decide({ fontFamily: OLD, cssOverrides: { [TYPE_MODE_KEY]: mode } }, true), "upload");
});
