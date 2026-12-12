// lib/chat-session-merge.ts
// 重複會話檢測與合併：同一角色的單聊、同一批成員的群聊算重複。
// 合併 = 線上訊息 + 線下記錄全部併入最近活躍的那個會話，其餘會話走一站式刪除。
// 使用者可以按組選擇合併或保留；選了「不合並」的組記簽名，成員不變就不再提醒。

import { loadCharacters } from "./character-storage";
import { getLastChatOfflineTurn, loadChatOfflineTurns, saveChatOfflineTurns } from "./chat-offline-storage";
import { removeChatSessionCompletely } from "./chat-session-remove";
import {
    getLastVisibleSessionMessage,
    loadChatSessions,
    reassignChatSessionMessages,
    saveChatSessions,
    type ChatSession,
} from "./chat-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const MERGE_DISMISSED_KEY = "ai_phone_session_merge_dismissed_v1";
registerKvMigration(MERGE_DISMISSED_KEY);

/** 合併完成後廣播：外層據此解除安裝被刪會話的聊天室快取 */
export const CHAT_SESSIONS_MERGED_EVENT = "ai-chat-sessions-merged";

export type ChatSessionsMergedDetail = {
    targetSessionId: string;
    removedSessionIds: string[];
};

export type DuplicateSessionGroup = {
    /** 去重鍵：單聊按 contactId，群聊按成員集合（圍觀群單算） */
    key: string;
    /** 鍵 + 具體會話 id 列表：「暫不合並」按簽名記賬，再出現新的重複會話會重新提醒 */
    signature: string;
    isGroup: boolean;
    /** 單聊顯示角色名/備註，群聊顯示涉及的群名 */
    label: string;
    memberNames: string[];
    /** 按活躍時間從新到舊排序，第一個是合併時保留的目標 */
    sessions: ChatSession[];
};

function parseIso(value?: string | null): number {
    if (!value) return 0;
    const time = new Date(value).getTime();
    return Number.isNaN(time) ? 0 : time;
}

function sessionActivityTime(session: ChatSession): number {
    return Math.max(
        parseIso(getLastVisibleSessionMessage(session.id)?.createdAt),
        parseIso(getLastChatOfflineTurn(session.id)?.createdAt),
        parseIso(session.updatedAt),
    );
}

function duplicateKey(session: ChatSession): string | null {
    if (!session.isGroup) return `direct:${session.contactId}`;
    const members = [...(session.participantIds || [])].sort();
    if (members.length === 0) return null;
    return `group:${session.isSpectator ? "1" : "0"}:${members.join(",")}`;
}

export function findDuplicateSessionGroups(): DuplicateSessionGroup[] {
    const sessions = loadChatSessions();
    const chars = loadCharacters();
    const nameOf = (id: string) => chars.find(c => c.id === id)?.name || `角色_${id.slice(-4)}`;

    const buckets = new Map<string, ChatSession[]>();
    for (const session of sessions) {
        const key = duplicateKey(session);
        if (!key) continue;
        const list = buckets.get(key);
        if (list) list.push(session);
        else buckets.set(key, [session]);
    }

    const groups: DuplicateSessionGroup[] = [];
    for (const [key, list] of buckets) {
        if (list.length < 2) continue;
        const sorted = [...list].sort((a, b) => sessionActivityTime(b) - sessionActivityTime(a));
        const head = sorted[0];
        const isGroup = Boolean(head.isGroup);
        const memberNames = isGroup
            ? (head.participantIds || []).map(nameOf)
            : [nameOf(head.contactId)];
        const label = isGroup
            ? [...new Set(sorted.map(s => s.groupName?.trim() || "群聊"))].map(name => `「${name}」`).join("")
            : (head.alias?.trim() || nameOf(head.contactId));
        groups.push({
            key,
            signature: `${key}|${sorted.map(s => s.id).sort().join("+")}`,
            isGroup,
            label,
            memberNames,
            sessions: sorted,
        });
    }
    // 群聊在前（使用者場景以重複群為主），組內已按活躍排序
    return groups.sort((a, b) => Number(b.isGroup) - Number(a.isGroup));
}

function loadDismissedSignatures(): Set<string> {
    try {
        const parsed = JSON.parse(kvGet(MERGE_DISMISSED_KEY) || "[]") as unknown;
        return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []);
    } catch {
        return new Set();
    }
}

export function dismissMergeSignatures(signatures: string[]): void {
    if (signatures.length === 0) return;
    const merged = loadDismissedSignatures();
    for (const signature of signatures) merged.add(signature);
    kvSet(MERGE_DISMISSED_KEY, JSON.stringify([...merged]));
}

/** 只返回還沒被使用者「暫不合並」過的重複組（彈窗資料來源） */
export function findPromptableDuplicateSessionGroups(): DuplicateSessionGroup[] {
    const dismissed = loadDismissedSignatures();
    return findDuplicateSessionGroups().filter(group => !dismissed.has(group.signature));
}

export function mergeDuplicateSessionGroup(group: DuplicateSessionGroup): void {
    const [target, ...rest] = group.sessions;
    if (!target || rest.length === 0) return;

    for (const source of rest) {
        // 線上訊息挪過去（目標會話按時間重排序號）
        reassignChatSessionMessages(source.id, target.id);
        // 線下記錄併入（saveChatOfflineTurns 會按 createdAt 排序）
        const sourceTurns = loadChatOfflineTurns(source.id);
        if (sourceTurns.length > 0) {
            saveChatOfflineTurns(target.id, [
                ...loadChatOfflineTurns(target.id),
                ...sourceTurns.map(turn => ({ ...turn, sessionId: target.id })),
            ]);
        }
        // 剩下的空殼連同散裝狀態一併清掉
        removeChatSessionCompletely(source.id);
    }

    // 任一來源置過頂就保留置頂
    if (!target.isPinned && rest.some(s => s.isPinned)) {
        const sessions = loadChatSessions();
        const idx = sessions.findIndex(s => s.id === target.id);
        if (idx !== -1) {
            sessions[idx] = { ...sessions[idx], isPinned: true };
            saveChatSessions(sessions);
        }
    }

    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent<ChatSessionsMergedDetail>(CHAT_SESSIONS_MERGED_EVENT, {
            detail: { targetSessionId: target.id, removedSessionIds: rest.map(s => s.id) },
        }));
    }
}
