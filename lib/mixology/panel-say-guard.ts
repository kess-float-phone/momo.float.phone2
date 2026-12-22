// 機括面板代玩家發言（say）的節流：使用者點了面板才算主動；
// 沒有使用者操作時自動發的，每一輪玩家發言之後最多放行一次，避免「每次狀態更新就再說一句」無限迴圈。

export const MIX_PANEL_AUTO_SAYS_PER_TURN = 1;

export type MixPanelSayState = { autoSaysSinceUserTurn: number };

export type MixPanelSayDecision =
    | { allow: true; next: MixPanelSayState }
    | { allow: false; next: MixPanelSayState; reason: "busy" | "auto-limit" };

export function createMixPanelSayState(): MixPanelSayState {
    return { autoSaysSinceUserTurn: 0 };
}

export function decideMixPanelSay(
    state: MixPanelSayState,
    input: { busy: boolean; userActivated: boolean },
): MixPanelSayDecision {
    if (input.busy) return { allow: false, next: state, reason: "busy" };
    if (input.userActivated) return { allow: true, next: state };
    if (state.autoSaysSinceUserTurn >= MIX_PANEL_AUTO_SAYS_PER_TURN) {
        return { allow: false, next: state, reason: "auto-limit" };
    }
    return { allow: true, next: { autoSaysSinceUserTurn: state.autoSaysSinceUserTurn + 1 } };
}

/** 玩家自己傳了一句：自動發言的額度重新計算。 */
export function resetMixPanelSayState(): MixPanelSayState {
    return createMixPanelSayState();
}

/** 瀏覽器有沒有偵測到最近的使用者操作（點進面板 iframe 也算，會往上層傳）。 */
export function hasRecentUserActivation(): boolean {
    if (typeof navigator === "undefined") return false;
    const activation = (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation;
    return activation?.isActive === true;
}
