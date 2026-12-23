// lib/real-world/money.ts — 隔著世界（平行世界、知道自己是角色、本體、設成不能見面）時，
// 角色給不了真的錢：不發轉帳、紅包、代付請求，也不假設兩人共用帳戶或密碼。
// 同世界（含遠距離、偶爾能見、特殊方式）照舊可以。
import { loadRealWorldSettings, type RealWorldSettings } from "./types";
import { resolveMeetMode } from "./relationship";

/** 他能不能用轉帳、紅包這類動作把錢給到使用者手上。沒設定現實世界就照舊可以。 */
export function canSendRealMoney(characterId: string | null | undefined, settings?: RealWorldSettings): boolean {
  if (!characterId) return true;
  let cfg;
  try {
    cfg = (settings ?? loadRealWorldSettings()).characters[characterId];
  } catch {
    return true;
  }
  if (!cfg) return true;
  const view = cfg.worldView ?? "default";
  if (view === "parallel" || view === "aware_fiction" || view === "ai_self") return false;
  return resolveMeetMode(cfg).mode !== "no";
}

export function crossWorldMoneyLine(userName: string): string {
  const who = userName.trim() || "對方";
  return `錢：你們隔著世界，你沒辦法真的把錢轉給${who}，也沒有共用的帳戶、卡或密碼。不要用[轉賬]、[紅包]、[代付請求]，也不要說「錢轉你了」「密碼老樣子」這類話；想照顧${who}，就用話語、你在你那邊做的事，或之後的約定表達。`;
}

const MONEY_CARD_TYPES = new Set(["transfer", "red_packet", "payment_request"]);

/** 存訊息前的保險：隔著世界的角色若還是送出轉帳／紅包／代付卡，拿掉那張卡（文字照留）。 */
export function dropCrossWorldMoneyParts<T extends { mediaType?: string | null }>(parts: T[], characterId: string | null | undefined): T[] {
  if (canSendRealMoney(characterId)) return parts;
  const kept = parts.filter(p => !(p.mediaType && MONEY_CARD_TYPES.has(p.mediaType)));
  return kept.length === parts.length ? parts : kept;
}
