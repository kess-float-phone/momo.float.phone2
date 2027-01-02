// 把每個入口真的會送出的整份存下來比改前改後：OUT=檔案 npx tsx --test scripts/qa/prompt-health.test.ts
import "../../tests/memory/helpers/env";
import "../../tests/memory/helpers/kv-real";
import "../../lib/dwelling-storage"; // 先讀：棲所照「沒有資料庫」走，拿得到空房間
import "../../tests/memory/helpers/fake-idb";
import test from "node:test";
import { writeFileSync } from "node:fs";
import { setupHeavy } from "./prompt-health-setup";
import { entries, runEntry, type Sent } from "./prompt-health-entries";

test("重度資料跑過每個入口", async () => {
  await setupHeavy();
  const out: Sent[] = [];
  for (const entry of await entries()) out.push(await runEntry(entry));
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(out));
  setTimeout(() => process.exit(0), 500).unref(); // 有的 App 會留著計時器
});
