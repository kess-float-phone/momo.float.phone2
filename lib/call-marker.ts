// 通話開始／結束那行記號：整則就是一個方括號才算。聊天裡提到「發起了語音通話」「活動取消了」不是記號。
type CallKind = "語音" | "視訊";
const KIND: Record<CallKind, string> = { 語音: "(?:語音|语音)", 視訊: "(?:視訊|视频)" };

export const isCallStartMarker = (content: string, kind: CallKind): boolean =>
    new RegExp(`^\\[.*(?:發起了|发起了)${KIND[kind]}(?:通話|通话)\\]$`).test(content.trim());

export const isCallEndMarker = (content: string): boolean =>
    /^\[.*(?:結束通話了|结束通话了|拒絕了|拒绝了|取消了).*(?:通話|通话)\]$/.test(content.trim());

const CALL = "群?(?:語音|语音|視訊|视频|影片)(?:通話|通话)";
const ENDED = `(?:結束通話了|结束通话了|挂断了|掛斷了)(${CALL})\\](?:\\((?:時長|时长)\\s*([\\d:]+)\\))?`;
const END_RECORD = new RegExp(`^\\s*(?:\\[[^\\]\\n]*\\][:：]\\s*)?\\[我${ENDED}\\s*$`), START_RECORD = new RegExp(`^\\s*\\[我(?:向[^\\]\\n]+)?(?:發起了|发起了)${CALL}\\]\\s*$`);
/** 接通後結束的紀錄（私聊、群聊都算）；拒接、取消不算 */
export const isCallEndRecord = (content: string | undefined): boolean => END_RECORD.test(content ?? "");
export const isCallStartRecord = (content: string | undefined): boolean => START_RECORD.test(content ?? "");
/** 送給模型的那一份：存的字是「我結束通話了」，模型會當成她掛的。改成不寫誰結束；沒按掛斷鍵就離開的寫中途斷了。存著的和畫面不動 */
export function neutralCallEnd(msg: { content?: string; mediaData?: { callDuration?: string; callDropped?: boolean } }, body: string): string {
  if (!isCallEndRecord(msg.content)) return body;
  return body.replace(new RegExp(`\\[[^\\]\\n]{0,60}?${ENDED}`), (_, kind: string, written?: string) => {
    const long = msg.mediaData?.callDuration || written;
    return `[${msg.mediaData?.callDropped ? `${kind}：通話中途斷了` : `${kind}結束`}${long ? `，時長 ${long}` : ""}]`;
  });
}

/** 還沒接通就取消（取消鍵寫完這則馬上結束，所以會是最後一則；接通後掛斷寫的是「結束通話了」） */
export const isCallCancelMarker = (content: string | undefined): boolean =>
    /^\[我取消了群?(?:語音|視訊|影片)通話\]$/.test((content ?? "").trim());

// ── 他撥來時的第一句：接起來才說，不進聊天 ─────────────────────────────

const OPENING = /[\[［【]\s*接通第一句\s*[:：]\s*([^\]］】]*)[\]］】]|[\[［【]\s*接通第一句\s*[\]］】]\s*[:：]?[ \t]*([^\n]*)/g;
/** 還沒寫完（或漏了右括號）：到這一行結束 */
const OPENING_CUT = /[\[［【]\s*接通第一句[^\n\]］】]*$/gm;
export function takeCallOpening(text: string): { cleaned: string; opening: string } {
  if (!text || !text.includes("接通第一句")) return { cleaned: text, opening: "" };
  let opening = "";
  const keep = (value: string | undefined) => { opening ||= (value ?? "").trim(); return ""; };
  const cleaned = text.replace(OPENING, (_, inside?: string, after?: string) => keep(inside ?? after))
    .replace(OPENING_CUT, cut => keep(cut.replace(/^[\[［【]\s*接通第一句\s*[:：]?/, "")));
  return { cleaned: cleaned.replace(/\n{3,}/g, "\n\n").trim(), opening };
}
const CALL_MARK = /[\[［【]我(?:向[^\]］】\n]+)?(?:發起了|发起了)群?(?:語音|语音|視訊|视频|影片)(?:通話|通话)[\]］】]/g;
/** 存進聊天的原文：第一句一律不留；沒響的話，撥電話那行也不留 */
export function rawWithoutCall(raw: string, rang: boolean): string {
  const { cleaned } = takeCallOpening(raw);
  return rang ? cleaned : cleaned.replace(CALL_MARK, "").replace(/\n{3,}/g, "\n\n").trim();
}
/** 正在一個字一個字出現時：撥電話那行和第一句都不顯示 */
export const hideCallMarks = (text: string): string => takeCallOpening(text).cleaned.replace(CALL_MARK, "").replace(/[\[［【]\s*(?:接(?:通(?:第(?:一句?)?)?)?|我(?:向[^\]］】\n]*)?)$/, "");

export const isCallPart = ({ mediaType }: { mediaType?: string }): boolean => mediaType === "voice_call" || mediaType === "video_call";
