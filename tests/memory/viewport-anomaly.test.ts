import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { appRootProblems, FULL_SCREEN_PHONE_QUERY } from "../../components/viewport-diagnostic";

test("電腦上的手機外框版面：App 高度和視窗不同不算異常", () => {
  assert.deepEqual(appRootProblems({ height: 930, top: 0 }, 874, false), []);
  assert.deepEqual(appRootProblems({ height: 930, top: 24 }, 874, false), []);
});

test("全螢幕手機版面：App 高度或頂端不對仍會回報", () => {
  assert.equal(appRootProblems({ height: 930, top: 0 }, 874, true).length, 1);
  assert.equal(appRootProblems({ height: 874, top: 62 }, 874, true).length, 1);
  assert.deepEqual(appRootProblems({ height: 875, top: 0 }, 874, true), []);
  assert.deepEqual(appRootProblems(undefined, 874, true), []);
});

test("判斷條件和 phone-shell.css 的全螢幕手機版面一致", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../../styles/phone-shell.css", import.meta.url), "utf8");
  assert.ok(css.includes(`@media ${FULL_SCREEN_PHONE_QUERY}`));
});
