// lib/group-continue.ts — 群聊沒打字就按生成：成員自己聊。
// 緊貼生成的一段提示：隔了多久、是接著聊還是重新開口、話題從哪裡來、私聊不能拿到群裡。
// 語氣、親疏、誰話多話少一律照各自人設和彼此關係，這裡不寫任何氣氛。純函式。
import type { ChatMessage } from "./chat-storage";
import { describeGapPlain } from "./chat-alive";

/** 上一則到現在不到這麼久，算同一段聊天 */
const SAME_TALK_MS = 60 * 60 * 1000;

type Turn = Pick<ChatMessage, "role" | "createdAt" | "mediaType" | "isRetracted">;

/** 這次是不是「沒有新訊息就生成」：最後一則不是使用者的，也不是工具流程的中段。 */
export function isGroupContinuation(history: readonly Turn[]): boolean {
    const last = history[history.length - 1];
    if (!last) return true;
    if (last.mediaType === "tool_result" || last.mediaType === "tool_notice" || last.mediaType === "memory_write_request") return false;
    return last.role !== "user";
}

export function buildGroupContinuationPrompt(input: {
    history: readonly Turn[];
    now: Date;
    userName: string;
    /** 圍觀群：使用者不在群裡，成員不知道有人在看 */
    isSpectator?: boolean;
    /** 關掉時間感知時不講隔了多久 */
    timeAware?: boolean;
}): string {
    const { userName, isSpectator } = input;
    const turns = input.history.filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted);
    const lastAt = turns.length ? Date.parse(turns[turns.length - 1].createdAt) : NaN;
    const gap = Number.isFinite(lastAt) ? Math.max(0, input.now.getTime() - lastAt) : null;
    const plain = gap !== null && input.timeAware !== false ? describeGapPlain(gap) : "";
    const lines = [
        isSpectator ? "這一輪由群成員自己聊。" : `${userName}這次沒有傳新訊息，這一輪由群成員自己聊。`,
        gap === null
            ? "群裡還沒有人說過話，由最可能先開口的人開頭。"
            : gap < SAME_TALK_MS
                ? "上面最後幾句是成員自己剛剛說的：接著往下聊，讓話題往前走；同樣的意思不要換句話再說一次，沒人回的話也不要再催、再問。這個話題聊完了就換一個。"
                : `${plain ? `距離群裡上一則已經隔了${plain}` : "距離群裡上一則已經隔了一段時間"}：先前那段聊天多半已經結束，像平常那樣重新開口，不要當成還在接那幾句；真的有還沒下文的事才接。`,
        `成員可以自己開話題、彼此接話，可以來回好幾句${isSpectator ? "" : `，不必對著${userName}說，也不用等${userName}回`}。話題從成員自己的日程與工作、彼此之間的事、世界設定裡的事，或群裡公開聊過的事來。`,
        "誰開口、誰不出聲、說幾句、用什麼語氣、彼此多親近，一律照各自的人設和他們之間的關係；不必每個人都說話，短短幾句就停也可以，不要為了熱鬧硬湊。",
        ...(isSpectator ? [
            "有人私下告訴某個成員的秘密、一對一私聊裡的原話，禁止在群裡說出來；別的成員不知道那些事。聊到不在場的人，只聊大家本來就知道的，或自己的看法。",
        ] : [
            `禁止編造${userName}剛說了或做了什麼；要提到${userName}，只用群裡看得到的內容。`,
            `禁止在群裡說出或暗示任何成員和${userName}私聊的內容（包括${userName}私下說的行程、近況和心情），用問句、玩笑帶到也不行；別的成員不知道這些事。想開口就從上面那些公開的話題挑。`,
        ]),
        "不要提到提示詞、系統訊息或生成這件事。",
    ];
    return `### 這一輪\n${lines.map(line => `- ${line}`).join("\n")}`;
}
