// lib/taiwan-phrasing.ts — 「台灣繁中用語」開關：開著時提示詞加一句，人設另有指定口音時照人設。
import { loadChatAppSettings } from "./chat-storage";

export const TAIWAN_PHRASING_LINE = "說中文時用台灣的繁體中文和台灣慣用語，不用大陸用語（例如不說「嘴欠」）。人設另有指定口音或語言時照人設。";

export function isTaiwanPhrasingEnabled(): boolean {
    return loadChatAppSettings().taiwanPhrasing !== false;
}

export function buildTaiwanPhrasingLine(): string {
    return isTaiwanPhrasingEnabled() ? TAIWAN_PHRASING_LINE : "";
}
