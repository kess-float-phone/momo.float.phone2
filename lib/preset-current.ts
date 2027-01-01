// lib/preset-current.ts — 存著的預設條目 → 現在的出廠寫法。送出時和設定頁顯示都走這裡，存檔不動、不升版。
// 沒改過的：不管是哪一版存下來的，結果跟現在的出廠一字不差；自己改過的行對不上，原樣留著。
// 以後改了出廠原文，tests/memory/preset-history.test.ts 會要求把上一版補進來。
import { createBuiltinPreset } from "./builtin-preset";
import { adaptChatOutputRules, adaptFactoryTone } from "./chat-alive";
import { adaptCheckPhoneFactoryText, collectCheckPhoneFactoryLines } from "./checkphone-factory-compat";
import { BRAND_LINES } from "./preset-brand-lines";
import { adaptPresetFactoryText, usesNovelAi } from "./preset-factory-compat";
import { OLD_FACTORY_LINES } from "./preset-old-lines";
import { swapWholeLines } from "./whole-line";

/** 棲所以前寫「傢俱」：整行只差這個詞的才換 */
let furnitureLines: Map<string, string> | null = null;
function adaptFurnitureLines(text: string): string {
  furnitureLines ??= new Map(createBuiltinPreset().prompts.flatMap(({ identifier, content }) => identifier.startsWith("dwelling_")
    ? content.split("\n").filter(line => line.includes("家具")).map(line => [line.split("家具").join("傢俱"), line] as const) : []));
  return text.split("\n").map(line => furnitureLines!.get(line) ?? line).join("\n");
}

let checkPhoneLines: ReturnType<typeof collectCheckPhoneFactoryLines> | null = null;
const done = new Map<string, string>();
const KEEP = 300;

/** 更早的出廠原文裡，後面那幾套替換沒收到的行 */
function swapOldLines(identifier: string, content: string): string {
  return (OLD_FACTORY_LINES[identifier] ?? []).reduce((text, [old, fresh]) => {
    // 後來才多出來的幾行：已經有其中一行（包括自己改過的）就不再加
    const added = fresh.startsWith(`${old}\n`) ? fresh.slice(old.length + 1).split("\n") : [];
    if (added.some(line => text.includes(line.slice(0, 12)))) return text;
    return swapWholeLines(text, old, fresh);
  }, content);
}

export function currentPresetText(identifier: string, content: string): string {
  if (!content) return content;
  // NovelAI 的發照片說明比較短，換了生圖服務要重組
  const key = `${content.includes("參考圖") && usesNovelAi() ? "novelai:" : ""}${identifier}\n${content}`;
  const known = done.get(key);
  if (known !== undefined) return known;
  let text = swapOldLines(identifier, content.includes("\r") ? content.replace(/\r\n/g, "\n") : content);
  if (identifier.startsWith("dwelling_")) text = adaptFurnitureLines(text);
  if (text.includes("<checkphone_")) {
    checkPhoneLines ??= collectCheckPhoneFactoryLines(createBuiltinPreset().prompts.map(prompt => prompt.content));
    text = adaptCheckPhoneFactoryText(text, checkPhoneLines);
  }
  text = adaptChatOutputRules(identifier, adaptPresetFactoryText(adaptFactoryTone(text)), false);
  for (const [old, fresh] of BRAND_LINES[identifier] ?? []) text = swapWholeLines(text, old, fresh);
  if (done.size >= KEEP) done.delete(done.keys().next().value as string);
  done.set(key, text);
  return text;
}
