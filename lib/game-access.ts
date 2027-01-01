import type { GameTemplate } from "./game-types";

/** 工坊裝的遊戲用這個作者 ID；舊的沒有 workshopGame 標記，也靠它認出來 */
export const WORKSHOP_GAME_AUTHOR_ID = "qa_workshop";
/** 工坊寫進草稿箱的草稿 ID 開頭 */
export const WORKSHOP_DRAFT_ID_PREFIX = "qa_draft_";

/** 要先問過才能用的三件事 */
export type GameAbility = "role" | "model" | "memory";

const ABILITY_CALLS: Record<GameAbility, RegExp> = {
    role: /getRole(?:Light|Full)?Package/,
    model: /call(?:Global)?LLM/,
    memory: /recordGameEvent/,
};

export const GAME_ABILITIES = Object.keys(ABILITY_CALLS) as GameAbility[];

const ABILITY_LABELS: Record<Exclude<GameAbility, "role">, string> = {
    model: "呼叫模型：會用到你的 API 額度",
    memory: "寫入遊戲記憶：角色之後會記得這局的結果",
};

/** 視窗裡照實說明會用到什麼。沒有選角畫面的遊戲，要讀誰是遊戲自己決定的，這裡擋不到，所以寫法不同 */
export function gameAbilityLabel(template: Pick<GameTemplate, "roleSlots">, ability: GameAbility): string {
    if (ability !== "role") return ABILITY_LABELS[ability];
    return template.roleSlots.length > 0
        ? "讀取你選的角色：人設、記憶和最近的對話"
        : "讀取遊戲選的角色：人設、記憶和最近的對話";
}

type AccessTemplate = Pick<GameTemplate, "workshopGame" | "allowExternalControl" | "gameHtml" | "pickerHtml" | "roleSlots">;

/**
 * 工坊遊戲要先問的事，照遊戲內容判斷；沒用到就是空的。
 * 有高階權限的遊戲走原本的確認，不在這裡管。
 */
export function workshopGameAbilities(template: AccessTemplate): GameAbility[] {
    if (!template.workshopGame || template.allowExternalControl) return [];
    const html = template.roleSlots.length > 0 ? `${template.pickerHtml}\n${template.gameHtml}` : template.gameHtml;
    return GAME_ABILITIES.filter(ability => ABILITY_CALLS[ability].test(html));
}

/** 還沒允許過的才要問 */
export function needsWorkshopPermission(template: AccessTemplate, granted: readonly GameAbility[] | undefined): boolean {
    return workshopGameAbilities(template).some(ability => !granted?.includes(ability));
}

/** 只有原本的高階遊戲、而且這次按過允許，才跟 Float 同源；工坊遊戲永遠隔離 */
export function gameFrameSandbox(template: Pick<GameTemplate, "allowExternalControl">, advancedAllowed: boolean): string {
    return template.allowExternalControl && advancedAllowed ? "allow-scripts allow-same-origin" : "allow-scripts";
}

export function assertGameAbility(
    template: Pick<GameTemplate, "allowExternalControl">,
    session: { advancedAllowed: boolean; granted: readonly GameAbility[] },
    ability: GameAbility,
): void {
    if (template.allowExternalControl ? session.advancedAllowed : session.granted.includes(ability)) return;
    throw new Error("該遊戲未獲得高階遊戲權限，不能讀取角色包、呼叫模型或寫入遊戲記憶。");
}

/** 工坊遊戲有角色槽位時，只碰得到她在選角畫面選的人 */
export function assertChosenCharacters(
    template: Pick<GameTemplate, "allowExternalControl" | "roleSlots">,
    chosenIds: readonly string[],
    requestedIds: readonly string[],
): void {
    if (template.allowExternalControl || template.roleSlots.length === 0) return;
    if (requestedIds.some(id => !chosenIds.includes(id))) throw new Error("這個角色沒有選進這局遊戲。");
}

/** 這一局是不是只有一位角色。遊戲自己說的，或這局只選了他一位；連線、一次要好幾位、不知道還有誰的，都當作有別人在 */
export function isAloneAtTable(table: { said: boolean; chosenIds: readonly string[]; requestedIds: readonly string[]; online: boolean }): boolean {
    const chosen = new Set(table.chosenIds), seen = new Set([...chosen, ...table.requestedIds]);
    return !table.online && seen.size === 1 && (table.said || chosen.size === 1);
}
