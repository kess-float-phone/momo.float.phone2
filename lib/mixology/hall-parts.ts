// lib/mixology/hall-parts.ts
// 獨家特調 · 配方槽位引用的服務端校驗。
//
// 配方分享出去的是「引用 + 順序 + 生效條件」，材料本體在酒材頁各自成條目。
// 這裡的輸入是別人寫的、且會原樣發給每一個下載者的資料，所以一律按白名單
// 逐欄位重建，不做透傳：形狀不對、超長、越界的一概丟掉。
// 抽成獨立模組是為了能脫離路由單測——這段錯了不會報錯，只會讓所有人的配方悄悄變形。

/** 只能放一件的格：疊了也沒意義，直接判非法，免得別人下載下來一臉問號 */
export const SINGLE_PART_KINDS: readonly string[] = ["character", "persona", "preface"];
/** 整份引用陣列的條數上限：純防濫用的護欄（正常配方遠碰不到），不是玩法限制 */
export const MAX_RECIPE_PARTS = 200;

const COMPARE_OPS: readonly string[] = [">", ">=", "<", "<=", "=", "!="];

export type PartCondition =
    | { type: "turn"; after: number }
    | { type: "var"; name: string; op: string; value: string }
    | { type: "keyword"; words: string[]; within?: number }
    | { type: "chance"; percent: number };

export type RecipePartRef = {
    id: string;
    kind: string;
    name: string;
    builtin?: boolean;
    when?: PartCondition;
};

function cleanText(value: unknown, maxLength: number): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

/**
 * 生效條件：按白名單重建。任何一項不合法就返回 undefined——
 * 寧可這一件變成「一直出現」，也不讓來路不明的結構進到別人的配方里。
 */
export function normalizePartCondition(value: unknown): PartCondition | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    const type = cleanText(record.type, 12);
    if (type === "turn") {
        const after = Math.floor(Number(record.after));
        if (!Number.isFinite(after) || after < 0 || after > 9999) return undefined;
        return { type: "turn", after };
    }
    if (type === "var") {
        const name = cleanText(record.name, 40);
        const op = cleanText(record.op, 2);
        const varValue = cleanText(record.value, 80);
        if (!name || !varValue || !COMPARE_OPS.includes(op)) return undefined;
        return { type: "var", name, op, value: varValue };
    }
    if (type === "keyword") {
        if (!Array.isArray(record.words)) return undefined;
        const words = record.words.map((word) => cleanText(word, 40)).filter(Boolean).slice(0, 12);
        if (!words.length) return undefined;
        const within = Math.floor(Number(record.within));
        const scope = Number.isFinite(within) && within > 1 ? Math.min(within, 50) : undefined;
        return scope ? { type: "keyword", words, within: scope } : { type: "keyword", words };
    }
    if (type === "chance") {
        const percent = Math.floor(Number(record.percent));
        if (!Number.isFinite(percent) || percent < 0 || percent > 100) return undefined;
        return { type: "chance", percent };
    }
    return undefined;
}

/**
 * 機括是唯一一類「下載下來會在別人裝置上按輪執行、還能改寫對話」的材料，
 * 所以除了通用的 payload 體積上限，再單獨卡一道：程式碼寫不了那麼長，
 * 介面擺放必須是一份認得出的資料。卡緊一點也讓混淆塞大段東西變得更難。
 */
const MAX_MECHANISM_SCRIPT = 40_000;
const MAX_MECHANISM_PANEL = 200_000;
const MECHANISM_DOCKS: readonly string[] = ["left", "right", "bottom", "float"];

/**
 * 介面擺放：只看形狀，不夾邊界。數值越界交給下載方的 normalizeMixPanelLayout
 * 去夾——這一段刻意不 import 應用側模組，好脫離執行時單測。
 */
function isPanelLayout(value: unknown): boolean {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    for (const key of ["x", "y", "w", "h"]) {
        if (!Number.isFinite(Number(record[key]))) return false;
    }
    if (record.chrome !== undefined && record.chrome !== "bar" && record.chrome !== "none") return false;
    if (record.z !== undefined && !Number.isFinite(Number(record.z))) return false;
    return true;
}

export function validateMechanismPayload(payload: unknown): string | null {
    if (!payload || typeof payload !== "object") return "missing_payload";
    const record = payload as Record<string, unknown>;
    const script = typeof record.script === "string" ? record.script : "";
    const panel = typeof record.panelHtml === "string" ? record.panelHtml : "";
    if (script.length > MAX_MECHANISM_SCRIPT) return "機括的邏輯程式碼太長了。";
    if (panel.length > MAX_MECHANISM_PANEL) return "機括的介面程式碼太長了。";
    if (!script.trim() && !panel.trim()) return "這件機括是空的：邏輯和介面至少要寫一樣。";
    if (record.dock !== undefined && record.dock !== null && !MECHANISM_DOCKS.includes(String(record.dock))) {
        return "invalid_dock";
    }
    // 擺放是純資料（百分比座標與幾個開關），下載方拿到後還會自己夾一遍邊界；
    // 這裡只擋住"根本不是一份擺放"的東西。
    if (record.layout !== undefined && record.layout !== null && !isPanelLayout(record.layout)) {
        return "invalid_layout";
    }
    // 不再要求"配了介面就得宣告畫在哪"。擺放已經收進介面程式碼裡（mix.move / mix.size /
    // mix.chrome …），新材料本來就沒有 layout 與 dock 欄位；下載方拿到後給一箇中性起始值，
    // 第一幀之後由介面程式碼自己挪走。這裡再攔一道，等於把新寫法全擋在門外。
    return null;
}

/** 條件超過上限時，裁掉或丟掉都會讓別人拿到不一樣的出現時機，所以要擋下來講清楚 */
function partConditionOverflows(value: unknown): boolean {
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    const longer = (text: unknown, max: number) => cleanText(text, Infinity).length > max;
    if (record.type === "turn") return Number(record.after) >= 10000;
    if (record.type === "var") return longer(record.name, 40) || longer(record.value, 80);
    if (record.type === "keyword" && Array.isArray(record.words)) {
        return record.words.filter((word) => cleanText(word, 1)).length > 12 || record.words.some((word) => longer(word, 40));
    }
    return false;
}

/** 校驗並清洗配方槽位引用；不合法返回錯誤碼 */
export function normalizeRecipeParts(
    value: unknown,
    options: { materialKinds: readonly string[]; maxPayload: number },
): { parts: RecipePartRef[] } | { error: string } {
    if (!Array.isArray(value) || value.length === 0) return { error: "missing_parts" };
    if (value.length > MAX_RECIPE_PARTS) return { error: "too_many_parts" };
    const parts: RecipePartRef[] = [];
    // 一格可以疊多件，所以記的是每格已經收了幾件，不再是「這格出現過沒有」
    const kindCount = new Map<string, number>();
    for (const item of value) {
        if (!item || typeof item !== "object") return { error: "invalid_part" };
        const record = item as Record<string, unknown>;
        const id = cleanText(record.id, 160);
        const kind = cleanText(record.kind, 20);
        const name = cleanText(record.name, 80);
        const builtin = record.builtin === true;
        if (!id || !name || !options.materialKinds.includes(kind)) return { error: "invalid_part" };
        if (builtin && !id.startsWith("mix_builtin_")) return { error: "invalid_builtin_part" };
        const used = kindCount.get(kind) ?? 0;
        if (SINGLE_PART_KINDS.includes(kind) && used >= 1) return { error: "too_many_parts_in_kind" };
        kindCount.set(kind, used + 1);
        if (!SINGLE_PART_KINDS.includes(kind) && partConditionOverflows(record.when)) {
            return { error: `「${name}」的出現條件超過上限（輪數最多 9999、關鍵詞最多 12 個且每個 40 字、變數名 40 字、比較值 80 字），改短後再分享。` };
        }
        // 角色卡與面具不設條件；其餘按白名單重建，非法就當沒條件
        const when = SINGLE_PART_KINDS.includes(kind) ? undefined : normalizePartCondition(record.when);
        const base: RecipePartRef = builtin ? { id, kind, name, builtin: true } : { id, kind, name };
        parts.push(when ? { ...base, when } : base);
    }
    if (!kindCount.has("character")) return { error: "配方缺角色卡，沒法分享。" };
    if (JSON.stringify(parts).length > options.maxPayload) return { error: "配方引用資料過大。" };
    return { parts };
}
