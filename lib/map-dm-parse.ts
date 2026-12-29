// lib/map-dm-parse.ts — 冒險：把 DM 回的 JSON 整理成固定的樣子。
// 模型常把陣列寫成字串、數字寫成文字、漏掉欄位；一個欄位不對不該讓整段已經寫好（也算過錢）的劇情丟掉。
import { jsonrepair } from "jsonrepair";
import { extractJSON } from "./map-json-extract";
import { unwrapModelFence } from "./model-wrap";
import type { DMSceneResult, EndingResult } from "./map-rpg-engine";

type Raw = Record<string, unknown>;
const STATS = new Set(["str", "con", "dex", "int", "per", "cha", "lck"]);

/** 範本把 move_to 寫成引號裡又有引號（"節點名 或 {"小禾":"酒吧"}"），照抄就讀不進來：只留裡面的物件 */
function fixQuotedMove(body: string): string {
  return body.replace(/("move_?to"\s*[:：]\s*)"[^"{}]*(\{\s*"[^{}\\]*\})[^"{}]*"/gi, "$1$2");
}

/** 取出 JSON 物件；一般修法救不回來（例如字串寫到一半就斷）再用 jsonrepair 試一次 */
export function parseModelObject(raw: string): Raw {
  const text = fixQuotedMove(raw);
  let value: unknown;
  try {
    value = JSON.parse(extractJSON(text));
  } catch (error) {
    const body = text.replace(/```(?:json)?\s*/gi, "").replace(/```/g, "");
    const start = body.indexOf("{");
    if (start < 0) throw error;
    value = JSON.parse(jsonrepair(body.slice(start)));
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("不是預期的格式");
  return value as Raw;
}

function text(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join("\n\n");
  return "";
}

const NOTHING = /^(?:無|沒有|none|null)$/i;
function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(text).filter(item => item && !NOTHING.test(item));
  const one = text(value);
  // 數字中間的千分位逗號不是分隔
  return one && !NOTHING.test(one) ? one.split(/[、，]|,(?!(?<=\d,)\d{3}(?!\d))/).map(item => item.trim()).filter(Boolean) : [];
}

/** 陣列、單一物件、{0:…,1:…} 都當成一串 */
function items(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value.trim() ? value.split("\n") : [];
  if (!value || typeof value !== "object") return [];
  const record = value as Raw;
  return record.label !== undefined || record.text !== undefined ? [record] : Object.values(record);
}

const obj = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? value as Raw : {});
const flag = (value: unknown): boolean => value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");

/** 去哪裡：一個地名，或「誰去哪裡」；照抄範本的「節點名」「角色名」不算 */
function moveTarget(value: unknown): DMSceneResult["moveTo"] {
  let move = value;
  if (typeof move === "string") {
    const inner = move.match(/\{[\s\S]*\}/)?.[0];
    if (inner) try { move = parseModelObject(inner); } catch { move = ""; }
  }
  if (typeof move === "string") return /^節點名/.test(move.trim()) ? "" : move;
  return Object.fromEntries(Object.entries(obj(move)).filter((pair): pair is [string, string] =>
    typeof pair[1] === "string" && !!pair[1] && pair[0] !== "角色名" && pair[1] !== "節點名"));
}

/** 角色這一輪說的話、做的事。寫到一半就斷也讀得到；不是 JSON 就回 null，由呼叫的地方當成一般文字 */
export function parseCompanionReply(raw: string): Raw | null {
  const body = unwrapModelFence(raw).trim();
  if (!/^\{/.test(body) && !/"(?:speech|text|action)"\s*:/.test(body)) return null;
  try { return parseModelObject(body); } catch { return null; }
}

/** 字串外還有幾層大括號沒收：結尾剛好是裡層的 } 也看得出來 */
function openBraces(raw: string): number {
  let depth = 0, inString = false;
  for (let i = raw.indexOf("{"); i < raw.length; i++) {
    const ch = raw[i];
    if (inString && ch === "\\") i++;
    else if (ch === '"') inString = !inString;
    else if (!inString && ch === "{") depth++;
    else if (!inString && ch === "}") depth--;
  }
  return depth;
}

/** cut＝寫到長度上限就停了：選項還沒寫到時補一個接著走的，事件才不會被當成結束 */
export function parseDmScene(raw: string, cut = false): DMSceneResult {
  const p = parseModelObject(raw);
  const choices = items(p.choices).flatMap((entry): DMSceneResult["choices"] => {
    const c = obj(entry);
    const label = typeof entry === "string" ? entry.trim() : text(c.label ?? c.text);
    if (!label) return [];
    const check = c.stat_check ?? c.statCheck;
    const stat = (typeof check === "string" ? check : text(obj(check).stat)).trim().toLowerCase();
    const who = text(obj(check).who);
    const requires = text(c.requires);
    return [{ label, ...(STATS.has(stat) ? { statCheck: { stat, ...(who ? { who } : {}) } } : {}), ...(requires ? { requires } : {}) }];
  });
  const scene: DMSceneResult = {
    narration: text(p.narration),
    npcLines: items(p.npc_lines ?? p.npcLines).flatMap(entry => {
      const line = typeof entry === "string" ? entry.trim() : text(obj(entry).text);
      return line ? [{ speaker: text(obj(entry).speaker) || "NPC", text: line }] : [];
    }),
    situation: text(p.situation),
    choices,
    journal: text(p.journal ?? p.journal_entry),
    gained: list(p.gained ?? p.items_gained),
    lost: list(p.lost ?? p.items_lost),
    advance: flag(p.advance ?? p.advance_main_quest),
    moveTo: moveTarget(p.move_to ?? p.moveTo),
    worldEvents: list(p.world_events ?? p.worldEvents),
    ending: flag(p.ending),
  };
  if (!scene.narration && scene.npcLines.length === 0 && scene.choices.length === 0) throw new Error("沒有寫出劇情");
  // 有些服務商不說「寫到上限了」：整份沒有收尾大括號也算寫到一半
  const unfinished = cut || (raw.includes("{") && (!/\}[^{}"]*$/.test(raw) || openBraces(raw) > 0));
  if (unfinished && scene.choices.length === 0 && !scene.ending) scene.choices.push({ label: "繼續" });
  return scene;
}

/** 結局：格式壞掉時，整段文字就是結局，不丟掉 */
export function parseEnding(raw: string): EndingResult {
  let p: Raw = {};
  try { p = parseModelObject(raw); } catch { /* 沒照 JSON 寫 */ }
  const paragraphs = Array.isArray(p.paragraphs) ? p.paragraphs.map(text).filter(Boolean) : text(p.paragraphs) ? [text(p.paragraphs)] : [];
  if (paragraphs.length > 0) return { paragraphs, closing: text(p.closing) || "故事到此結束。" };
  const plain = raw.replace(/```[a-z]*\s*/gi, "").trim();
  if (/^[{[]/.test(plain) || plain.length < 40) throw new Error("沒有寫出結局");
  return { paragraphs: plain.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean), closing: "故事到此結束。" };
}
