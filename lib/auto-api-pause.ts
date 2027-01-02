// lib/auto-api-pause.ts — 「主動功能」的全部暫停。各功能要自己送出前看這個；設定不動，恢復就照原本的。
// 單獨一個檔、只靠 kv：每個功能都要讀它，不能反過來把那些功能都載進來。
import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";

export const AUTO_API_PAUSED_KEY = "float_auto_api_paused_v1";
registerKvMigration(AUTO_API_PAUSED_KEY);

/** 她按過「全部暫停」：不用她按就會呼叫模型的都先別送。她自己按的、回她訊息的、整理記憶不看這個 */
export const isAutoApiPaused = (): boolean => kvGet(AUTO_API_PAUSED_KEY) === "1";

/** 暫停了、但雲端掛好的那幾張還沒確認撤掉（沒網路、雲端回錯）。只記這台的狀態，不進備份 */
const CLOUD_PENDING_KEY = "float_auto_api_cloud_pending_v1";
registerKvMigration(CLOUD_PENDING_KEY);
export const AUTO_API_CLOUD_EVENT = "auto-api-cloud-pending";
export const autoApiCloudPending = (): boolean => isAutoApiPaused() && kvGet(CLOUD_PENDING_KEY) === "1";
export function setAutoApiCloudPending(pending: boolean): void {
  if (pending === (kvGet(CLOUD_PENDING_KEY) === "1")) return;
  if (pending) kvSet(CLOUD_PENDING_KEY, "1"); else kvRemove(CLOUD_PENDING_KEY);
  window.dispatchEvent(new Event(AUTO_API_CLOUD_EVENT));
}

/** 會改到「雲端能不能替他做」的開關變了：已經烘好的執行包要重做（weixin-cloud-sync 在聽） */
export const SEND_RULES_EVENT = "float-send-rules-changed";

let syncing: Promise<unknown> = Promise.resolve(), turn = 0;
export function setAutoApiPaused(paused: boolean): void {
  kvSet(AUTO_API_PAUSED_KEY, paused ? "1" : "0");
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SEND_RULES_EVENT));
  // 雲端已經掛好的單一起撤；恢復時照現在的設定重新掛。排隊做：連按兩下時，撤單不會跑到重掛後面；
  // 還沒輪到就又按了的那次跳過，只照最後的樣子做一次
  const mine = ++turn;
  syncing = syncing.then(async () => { if (mine === turn) await (await import("./push-bailout-client")).refreshScheduledBailouts(); }).catch(() => undefined);
}
