// lib/call-drops.ts — 通話斷掉以後：她說過訊號不好、斷線，就照她說的；他在通話結束後已經講過掛電話，就別再講。
// 只看聊天紀錄的字，不打 API。
import { isCallEndRecord, isCallStartRecord } from "./call-marker";
import type { ChatMessage } from "./chat-storage";
import { clipText } from "./clip-text";
import { saidIn } from "./rested-topics";

type Line = Pick<ChatMessage, "role" | "content"> & Partial<Pick<ChatMessage, "createdAt" | "isRetracted" | "mediaType" | "senderCharacterId" | "responseBatchId">> & { mediaData?: { label?: string } };

/** 她說是訊號、斷線、沒聽到，或不是她掛的 */
const BAD_LINE = new RegExp([
  "(?:訊號|收訊|網路|連線|聲音)[^，。！？!?\\n]{0,4}(?:不好|不穩|不行|差|爛|弱|斷|怪|卡|不見|有問題)", "沒有?(?:訊號|收訊|網路)", "斷線", "通話斷",
  "(?:突然|又|自己|就|直接|剛剛|被|莫名其妙|一直)[^，。！？!?\\n]{0,3}斷(?:了|掉)", "聽不(?:太|很)?(?:到|見|清)", "沒有?聽(?:到|見|清)",
  "(?:不是|沒有?)我?(?:故意|自己|在)?掛", "(?:不小心|手滑|誤|按到)[^，。！？!?\\n]{0,3}(?:掛|按|跳|切)", "(?:app|手機|畫面|瀏覽器)[^，。！？!?\\n]{0,4}(?:當|閃退|跳掉|跳出)",
].join("|"), "i");
/** 她自己說要掛、說再見 */
const BYE = /(?:先|要|得|該|來)去?掛|掛(?:了|囉|啦|電話)|掰|拜拜|再見|bye|晚安|先這樣|(?:下次|明天|晚點|回頭)(?:再)?聊|(?:要|先)去(?:睡|忙)/i;
/** 他拿掛電話、斷掉來說；「幫你掛好外套」不算 */
const ABOUT_HANGUP = /掛(?:我|斷|掉|了|電話)|(?:就|敢|秒|直接|又|亂|再)掛|掛[，。！？!?～~\s]*$|斷線|(?:又|就|突然|怎麼|直接|秒)斷|又來|這招|第[一二三四五六七八九十\d]+[次通]/;
const SPAN = 3 * 3_600_000, NEAR = 30 * 60_000;

/** 接在「先不要提的事」裡的那幾句。speaker：群聊只看這個人；connection：她說的那句同一份只放一次 */
export function callEndLines(history: readonly Line[], userName: string, { now, speaker, who = "你", connection = true }: { now: number; speaker?: string; who?: string; connection?: boolean }): string[] {
  const list = history.slice(-160).filter(line => !line.isRetracted && !(now - Date.parse(line.createdAt ?? "") > SPAN));
  const ends = list.flatMap((line, i) => line.role === "user" && isCallEndRecord(line.content) ? [i] : []);
  if (!ends.length) return [];
  const last = ends[ends.length - 1], timeOf = (i: number) => Date.parse(list[i].createdAt ?? "");
  const hers = list.flatMap((line, i) => { const text = line.role === "user" ? saidIn(line) : ""; return text ? [{ i, text }] : []; });
  const lines: string[] = [];

  const why = hers.filter(({ i, text }) => BAD_LINE.test(text) && ends.some(at => Math.abs(timeOf(at) - timeOf(i)) <= NEAR)).at(-1);
  const inCall = hers.filter(({ i }) => i < last && !list.slice(i, last).some(line => isCallStartRecord(line.content) || isCallEndRecord(line.content))).at(-1);
  const saidBye = Boolean(inCall && BYE.test(inCall.text) && !BAD_LINE.test(inCall.text) && !(why && why.i > last));
  if (connection && why && !saidBye) lines.push(`${userName}說過「${clipText(why.text.replace(/\s+/g, " ").replace(/[「」]/g, "'"), 40)}」：最近幾通突然結束，就照這句理解。禁止說成${userName}故意掛、說完就掛，禁止說${userName}在玩掛電話。`);

  const comments = ends.some(at => {
    const said: string[] = [];
    let batch: string | undefined;
    for (let i = at + 1; i < list.length && !isCallStartRecord(list[i].content) && !isCallEndRecord(list[i].content); i += 1) {
      const line = list[i], text = line.role === "assistant" && (!speaker || line.senderCharacterId === speaker) ? saidIn(line) : "";
      if (said.length && (line.role === "user" || (text && line.responseBatchId !== batch))) break;
      if (text) { said.push(text); batch = line.responseBatchId; }
    }
    return said.some(text => ABOUT_HANGUP.test(text));
  });
  const latest = hers.filter(({ i }) => i > last).map(({ text }) => text).join("\n");
  if (comments && !/掛|斷|電話/.test(latest)) lines.push(`${who}在通話結束後已經說過掛電話、斷掉的事了：這次禁止再說、再拿來笑或抱怨，禁止數第幾次；先接${userName}說的，或說別的事。`);
  return lines;
}
