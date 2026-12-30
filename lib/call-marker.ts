// 通話開始／結束那行記號：整則就是一個方括號才算。聊天裡提到「發起了語音通話」「活動取消了」不是記號。
type CallKind = "語音" | "視訊";
const KIND: Record<CallKind, string> = { 語音: "(?:語音|语音)", 視訊: "(?:視訊|视频)" };

export const isCallStartMarker = (content: string, kind: CallKind): boolean =>
    new RegExp(`^\\[.*(?:發起了|发起了)${KIND[kind]}(?:通話|通话)\\]$`).test(content.trim());

export const isCallEndMarker = (content: string): boolean =>
    /^\[.*(?:結束通話了|结束通话了|拒絕了|拒绝了|取消了).*(?:通話|通话)\]$/.test(content.trim());

/** 還沒接通就取消（取消鍵寫完這則馬上結束，所以會是最後一則；接通後掛斷寫的是「結束通話了」） */
export const isCallCancelMarker = (content: string | undefined): boolean =>
    /^\[我取消了群?(?:語音|視訊|影片)通話\]$/.test((content ?? "").trim());
