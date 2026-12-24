// 打到一半的字：App 退到背景時先存一份。iPhone 可能在背景把整個 App 收掉，
// 新版本上線後重新整理也一樣；下次進同一個聊天就放回輸入框。只留一份，放回去就刪掉。
export const CHAT_DRAFT_KEY = "float_chat_draft_v1";
const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

type SavedDraft = { sessionId: string; offline: boolean; text: string; at: number };

function read(): SavedDraft | null {
    try {
        const parsed = JSON.parse(window.localStorage.getItem(CHAT_DRAFT_KEY) ?? "null") as SavedDraft | null;
        return parsed && typeof parsed.text === "string" && Date.now() - Number(parsed.at) < DRAFT_MAX_AGE_MS ? parsed : null;
    } catch {
        return null;
    }
}

export function saveChatDraft(sessionId: string, offline: boolean, text: string): void {
    if (typeof window === "undefined" || !text.trim()) return;
    try {
        window.localStorage.setItem(CHAT_DRAFT_KEY, JSON.stringify({ sessionId, offline, text, at: Date.now() }));
    } catch { /* 存不了就只留在畫面上 */ }
}

/** 這個聊天有沒有存著的草稿；別的聊天的不算。 */
export function readChatDraft(sessionId: string, offline: boolean): string {
    if (typeof window === "undefined") return "";
    const draft = read();
    return draft && draft.sessionId === sessionId && draft.offline === offline ? draft.text : "";
}

export function dropChatDraft(sessionId: string, offline: boolean): void {
    if (!readChatDraft(sessionId, offline)) return;
    try { window.localStorage.removeItem(CHAT_DRAFT_KEY); } catch { /* 下次再刪 */ }
}

type DraftInput = { getText: () => string; appendText: (text: string, options?: { focus?: boolean }) => void };

/** 掛在聊天室：回到畫面時字還在輸入框裡，就把存的那份拿掉。 */
export function installChatDraftKeeper(sessionId: string, offline: boolean, input: () => DraftInput | null): () => void {
    // 聊天室剛打開的一兩秒裡輸入列會重掛，放進去的字跟著不見：這段時間看著，不見了再放一次，穩定後才刪掉存的那份
    let timer: ReturnType<typeof setTimeout> | undefined;
    const draft = readChatDraft(sessionId, offline);
    const restore = (left: number) => {
        const target = input();
        if (target && !target.getText()) target.appendText(draft, { focus: false });
        if (left > 0) timer = setTimeout(() => restore(left - 1), 200);
        else if (target?.getText()) dropChatDraft(sessionId, offline);
    };
    if (draft) restore(10);
    const save = () => saveChatDraft(sessionId, offline, input()?.getText() ?? "");
    const onVisibility = () => {
        if (document.visibilityState === "hidden") save();
        else dropChatDraft(sessionId, offline);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", save);
    return () => {
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pagehide", save);
    };
}
