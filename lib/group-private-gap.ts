// lib/group-private-gap.ts — 群聊裡每位成員「自己和使用者的私聊」區段。純函式，不碰儲存。
// 每位成員只看得到自己和使用者的私聊（放在他自己的成員區塊裡），看不到別人的；
// 共用的上下文只有群聊與其他公開的東西。

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** 私聊空窗期短於這個就算「剛聊過」 */
const RECENT_PRIVATE_MS = 12 * HOUR_MS;

/** 白話的「多久以前」：不到 1 小時、X 小時前、X 天前、X 週前、X 個月前。 */
export function describeAgo(gapMs: number): string {
    if (!Number.isFinite(gapMs) || gapMs < HOUR_MS) return "不到 1 小時前";
    if (gapMs < DAY_MS) return `${Math.max(1, Math.round(gapMs / HOUR_MS))} 小時前`;
    const days = Math.round(gapMs / DAY_MS);
    if (days <= 7) return `${days} 天前`;
    if (days < 30) return `${Math.round(days / 7)} 週前`;
    return `${Math.round(days / 30)} 個月前`;
}

/**
 * 一位成員自己的私聊區段：空窗期、自己最近的私聊（只當心裡的背景）、私聊狀態怎麼影響在群裡的樣子。
 * 只放進這位成員自己的區塊。
 */
export function buildMemberPrivateSection(input: {
    userName: string;
    lastAt: number | null | undefined;
    entries: string[];
    nowMs: number;
    /** 關掉聊天時間感知時不講空窗期（不給時間資訊） */
    timeAware?: boolean;
}): string {
    const who = input.userName.trim() || "對方";
    const lines: string[] = [];
    if (input.timeAware === false) {
        // 不帶空窗期
    } else if (typeof input.lastAt === "number" && Number.isFinite(input.lastAt)) {
        const gap = Math.max(0, input.nowMs - input.lastAt);
        lines.push(`私聊空窗期：你和${who}上次私聊是 ${describeAgo(gap)}。`);
        if (gap < RECENT_PRIVATE_MS) lines.push("你們剛私聊過不久，就算群裡安靜了一陣子，也不要說「好久不見」之類的話。");
    } else {
        lines.push(`私聊空窗期：你還沒和${who}私聊過。`);
    }
    const entries = input.entries.map(entry => entry.trim()).filter(Boolean);
    if (entries.length) {
        lines.push(
            `以下是你自己和${who}最近的私聊與兩人一起的紀錄，只當作你心裡的背景，不是要你在群裡回應的內容。`
            + `這些是你和${who}單獨的事，群裡其他人都看不到；群聊紀錄才是這個群公開的內容。`,
        );
        lines.push(entries.join("\n"));
    }
    lines.push(
        `群裡的${who}就是和你私聊的同一個人，你們的關係照舊延續。`
        + "私聊裡如果剛有摩擦，在群裡可能有點彆扭，彆扭到什麼程度照你的性格；"
        + "不要把私聊的事變成群裡的話題，也不要在群裡說出私聊的內容。",
    );
    return `<private_with_user>\n${lines.join("\n")}\n</private_with_user>`;
}
