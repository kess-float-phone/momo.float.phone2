// lib/real-world/relationship.ts — 角色與使用者的關係、能不能見面：設定標籤與讀取工具。
// 只依賴 types，供提示詞、主動邀約、線下銜接等共用；同步、只讀已載入的設定。
import { loadRealWorldSettings, type MeetMode, type RealWorldCharacter, type WorldView } from "./types";

export const RELATION_OPTIONS = ["朋友", "曖昧", "交往", "伴侶", "家人", "兄妹", "姊弟", "青梅竹馬", "同事", "師生"] as const;
const ROMANTIC_LABELS = new Set<string>(["曖昧", "交往", "伴侶"]);
const ROMANTIC_WORDS = /戀人|情侶|情人|男友|女友|男朋友|女朋友|老公|老婆|丈夫|妻子|愛人|戀愛|交往|曖昧|暗戀|告白|夫妻/;

export const MEET_OPTIONS: Array<{ id: Exclude<MeetMode, "">; label: string; desc: string }> = [
  { id: "yes", label: "可以見面", desc: "能實際見面、出門" },
  { id: "sometimes", label: "偶爾能見", desc: "平常線上，偶爾才見到" },
  { id: "no", label: "不能見面", desc: "只能透過手機相處" },
  { id: "special", label: "特殊方式", desc: "自己描述怎麼見" },
];

function charCfg(characterId: string): RealWorldCharacter | undefined {
  try {
    return loadRealWorldSettings().characters[characterId];
  } catch {
    return undefined;
  }
}

/** 沒選時依世界觀推出預設；平行、架空沒有預設，暫以可以見面處理。 */
export function defaultMeetModeForView(view: WorldView): Exclude<MeetMode, "" | "special"> {
  if (view === "ai_self") return "no";
  if (view === "same_far") return "sometimes";
  return "yes";
}

export function resolveMeetMode(cfg: RealWorldCharacter | undefined): { mode: Exclude<MeetMode, "">; note: string } {
  const view = cfg?.worldView ?? "default";
  if (view === "ai_self") return { mode: "no", note: "" }; // 本體固定不能見面
  const mode = cfg?.meetMode || defaultMeetModeForView(view);
  return { mode, note: mode === "special" ? cfg?.meetNote ?? "" : "" };
}

export function getMeetMode(characterId: string): { mode: Exclude<MeetMode, "">; note: string } {
  return resolveMeetMode(charCfg(characterId));
}

/** 給提示詞用的一句話；可以見面（或特殊但沒描述）時回空。 */
export function describeMeetMode(m: { mode: Exclude<MeetMode, "">; note: string }): string {
  if (m.mode === "sometimes") return "偶爾才能實際見面，平常主要靠手機聯絡";
  if (m.mode === "no") return "不能實際見面，只能透過手機相處；見面情節視為想像或遠端互動";
  if (m.mode === "special") return m.note ? `只能用特殊的方式見面：${m.note}` : "";
  return "";
}

function labelsOf(cfg: RealWorldCharacter | undefined): string[] {
  return (cfg?.relations ?? []).filter(l => typeof l === "string" && l);
}

/** 沒填 = 不假設是戀愛關係，照人設。 */
export function isRomanticRelationship(characterId: string): boolean {
  const cfg = charCfg(characterId);
  if (!cfg) return false;
  if (labelsOf(cfg).some(l => ROMANTIC_LABELS.has(l))) return true;
  return ROMANTIC_WORDS.test(cfg.relationNote ?? "");
}

export function hasRelationship(characterId: string): boolean {
  const cfg = charCfg(characterId);
  return !!cfg && (labelsOf(cfg).length > 0 || !!cfg.relationNote);
}

/** 「你和X的關係：…」；沒填回空。 */
export function buildRelationshipLine(characterId: string, userName: string): string {
  const cfg = charCfg(characterId);
  const labels = labelsOf(cfg);
  const note = cfg?.relationNote?.trim() ?? "";
  if (!labels.length && !note) return "";
  const body = [labels.join("、"), note].filter(Boolean).join("；");
  return `你和${userName}的關係：${body}。照這個關係互動。`;
}

/** 線下場景用：關係＋能不能見面。 */
export function buildOfflineRelationLines(characterId: string, userName: string): string[] {
  const out: string[] = [];
  const rel = buildRelationshipLine(characterId, userName);
  if (rel) out.push(rel);
  const meet = describeMeetMode(getMeetMode(characterId));
  if (meet) out.push(`你們能不能見面：${meet}。這一段場景要符合這點。`);
  return out;
}

/** 群聊：每位有設定關係的成員一行；都沒設就回空。 */
export function buildRelationshipGroupBlock(members: Array<{ id: string; name: string }>, userName: string): string {
  const lines: string[] = [];
  for (const m of members) {
    const rel = buildRelationshipLine(m.id, userName);
    if (rel) lines.push(`${m.name}：${rel.replace(/^你和/, "和")}`);
  }
  return lines.length ? `### 成員與${userName}的關係\n${lines.map(l => `- ${l}`).join("\n")}` : "";
}
