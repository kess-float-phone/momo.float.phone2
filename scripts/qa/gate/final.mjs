// check-all 的最後一關：該有的每一項都要在，而且都是「成功」。被取消、被跳過、少一項都不算過。
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const JOBS = ["rules", "types", "build", "prompts", "tests"];
export function verdict(needs, jobs = JOBS) {
  const names = new Set([...jobs, ...Object.keys(needs)]);
  return [...names].filter(name => needs[name]?.result !== "success").map(name => `${name}：${needs[name]?.result ?? "沒有這一項"}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bad = verdict(JSON.parse(process.env.NEEDS || "{}")), text = bad.length ? `### 沒過\n${process.env.DRAFT === "true" ? "草稿只跑 rules 和 types，標成可以合併才跑完整的。\n" : ""}${bad.map(one => `- ${one}`).join("\n")}` : `### 全過\n${JOBS.join("、")}`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exit(bad.length ? 1 : 0);
}
