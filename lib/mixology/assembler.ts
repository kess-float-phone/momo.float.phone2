// lib/mixology/assembler.ts
// 獨家特調 · 裝配器：把一杯特調（角色卡 + 各槽材料）裝配成提示詞。
//
// 一格可以疊多件材料：累加型的格（基底/風味/杯型/苦精）把這一疊依次拼接，
// 小票/尾調每件各自成塊（一輪可同時帶多個狀態列/小劇場，多塊時開標籤帶名字），
// 擇一型的格（角色卡/面具）只用第一件。帶條件的材料由呼叫方先篩過再交進來。
//
// 固定裝配順序（創作者不可調，保證"任意搭配都不散架"）：
//   序言 → 基底 → 角色資料 → 世界與劇情 → 風味 → 杯型 → 狀態列契約 → 示例對話
//   → [對話歷史] → 苦精（離生成最近，權重最高）
// 開場白作為首條 assistant 訊息單獨返回，不進系統提示詞。
// 所有材料文本支援 {{char}} / {{user}} 宏；空欄位整段消失，不留空殼標題。

import type {
    MixCharacterCard,
    MixEncoreMaterial,
    MixMaterial,
    MixMaterialKind,
    MixPersonaMaterial,
    MixSectionTitleKey,
    MixState,
    MixTextMaterial,
    MixTicketMaterial,
} from "./types";
import { MIX_SECTION_TITLE_DEFAULTS, mixEncoreRenderHtml } from "./types";
import { createBuiltinChecklist, upgradeMixFactoryText } from "./builtin";
import type { MixHookSection } from "./mechanism-protocol";
import { MIX_CARD_NAME_LABEL, fillMixCardNameHeading, isMixCardFreeform, mixCardProfileText, mixCardTextHasNameHeading, mixCardWorldText } from "./card-freeform";

export const MIX_DEFAULT_USER_NAME = "你";

// 殼標記用「狀態列」而不是應用裡的比喻詞「小票」——提示詞是寫給模型看的，
// 模型不知道"小票"是什麼，但一眼能懂"狀態列"。
export const MIX_TICKET_OPEN = "[狀態列]";
export const MIX_TICKET_CLOSE = "[/狀態列]";

/** 小劇場殼標記：尾調寫了契約時，AI 的加演內容放進這對標籤 */
export const MIX_ENCORE_OPEN = "[小劇場]";
export const MIX_ENCORE_CLOSE = "[/小劇場]";

export type MixAssembleInput = {
    character: MixCharacterCard;
    /**
     * 其餘槽位材料：每格是一疊（已由呼叫方按生效條件篩過、按順序排好）。
     * 累加型的格（基底/風味/杯型/苦精）整疊依次拼接，小票/尾調每件各自成塊，
     * 擇一型的格（角色卡/面具）只看第一件。
     */
    materials: Partial<Record<MixMaterialKind, MixMaterial[]>>;
    /** 使用者的名字，空則用預設 */
    userName?: string;
    /** 選用的開場索引，越界時回退到 0 */
    openingIndex?: number;
    /** 當前記住的值，供 {{狀態.X}} 宏取用 */
    state?: MixState;
    /** 機括落杯前鉤子掛進來的段：按 at 接在對應分段之後，標題由機括自帶 */
    sections?: MixHookSection[];
};

export type MixAssembledPrompt = {
    /** 系統提示詞（對話歷史之前的全部內容） */
    system: string;
    /** 苦精：注入在對話歷史之後、本輪生成之前；無苦精材料時為空串 */
    postHistory: string;
    /** 開場白（已替換宏），作為首條 assistant 訊息；角色卡沒寫開場時為空串 */
    opening: string;
    /** 本局是否帶小票（執行時據此決定是否剝取小票塊） */
    hasTicket: boolean;
    /** 本局尾調是否為 AI 小劇場（有契約且有渲染程式碼） */
    hasEncore: boolean;
};

function escapeForHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * 替換 {{char}} / {{user}} / {{狀態.X}}。
 * escapeHtml：替換結果要插進 HTML（開場畫布就是這種情況）時開啟——
 * 只轉義被替換進去的那幾個值，不動作者自己寫的標籤。這個名字是使用者自己填的，
 * 但一個叫「<b>」的名字照樣能把畫布的結構改壞，所以插進 HTML 前一律轉義。
 */
export function applyMixMacros(
    text: string,
    charName: string,
    userName: string,
    state?: MixState,
    options?: { escapeHtml?: boolean },
): string {
    const esc = options?.escapeHtml ? escapeForHtml : (v: string) => v;
    // 名字先記位置、最後才放進去：名字裡的 $&、{{user}}、{{狀態.X}} 都照原樣，不會再被換一次
    const marked = text.replace(/\{\{\s*(char|user)\s*\}\}/gi, (_all, who: string) => (who.toLowerCase() === "char" ? "\u0001" : "\u0002"));
    const names = (value: string, escape: (v: string) => string) =>
        value.replace(/[\u0001\u0002]/g, (mark) => escape(mark === "\u0001" ? charName : userName));
    // {{狀態.好感度}}：取小票裡勾了「記住」的值；沒有這個值時整個宏留空，不留佔位符
    const filled = marked.replace(/\{\{\s*狀態\s*[.．。]\s*([^}]+?)\s*\}\}/g, (_all, name: string) => {
        const value = state?.[names(String(name), (v) => v).trim()];
        return value === undefined ? "" : esc(String(value));
    });
    return names(filled, esc);
}

/** 一疊材料的正文按順序拼起來（累加型的格用） */
/**
 * 一格里的材料拼成一段的正文。
 * 只疊了一件時正文直接跟在 # 段標題下面——那個段標題就是這一格在介面上的名字；
 * 疊了多件時每件多一層 ##，標題用材料自己的名字（吧檯上的疊層本來就是按名字排的）。
 */
function stackBody(materials: MixMaterial[] | undefined, apply: (text: string) => string): string {
    const items = (materials ?? [])
        .map((m) => ({
            name: m.name?.trim() ?? "",
            text: typeof (m as MixTextMaterial).content === "string" ? upgradeMixFactoryText((m as MixTextMaterial).content.trim()) : "",
        }))
        .filter((item) => item.text);
    if (!items.length) return "";
    if (items.length === 1) return apply(items[0].text);
    return items.map((item, i) => `## ${apply(item.name || `第 ${i + 1} 件`)}\n${apply(item.text)}`).join("\n\n");
}

function sectionBlock(title: string, lines: (string | null)[]): string | null {
    const kept = lines.filter((l): l is string => Boolean(l));
    if (!kept.length) return null;
    return `# ${title}\n${kept.join("\n\n")}`;
}

// 序言是一種材料（kind: "preface"，擇一）：配了就用材料內容，沒配這一段就
// 不存在——與基底/杯型同規則，絕不暗地裡墊預設（官方出廠序言在槽位候選
// 第一位，想要預設文案選它即可）。

// 正文標記協議是 App 的渲染協議，內建且常駐——放在段首、使用者杯型內容之後接，
// 不隨材料缺失而消失（裝飾 CSS 與正文渲染都依賴這四種標記）。
const PROSE_PROTOCOL = [
    "## 正文標記規則（系統內建）",
    "介面按此渲染，務必遵守：",
    "- 所有文字一律用台灣繁體中文；角色設定或材料寫明要說其他語言的，照設定。",
    "- 說出口的話用「」包裹；未說出口的心聲用 * * 包裹。",
    "- 場景或時間切換時，單獨一行用【】標出。",
    "- 需要重讀的詞可用 ~ ~ 包裹。",
    "- 除以上四種外，不要使用任何其他富文本標記（不用 Markdown 標題、粗體、列表）。",
    "- 僅當劇情確實需要呈現表格、卡片、圖示、介面之類的版式時，可以寫一段獨立成段、從 < 開頭的 HTML 片段（含內聯 CSS），介面會就地渲染；程式碼或資料用 ``` 圍起來。日常敘事不要用。",
].join("\n");

/** 具名開標籤：一輪多塊時塊靠名字對號入座（[狀態列:心情卡]） */
export function mixNamedOpen(open: string, name: string): string {
    return `${open.slice(0, -1)}:${name.trim()}]`;
}

/** 數值不能沒有理由就跳；加減多少讓劇情決定，配方作者自己寫了規則的照配方 */
const MIX_TICKET_VALUE_RULE = "有數值的項目沿用上一輪，沒有明確原因就不變；變多少照這一輪的劇情。輸出契約另外寫了規則的，照輸出契約。";

/**
 * 狀態列契約段：把小票材料的 contract 包進固定殼指令。
 * 單張 = 老格式（不具名的殼，舊對局提示詞逐字不變）；
 * 多張 = 每張一塊，開標籤帶小票名，回覆開頭按順序依次輸出。
 */
function ticketSection(tickets: MixTicketMaterial[], charName: string, userName: string, state: MixState | undefined, title: string): string | null {
    const withContract = tickets.filter((t) => t.contract?.trim());
    if (!withContract.length) return null;
    if (withContract.length === 1) {
        return [
            `# ${title}`,
            `輸出格式：每輪回覆的最開頭，第一行輸出 ${MIX_TICKET_OPEN}，隨後按「輸出契約」的要求逐行填寫本輪的實際資料，以 ${MIX_TICKET_CLOSE} 單獨一行收束，之後空一行再寫正文。任何一輪都不要省略這一段。${MIX_TICKET_VALUE_RULE}`,
            "## 輸出契約",
            applyMixMacros(withContract[0].contract.trim(), charName, userName, state),
        ].join("\n");
    }
    const lines = [
        `# ${title}`,
        `輸出格式：本局有 ${withContract.length} 個狀態列，每輪回覆的最開頭按下面的順序逐個輸出，彼此獨立成塊：每塊第一行輸出帶名字的開標籤（如 ${mixNamedOpen(MIX_TICKET_OPEN, withContract[0].name)}），隨後按該塊「輸出契約」的要求逐行填寫本輪的實際資料，以 ${MIX_TICKET_CLOSE} 單獨一行收束。全部塊輸出完之後空一行再寫正文。任何一輪都不要省略任何一塊。${MIX_TICKET_VALUE_RULE}`,
    ];
    for (const ticket of withContract) {
        lines.push(
            `## ${mixNamedOpen(MIX_TICKET_OPEN, ticket.name)} 的輸出契約`,
            applyMixMacros(ticket.contract?.trim(), charName, userName, state),
        );
    }
    return lines.join("\n");
}

/**
 * 小劇場契約段：格式說明在前，內容要求在後；沒寫契約的不進提示詞。
 * 單出 = 老格式；多出 = 每出一塊、開標籤帶名。
 * 每輪必演——殼指令不給"這輪好像不用演"的臺階：條件式措辭會讓模型在長篇裡
 * 越來越常把末尾塊整個吞掉（歷史先例又會放大這一點）。創作者真想按條件上演，
 * 在契約裡自己寫條件，契約的要求壓得過這句預設。
 */
function encoreSection(encores: MixEncoreMaterial[], charName: string, userName: string, state: MixState | undefined, title: string): string | null {
    const withContract = encores.filter((e) => e.contract?.trim());
    if (!withContract.length) return null;
    if (withContract.length === 1) {
        return [
            `# ${title}`,
            `輸出格式：每輪回覆的最末尾（正文之後）輸出這一塊，整塊用 ${MIX_ENCORE_OPEN}...${MIX_ENCORE_CLOSE} 包裹，內容按「輸出契約」的要求寫。任何一輪都不要省略這一塊。`,
            "## 輸出契約",
            applyMixMacros(withContract[0].contract!.trim(), charName, userName, state),
        ].join("\n");
    }
    const lines = [
        `# ${title}`,
        `輸出格式：本局有 ${withContract.length} 個小劇場，每輪回覆的最末尾（正文之後）按下面的順序全部輸出，彼此獨立成塊：每塊用帶名字的開標籤（如 ${mixNamedOpen(MIX_ENCORE_OPEN, withContract[0].name)}）開頭，以 ${MIX_ENCORE_CLOSE} 收束。任何一輪任何一塊都不要省略。`,
    ];
    for (const encore of withContract) {
        lines.push(
            `## ${mixNamedOpen(MIX_ENCORE_OPEN, encore.name)} 的輸出契約`,
            applyMixMacros(encore.contract!.trim(), charName, userName, state),
        );
    }
    return lines.join("\n");
}

function exampleSection(card: MixCharacterCard, charName: string, userName: string, title: string): string | null {
    const examples = card.examples?.filter((e) => e.text.trim());
    if (!examples?.length) return null;
    const lines = examples.map((e) =>
        `${e.role === "user" ? userName : charName}：${applyMixMacros(e.text.trim(), charName, userName)}`,
    );
    return `# ${title}\n以下僅為文風示範，不是已發生的劇情：\n${lines.join("\n")}`;
}

export function assembleMixPrompt(input: MixAssembleInput): MixAssembledPrompt {
    const card = input.character;
    const charName = card.charName?.trim() || card.name.trim() || "角色";
    const m = input.materials;
    // 擇一型的格：取這一疊裡的第一件
    const firstOf = <T extends MixMaterial>(kind: MixMaterialKind): T | undefined => {
        const found = m[kind]?.find((item) => item.kind === kind);
        return found as T | undefined;
    };
    const persona = firstOf<MixPersonaMaterial>("persona");
    const preface = firstOf<MixTextMaterial>("preface");
    // 使用者的名字：顯式傳入 > 面具材料裡填的 > 預設「你」
    const userName = input.userName?.trim() || persona?.userName?.trim() || MIX_DEFAULT_USER_NAME;
    // 小票/尾調是多塊並行的格：條件命中的全部生效，每件各自成塊
    const tickets = (m.ticket ?? []).filter((item): item is MixTicketMaterial => item.kind === "ticket");
    const encores = (m.encore ?? []).filter((item): item is MixEncoreMaterial => item.kind === "encore");

    const apply = (text: string) => applyMixMacros(text, charName, userName, input.state);
    // 兩段資料的正文：表單式由各框拼成 ## 小節，一框式取作者寫的原文（口徑見 card-freeform）
    const profileText = mixCardProfileText(card);
    const worldText = mixCardWorldText(card);

    // 分段標題：序言材料可整套覆寫（讓標題措辭跟上序言定的基調），
    // 留空/預設的鍵用預設標題；標題裡也吃 {{char}}/{{user}} 宏。
    const customTitles = preface?.sectionTitles ?? {};
    const sectionTitle = (key: MixSectionTitleKey): string => {
        const raw = customTitles[key];
        const custom = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
        return custom ? apply(custom) : MIX_SECTION_TITLE_DEFAULTS[key];
    };

    // 累加型的格：這一疊裡條件滿足的全部按順序拼接
    const baseText = stackBody(m.base, apply);
    const flavorText = stackBody(m.flavor, apply);
    const glassText = stackBody(m.glass, apply);
    const strengthText = stackBody(m.strength, apply);
    // 核對：輸出格式檢查，疊多件按順序拼；與序言同規則——槽裡沒裝就沒有這一段（官方出廠件可選）
    // 官方核對裡點名的段落要跟著序言改的標題走；使用者自己寫的核對不動
    const factoryChecklist = createBuiltinChecklist().content;
    const checklist = (m.checklist ?? []).map((item) => {
        if ((item as MixTextMaterial).content !== factoryChecklist) return item;
        const content = factoryChecklist.replace(/「(正文輸出要求|狀態列|小劇場)」/g, (all, name: string) => {
            const key = (["glass", "ticket", "encore"] as const).find((k) => MIX_SECTION_TITLE_DEFAULTS[k] === name);
            return key && sectionTitle(key) !== name ? `「${sectionTitle(key)}」` : all;
        });
        return { ...(item as MixTextMaterial), content };
    });
    const checklistText = stackBody(checklist, apply);

    // 機括掛段：某一段本身為空（沒裝面具、沒有文風）時掛在它上面的內容照樣出現，
    // 位置就是那一段本來該在的位置。宏照常替換，多件機括按鉤子跑的順序依次接。
    const hung = (key: MixSectionTitleKey): string[] =>
        (input.sections ?? []).filter((item) => item.at === key).map((item) => apply(item.text));
    const withHung = (key: MixSectionTitleKey, own: string | null): string | null => {
        const extra = hung(key);
        if (!extra.length) return own;
        return [own, ...extra].filter((part): part is string => Boolean(part)).join("\n\n");
    };

    const sections: (string | null)[] = [
        // 序言：配了才有，宏照常替換；沒配整段消失（與其他段一致）
        preface?.content.trim() ? apply(preface.content.trim()) : null,
        withHung("base", baseText ? `# ${sectionTitle("base")}\n${baseText}` : null),
        // 角色資料：分框表單時每框一個 ##；一框式時作者寫的正文（含自己的 ## 小節）原樣進來。
        // 角色名兩種模式都由卡名提供——一框式正文裡作者自己寫了 ## 角色名 才不重複補。
        // 卡名是資料，不再套宏；只有作者寫的正文要換
        withHung("character", sectionBlock(sectionTitle("character"), isMixCardFreeform(card) && mixCardTextHasNameHeading(profileText)
            ? [fillMixCardNameHeading(apply(profileText), charName)]
            : [`## ${MIX_CARD_NAME_LABEL}\n${charName}`, profileText ? apply(profileText) : null])),
        // 使用者資料：{{user}} 是誰。由面具材料提供，幫模型稱呼與理解對面的人
        withHung("persona", persona && persona.content.trim()
            ? [
                // 標題寫「名字」不寫「你的名字」：提示詞裡的「你」指的是模型自己，
                // 用介面上那個詞會指代不清。其餘標題一律與介面一致。
                persona.userName?.trim()
                    ? `# ${sectionTitle("persona")}\n## 名字\n${apply(persona.userName.trim())}`
                    : `# ${sectionTitle("persona")}`,
                `## 使用者人設\n${apply(persona.content.trim())}`,
            ].join("\n\n")
            : null),
        // 世界與劇情：同上。分框時標題跟編輯器裡那個框的標籤一字不差（含「對{{user}}的初始認知」），
        // 裡面的 {{user}} 會統一替換成使用者的名字
        withHung("world", sectionBlock(sectionTitle("world"), [worldText || null].map((l) => (l ? apply(l) : l)))),
        withHung("flavor", flavorText ? `# ${sectionTitle("flavor")}\n${flavorText}` : null),
        // 內建協議在前，作者寫的正文輸出要求接在後面，各自是一個 ## 條目
        withHung("glass", `# ${sectionTitle("glass")}\n${PROSE_PROTOCOL}${glassText ? `\n\n## ${sectionTitle("glass")}\n${glassText}` : ""}`),
        withHung("ticket", ticketSection(tickets, charName, userName, input.state, sectionTitle("ticket"))),
        withHung("encore", encoreSection(encores, charName, userName, input.state, sectionTitle("encore"))),
        withHung("examples", exampleSection(card, charName, userName, sectionTitle("examples"))),
        // 輸出格式檢查：只來自「核對」材料，不做暗兜底
        withHung("checklist", checklistText ? `# ${sectionTitle("checklist")}\n${checklistText}` : null),
    ];

    const openings = card.openings.filter((o) => o.trim());
    const idx = Number.isInteger(input.openingIndex) ? input.openingIndex! : 0;
    const opening = openings.length
        ? apply(openings[idx >= 0 && idx < openings.length ? idx : 0].trim())
        : "";

    return {
        system: sections.filter((s): s is string => Boolean(s)).join("\n\n"),
        postHistory: strengthText
            ? `【最高優先順序要求】\n${strengthText}`
            : "",
        opening,
        hasTicket: tickets.some((t) => t.contract?.trim() && t.renderHtml?.trim()),
        hasEncore: encores.some((e) => e.contract?.trim() && mixEncoreRenderHtml(e).trim()),
    };
}
