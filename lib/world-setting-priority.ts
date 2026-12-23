// lib/world-setting-priority.ts
// 使用者自己寫的世界設定（角色卡、世界書、現實世界的世界觀與見面設定）高於通用規則。
// 私聊的通用段落（見面邀請卡、此刻、線下小說筆法）本身不知道「跨世界、不能見面、各自的時間線」，
// 這裡放幾句共用的優先順序提醒，以及「這個角色能不能被提示去約見面」的判斷。只讀設定，不另存資料。

import { loadRealWorldSettings, type WorldView } from "./real-world/types";

/** 貼在回話前提醒裡：設定優先、經歷有先後（舊身分當過去）。 */
export const WORLD_SETTING_PRIORITY_LINE =
    "角色卡與世界書寫明的世界觀、時間線、能不能見面，優先於其他通用規則；設定裡的經歷有先後，沒標時間的舊身分、舊同事當作過去，以最新的現況為準。";

/** 線下（小說筆法）：角色卡、世界設定、遠距離設定先決定能寫什麼，寫法只決定怎麼寫。 */
export const OFFLINE_WORLD_SETTING_LINE =
    "- **設定優先**：角色卡、世界設定與遠距離設定（世界觀、現在的身分、時間線）先決定能寫什麼，寫法只決定怎麼寫；設定寫明你們在不同世界或不能見面時，這段寫成想像、遊戲裡或隔著手機的互動，不寫成真的見了面。";

/** 群聊線下：同上，按每位成員自己的設定。 */
export const GROUP_OFFLINE_WORLD_SETTING_LINE =
    "- **設定優先**：每位成員的角色卡、世界設定與遠距離設定（世界觀、現在的身分、時間線）先決定能寫什麼，寫法只決定怎麼寫；設定寫明和{{user}}在不同世界或不能見面的成員，不寫成真的和{{user}}見了面，可寫成想像或隔著手機的互動。";

/** 見面邀請卡的補充：設定寫明不能見面就不發。 */
export const MEETING_INVITE_GUARD_LINE = "角色卡或世界書寫明你們不能見面（例如不在同一個世界）時，不要發邀請卡。";

/** 世界觀本身就說明無法見面（現實世界設定裡的說明句寫的是「無法真的見面」）。 */
const NO_MEET_VIEWS = new Set<WorldView>(["ai_self", "parallel", "aware_fiction"]);

/**
 * 私聊要不要附上「可以邀請線下見面」的邀請卡規則。
 * 不能見面、或世界觀說無法見面而使用者沒另選見面方式時不附，免得和世界觀互相矛盾。
 */
export function meetingInviteAllowed(characterId: string): boolean {
    try {
        const ch = loadRealWorldSettings().characters[characterId];
        if (!ch) return true;
        if (ch.worldView === "ai_self") return false;
        if (ch.meetMode === "no") return false;
        if (!ch.meetMode && NO_MEET_VIEWS.has(ch.worldView)) return false;
        return true;
    } catch {
        return true;
    }
}

/** 平行、架空：兩邊不是同一個世界，「此刻」的時間要標明是對方那邊的。 */
export function isSeparateWorld(characterId: string): boolean {
    try {
        const view = loadRealWorldSettings().characters[characterId]?.worldView;
        return view === "parallel" || view === "aware_fiction";
    } catch {
        return false;
    }
}

