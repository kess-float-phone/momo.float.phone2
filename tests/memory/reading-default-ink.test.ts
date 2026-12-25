import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_READING_APPEARANCE, isDefaultReadingTextColor } from "../../lib/reading-appearance";

test("閱讀文字顏色：沒選過才跟深淺色換，選過的照用", () => {
  assert.equal(isDefaultReadingTextColor(DEFAULT_READING_APPEARANCE.textColor), true);
  assert.equal(isDefaultReadingTextColor(" #111111 "), true);
  assert.equal(isDefaultReadingTextColor("#121212"), false);
  assert.equal(isDefaultReadingTextColor("#f0e6d2"), false);
});
