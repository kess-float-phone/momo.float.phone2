#!/usr/bin/env node

// 微信本地助手 CLI 壳：负责读取 config.txt、解析命令行参数与轮询循环。
// 轮询/回复的核心逻辑在 assistant-core.mjs，与云端助手（Supabase Edge Function）共用，
// 修改行为请改核心文件，不要在这里复制逻辑。

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_BUCKET,
  clampInterval,
  errorMessage,
  pollOnce,
  setTemplateImageResolver,
  sleep,
  time,
} from "./assistant-core.mjs";

const here = dirname(fileURLToPath(import.meta.url));

setTemplateImageResolver((fileName) => {
  const candidates = [
    resolve(here, "generated-cards", fileName),
    resolve(here, "cards", fileName),
    resolve(here, "../../public/weixin-local-assistant/generated-cards", fileName),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const bytes = readFileSync(path);
    if (bytes.length > 0) return `data:image/png;base64,${bytes.toString("base64")}`;
  }
  return "";
});

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const config = loadAssistantConfig(args);
  const env = {
    SUPABASE_URL: config.supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: config.supabaseServiceRoleKey,
    SUPABASE_BUCKET: config.supabaseBucket || DEFAULT_BUCKET,
    WEIXIN_AUTO_REPLY: config.autoReply === false ? "false" : "true",
  };

  const intervalSeconds = clampInterval(args.interval ?? config.pollIntervalSeconds);
  const targetBotId = typeof args.bot === "string" && args.bot.trim() ? args.bot.trim() : undefined;

  console.log("[AI Phone Weixin Assistant] 已啟動");
  console.log(`- Supabase: ${maskUrl(config.supabaseUrl)}`);
  console.log(`- Bucket: ${env.SUPABASE_BUCKET}`);
  console.log(`- 輪詢間隔: ${intervalSeconds}s`);
  console.log(`- 自動回覆: ${env.WEIXIN_AUTO_REPLY === "false" ? "關閉" : "開啟"}`);
  if (targetBotId) console.log(`- 指定 Bot: ${targetBotId}`);

  let stopped = false;
  let running = false;
  process.on("SIGINT", () => {
    stopped = true;
    console.log("\n[AI Phone Weixin Assistant] 正在停止...");
  });
  process.on("SIGTERM", () => {
    stopped = true;
    console.log("\n[AI Phone Weixin Assistant] 正在停止...");
  });

  const runOne = async () => {
    if (running) return;
    running = true;
    const startedAt = Date.now();
    try {
      const result = await pollOnce(env, targetBotId);
      logPollResult(result, Date.now() - startedAt);
    } catch (err) {
      console.error(`[${time()}] 輪詢失敗：${errorMessage(err)}`);
    } finally {
      running = false;
    }
  };

  await runOne();
  if (args.once) return;

  while (!stopped) {
    await sleep(intervalSeconds * 1000);
    if (!stopped) await runOne();
  }
  console.log("[AI Phone Weixin Assistant] 已停止");
}

function loadAssistantConfig(args) {
  const raw = args.config || process.env.AI_PHONE_WEIXIN_CONFIG_CODE || readOptionalText(resolve(here, "config.txt")) || "";
  const code = raw.trim();
  if (!code) throw new Error("缺少配置碼。請在小手機微信設定裡複製本地助手配置碼，貼上到 tools/weixin-local-assistant/config.txt。");

  const parsed = parseConfigCode(code);
  if (parsed.format !== "ai-phone-weixin-local-assistant-config" || parsed.version !== 1) {
    throw new Error("配置碼格式不正確，請重新從小手機複製。");
  }
  if (!parsed.supabaseUrl || !parsed.supabaseServiceRoleKey) throw new Error("配置碼缺少 Supabase 地址或 service_role key。");
  return parsed;
}

function parseConfigCode(code) {
  if (code.startsWith("{")) return JSON.parse(code);
  const normalized = code.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--once") out.once = true;
    else if (arg === "--config") out.config = argv[++i] || "";
    else if (arg === "--interval") out.interval = Number(argv[++i]);
    else if (arg === "--bot") out.bot = argv[++i] || "";
  }
  return out;
}

function logPollResult(result, elapsedMs) {
  const rows = Array.isArray(result?.results) ? result.results : [];
  const received = rows.reduce((sum, row) => sum + Number(row.received || 0), 0);
  const stored = rows.reduce((sum, row) => sum + Number(row.stored || 0), 0);
  const sent = rows.reduce((sum, row) => sum + Number(row.autoReply?.sent || 0), 0);
  const errors = rows.map(row => row.autoReply?.error || (row.tokenExpired ? "Token 已過期，請重新掃碼" : "")).filter(Boolean);
  const suffix = errors.length ? `；錯誤：${errors[0]}` : "";
  console.log(`[${time()}] 已輪詢 ${rows.length} 個 Bot：收到 ${received}，寫入 ${stored}，回覆 ${sent}，耗時 ${elapsedMs}ms${suffix}`);
}

function readOptionalText(path) {
  if (!existsSync(path)) return "";
  return readFileSync(path, "utf8");
}

function maskUrl(url) {
  try {
    const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return `${parsed.protocol}//${parsed.hostname}`;
  } catch {
    return "(invalid url)";
  }
}

function printHelp() {
  console.log(`AI Phone Weixin Local Assistant

用法：
  node tools/weixin-local-assistant/assistant.mjs
  node tools/weixin-local-assistant/assistant.mjs --once
  node tools/weixin-local-assistant/assistant.mjs --interval 3

配置：
  1. 在小手機「微信設定」下載本地助手包。
  2. 解壓後執行本腳本；config.txt 已包含配置。

參數：
  --once          只輪詢一次，用於測試
  --interval N    輪詢間隔，3-60 秒，預設 5
  --bot BOT_ID    只輪詢指定 Bot
  --config CODE   直接傳入配置碼
`);
}

main().catch((err) => {
  console.error(`[AI Phone Weixin Assistant] 啟動失敗：${errorMessage(err)}`);
  process.exitCode = 1;
});
