// 設定首頁：前四張卡照使用者排的順序，每一列只出現一次，一列都不能不見
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("components/phone-settings-app.tsx", "utf8");
test("設定首頁的卡片和先後", () => {
  const cards = [...page.matchAll(/settings-menu-section-title">([^<]+)<\/h3>([\s\S]*?)<\/section>/g)].map(m => [m[1], [...m[2].matchAll(/linkRow\("(\w+)"/g)].map(row => row[1]).join(" ")]);
  assert.deepEqual(cards, [
    ["模型與 API", "api voice imageGeneration binding"],
    ["生成與主動", "presets worldbook regex length autoApi"],
    ["角色與我", "identity realworld toolbox characterView agentComputer"],
    ["這台裝置", ""],
    ["通知與懸浮球", "notification"],
    ["資料與備份", "data cloud"],
    ["進階與關於", "whatsNew about"],
  ]);
  assert.match(page, /id: "autoApi"[^}]*label: "主動功能", desc: "他會自己做的事，會自動用到 API"/);
});
