// lib/mixology/types.ts
// 獨家特調 · 領域型別：材料（七類）、特調方案、對局。
//
// 心智模型：角色卡也是一種材料；玩家把材料收進酒櫃，在吧檯給每個槽位
// 各挑一件調成「特調」，特調可命名儲存/分享。對局 = 角色卡 + 特調的一次執行。
// 本檔案只定義資料形狀，裝配見 assembler.ts，存取見 storage.ts。

import { clipText } from "../clip-text";

/** 材料種類（槽位一一對應） */
export type MixMaterialKind =
    | "character" // 角色卡
    | "persona"   // 面具：使用者人設（{{user}} 的名字與設定）
    | "preface"   // 序言：提示詞最頂上的開場說明（擇一；不配則沒有這一段）
    | "base"      // 基底：扮演總綱
    | "flavor"    // 風味：文風
    | "glass"     // 杯型：輸出格式
    | "strength"  // 苦精：尾部強化（離生成最近、權重最高）
    | "ticket"    // 小票：狀態資料卡（輸出契約 + 渲染程式碼）
    | "garnish"   // 外觀：介面美化 CSS
    | "encore"    // 尾調：隨卡互動 HTML 小品
    | "checklist" // 核對：輸出格式檢查——系統提示詞最後一節的收尾清單（疊加；不配則沒有這一段，官方出廠件可選）
    | "filter"    // 濾網：正則清洗正文（不進提示詞）
    | "mechanism"; // 機括：沙盒裡跑的鉤子邏輯 + 常駐介面

export const MIX_KIND_LABELS: Record<MixMaterialKind, string> = {
    character: "角色卡",
    persona: "面具",
    preface: "序言",
    base: "基底",
    flavor: "風味",
    glass: "杯型",
    strength: "苦精",
    ticket: "小票",
    garnish: "外觀",
    encore: "尾調",
    checklist: "核對",
    filter: "濾網",
    mechanism: "機括",
};

/** 吧檯槽位順序（角色卡永遠第一槽） */
export const MIX_SLOT_ORDER: MixMaterialKind[] = [
    "character", "persona", "preface", "base", "flavor", "glass", "strength", "ticket", "garnish", "encore", "checklist", "filter", "mechanism",
];

/** TAB 上大字下面那行小字：說明這一類到底幹什麼（不進提示詞的種類標它的實際職責） */
export const MIX_KIND_SECTION_LABELS: Record<MixMaterialKind, string> = {
    character: "角色資料",
    persona: "使用者資料",
    preface: "開場說明",
    base: "扮演總綱",
    flavor: "文風",
    glass: "正文輸出要求",
    strength: "最高優先順序",
    ticket: "狀態列",
    garnish: "介面樣式",
    encore: "小劇場",
    checklist: "輸出格式檢查",
    filter: "正則替換",
    mechanism: "可執行邏輯",
};

/** 必選槽：沒配齊不能開局；其餘槽可留空 */
export const MIX_REQUIRED_KINDS: MixMaterialKind[] = ["character"];

/**
 * 疊放語義：
 * concat = 這一格里條件滿足的全部生效，按順序依次拼接（多段文風疊加、主裝飾 + 補丁裝飾；
 *          小票/尾調是"多塊並行"——每件各自成塊，一輪可同時帶多個狀態列與小劇場）；
 * first  = 只用第一件條件滿足的（一局只有一張角色卡、一副面具）。
 */
export const MIX_SLOT_STACK: Record<MixMaterialKind, "concat" | "first"> = {
    character: "first",
    persona: "first",
    preface: "first",
    base: "concat",
    flavor: "concat",
    glass: "concat",
    strength: "concat",
    ticket: "concat",
    garnish: "concat",
    encore: "concat",
    checklist: "concat",
    filter: "concat",
    mechanism: "concat",
};

/** 不給設生效條件的格：擇一型的格不吃條件（角色卡/面具沒了這一局就不成立，序言恆在頂端） */
export const MIX_NO_CONDITION_KINDS: MixMaterialKind[] = ["character", "persona", "preface"];

/**
 * 會在下載方裝置上「按輪執行、且能改寫對話」的材料。
 * 小票與尾調也帶 JS，但它們只在沙盒 iframe 裡畫自己那一塊，動不了對話內容；
 * 機括不一樣——它能改你發出去的話、改你看到的正文、以你的身份發言，
 * 所以上架與入櫃兩頭都要單獨說明白，不能混在普通材料裡悄悄過。
 */
export const MIX_ACTIVE_CODE_KINDS: MixMaterialKind[] = ["mechanism"];

export function mixKindRunsActiveCode(kind: MixMaterialKind): boolean {
    return MIX_ACTIVE_CODE_KINDS.includes(kind);
}

export function mixKindAllowsCondition(kind: MixMaterialKind): boolean {
    return !MIX_NO_CONDITION_KINDS.includes(kind);
}

/**
 * 支援配圖的種類：角色卡 + 三類"看效果"的視覺材料（小票/裝飾/尾調），
 * 列表裡走雙列海報瀑布；其餘純文本材料不配圖，走單列列表。
 */
export const MIX_VISUAL_KINDS: MixMaterialKind[] = ["character", "ticket", "garnish", "encore"];

export function mixKindHasCover(kind: MixMaterialKind): boolean {
    return MIX_VISUAL_KINDS.includes(kind);
}

/** 一件材料最多幾個標籤 / 每個標籤最長几個字：與雲端 normalizeTags 同口徑 */
export const MIX_TAG_MAX = 8;
export const MIX_TAG_LEN = 24;

/**
 * 標籤規整：去空白、去重、掐長度、掐個數。
 * 本地和雲端必須同一套口徑——否則本地看著有九個標籤，釋出上去只剩八個，
 * 作者會以為釋出把標籤吞了。
 */
export function normalizeMixTags(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value) {
        if (typeof item !== "string") continue;
        const tag = clipText(item.trim().replace(/\s+/g, " "), MIX_TAG_LEN);
        if (!tag || out.includes(tag)) continue;
        out.push(tag);
        if (out.length >= MIX_TAG_MAX) break;
    }
    return out;
}

/** 編輯器裡一行文本拆成標籤：逗號、頓號、豎線、井號、空格都算分隔 */
export function parseMixTags(text: string): string[] {
    return normalizeMixTags(text.split(/[,，、|｜#＃\s]+/));
}

/** 標籤回填到編輯器那一行文本 */
export function formatMixTags(tags: string[] | undefined): string {
    return (tags ?? []).join("、");
}

/** 所有材料共有的元資訊 */
export type MixMaterialMeta = {
    id: string;
    kind: MixMaterialKind;
    name: string;
    /** 一句話介紹（列表頁鉤子文案） */
    hook?: string;
    /** 創作者署名（本地自建可空） */
    author?: string;
    /** 創作者頭像 dataURL：入櫃時隨線上條目帶回；自己的材料展示本地創作者資料，不用這個欄位 */
    authorAvatar?: string;
    tags?: string[];
    /** 封面圖 dataURL 或遠端地址（角色卡強烈建議有） */
    cover?: string;
    /** 已上架到酒材頁時的線上 id：有它才談得上"更新已釋出版本" */
    publishedId?: string;
    /** 最近一次同步到雲端成功時的 updatedAt 快照；本地 updatedAt 比它新 = 有未上架修改 */
    publishedAt?: number;
    /**
     * 來自酒材頁/配方頁的別人的作品。與應用市場、遊戲大廳同規矩：
     * 能拿來開局，但站內不展示正文、不能編輯、不能匯出、不能二次釋出。
     */
    imported?: boolean;
    createdAt: number;
    updatedAt: number;
};

/** 角色卡：AI 讀的欄位全部可選（空欄位裝配時整段消失），只有名字必填 */
export type MixCharacterCard = MixMaterialMeta & {
    kind: "character";
    /** 角色名（對局中的 {{char}}） */
    charName: string;
    /** 基礎資訊：年齡/身高/職業等，自由文本或鍵值行 */
    baseInfo?: string;
    personality?: string;
    appearance?: string;
    background?: string;
    /** 世界觀：所處世界的公共設定 */
    worldview?: string;
    /** 對 user 的初始認知：開局時角色"知道"user 什麼 */
    cognition?: string;
    /** 關係與身份推薦：user 可代入哪些身份、各身份下關係如何 */
    relations?: string;
    /** 當前劇情：開局時間點的情境 */
    plot?: string;
    /** 開場白（可多個，玩家開局挑一個；純文本，進對局與提示詞） */
    openings: string[];
    /** 開場畫布：點進卡詳情時鋪在封面蒙版上的門面頁（HTML，沙盒渲染，不進提示詞） */
    canvas?: string;
    /** 示例對話：文風錨點（user/char 輪次） */
    examples?: { role: "user" | "char"; text: string }[];
    /** 附加設定：NPC、私設名詞表等自由區 */
    extra?: string;
    /**
     * 資料的編輯模式。預設/"form" = 分框表單：上面九個欄位各佔一框；
     * "freeform" = 一框式：角色資料、世界與劇情各一個大框，正文（含作者自己寫的 ## 小節）
     * 原樣進提示詞，此時上面九個欄位一律為空，profileText / worldText 才是正文。
     * 角色名不在框裡：仍由 charName 提供，裝配時自動補 ## 角色名。
     */
    profileMode?: MixCardProfileMode;
    /** 一框式的「角色資料」正文（僅 profileMode 為 "freeform" 時有意義） */
    profileText?: string;
    /** 一框式的「世界與劇情」正文（僅 profileMode 為 "freeform" 時有意義） */
    worldText?: string;
    /** @deprecated 已被開場畫布取代，僅為相容舊資料保留 */
    authorNote?: string;
};

/** 角色卡資料的編輯模式：分框表單 / 一框式 */
export type MixCardProfileMode = "form" | "freeform";

/** 可由序言材料覆寫標題的提示詞分段 */
export type MixSectionTitleKey =
    | "base"      // 扮演總綱
    | "character" // 角色資料
    | "persona"   // 使用者資料
    | "world"     // 世界與劇情
    | "flavor"    // 文風
    | "glass"     // 正文輸出要求
    | "ticket"    // 狀態列
    | "encore"    // 小劇場
    | "examples"  // 示例對話
    | "checklist"; // 輸出格式檢查

/** 各分段的預設標題（編輯器佔位符與裝配器共用，逐字即歷史版本的標題） */
export const MIX_SECTION_TITLE_DEFAULTS: Record<MixSectionTitleKey, string> = {
    base: "扮演總綱",
    character: "角色資料",
    persona: "使用者資料",
    world: "世界與劇情",
    flavor: "文風",
    glass: "正文輸出要求",
    ticket: "狀態列",
    encore: "小劇場",
    examples: "示例對話",
    checklist: "輸出格式檢查",
};

/** 純文本類材料：序言 / 基底 / 風味 / 杯型 / 苦精 */
export type MixTextMaterial = MixMaterialMeta & {
    kind: "preface" | "base" | "flavor" | "glass" | "strength" | "checklist";
    content: string;
    /** 僅序言使用：自定義各分段標題（可用 {{char}}/{{user}} 宏），讓整份提示詞
     *  的措辭跟上序言定下的基調。預設/留空的鍵用預設標題；交叉引用（如輸出
     *  格式檢查裡提到的段名）會跟著換。 */
    sectionTitles?: Partial<Record<MixSectionTitleKey, string>>;
};

/** 面具（使用者人設）：{{user}} 是誰——名字 + 人設正文，裝配成「使用者資料」段 */
export type MixPersonaMaterial = MixMaterialMeta & {
    kind: "persona";
    /** 使用者的名字，替換 {{user}}；留空用預設「你」 */
    userName?: string;
    content: string;
};

/**
 * 小票裡被標成「記住」的一項：每輪從小票原文裡按鍵名抽出來，跨輪留存。
 * 抽不到就保留上一輪的值——寧可停滯，不能跳變。
 */
export type MixTicketVar = {
    /** 變數名，同時就是小票原文裡的鍵名 */
    name: string;
    /** 開局時的初始值 */
    initial?: string;
};

/** 小票：輸出契約進提示詞，渲染程式碼在沙盒 iframe 接管展示 */
export type MixTicketMaterial = MixMaterialMeta & {
    kind: "ticket";
    /** 告訴 AI 每輪在 [小票] 殼內輸出什麼 */
    contract: string;
    /** 完整 HTML（可含 JS），資料經 window.TICKET_RAW / {{RAW}} 注入 */
    renderHtml: string;
    /** 編輯器預覽用示例資料 */
    previewRaw?: string;
    /** 這張小票裡哪幾項要記住（記住的值可被條件判斷、可被 {{狀態.X}} 取用） */
    vars?: MixTicketVar[];
    /**
     * 歷史回傳策略：往期輪次的殼內原文要不要回傳給模型。
     * latest（預設）= 只回傳最近一輪——狀態接續與格式示範都夠用，token 不隨輪數漲；
     * all = 全部回傳——契約需要引用往期內容時用，token 隨輪數線性增長；
     * none = 完全不回傳——純展示、不需要接續也不怕掉格式時最省 token。
     */
    historyFeed?: "latest" | "all" | "none";
};

/** 外觀：對局介面美化（官方語義類 + 介面定位符的 CSS） */
export type MixGarnishMaterial = MixMaterialMeta & {
    kind: "garnish";
    css: string;
};

/** 尾調（小劇場）：AI 按契約輸出加演內容，渲染程式碼負責畫出來；契約留空則為純靜態小品 */
export type MixEncoreMaterial = MixMaterialMeta & {
    kind: "encore";
    /** 告訴 AI 小劇場何時出現、寫什麼；留空則不進提示詞，渲染程式碼作為靜態小品直接展示 */
    contract?: string;
    /** 完整 HTML（可含 JS），AI 輸出經 window.ENCORE_RAW / {{RAW}} 注入 */
    renderHtml?: string;
    /** @deprecated 舊欄位（純靜態 HTML），讀取時等價於 renderHtml */
    html?: string;
    /** 編輯器預覽用示例資料 */
    previewRaw?: string;
    /** 歷史回傳策略（同小票）：latest（預設）只回傳最近一輪，all 全部回傳，none 完全不回傳 */
    historyFeed?: "latest" | "all" | "none";
};

/** 尾調渲染程式碼：新舊欄位統一齣口 */
export function mixEncoreRenderHtml(material: MixEncoreMaterial): string {
    return material.renderHtml ?? material.html ?? "";
}

/** 濾網單條規則：正則查詢 + 替換文本 + 作用模式 */
export type MixFilterRule = {
    /** 查詢（JS 正則，自動帶 g 標誌） */
    find: string;
    /** 替換文本（支援 $1 等捕獲組引用；空串即刪除） */
    replace: string;
    /**
     * display = 僅顯示：存的和發給模型的都是原文，只在渲染前替換，對全部歷史即時生效；
     * context = 進上下文：回覆拆完塊後清洗一遍再入庫，歷史發回模型的是洗過的，只對新回覆生效。
     */
    mode: "display" | "context";
};

/** 濾網：對 AI 正文做正則清洗（拆完狀態列/小劇場塊之後才執行，不碰塊資料，不進提示詞） */
export type MixFilterMaterial = MixMaterialMeta & {
    kind: "filter";
    rules: MixFilterRule[];
};

/**
 * 機括的停靠位。這是第一版的擺放方式——四個寫死的位置，創作者只能挑一個。
 * 現在留著只為了兩件事：認得出老材料，以及給自由擺放提供幾個順手的起手式。
 * 新材料一律用下面的 MixPanelLayout。
 */
export type MixDock = "left" | "right" | "bottom" | "float";

export const MIX_DOCK_LABELS: Record<MixDock, string> = {
    left: "左側欄",
    right: "右側欄",
    bottom: "底部條",
    float: "懸浮球",
};

/**
 * 常駐介面的擺放。位置與尺寸都是「佔對局畫面的百分比」，不是畫素——
 * 同一件機括在 iPhone SE 和 iPad 上要落在同一個相對位置，寫死畫素做不到這件事。
 *
 * 邊界只剩兩條，都是為了「別把對局鎖死」，不是為了限制排版：
 * ① 面板至少有 MIX_PANEL_KEEP_IN 那麼大一塊留在畫面裡，拖不丟；
 * ② 層級壓在應用自己的彈窗之下。
 * 除此之外畫在哪、畫多大、能不能拖、要不要應用畫的外殼，全是創作者說了算。
 */
export type MixPanelLayout = {
    /** 左上角，佔對局畫面寬/高的百分比 */
    x: number;
    y: number;
    /** 寬高，同樣是百分比 */
    w: number;
    h: number;
    /** 高度跟著內容走，h 退化成上限：寫「小膠囊」這類隨內容伸縮的面板用 */
    autoHeight?: boolean;
    /** 玩家能不能拖著走（拖過的位置記在這一局裡，不改材料本身） */
    drag?: boolean;
    /** 玩家能不能拉大小 */
    resize?: boolean;
    /** 應用要不要畫那條帶名字和收起箭頭的把手；none = 外殼全交給創作者 */
    chrome?: "bar" | "none";
    /** 應用要不要畫底板（圓角暗底、描邊、投影）。自己畫背景的關掉它 */
    plate?: boolean;
    /**
     * 按多寬來畫（畫素）。填了之後介面裡的一切按這個寬度排版，應用再整體縮放到面板實際大小——
     * 畫一臺 390 寬的手機、一張卡片時必須用它，否則同一份 CSS 在小面板裡會擠成一團、
     * 在大面板裡又稀稀拉拉，預覽與實際也對不上。不填則介面直接按面板的實際畫素排版。
     */
    designWidth?: number;
    /** 同屏幾件互相壓時的次序，0–9 */
    z?: number;
    /** 開局時收起（只有 chrome 為 bar 時才有收起這回事） */
    collapsed?: boolean;
    /** 掛點（見 MIX_PANEL_SLOTS）；不寫 = float 自由懸浮，老材料全部落在這檔 */
    slot?: MixPanelSlot;
    /** 按鈕位（header/inputbar-*）的圖示：一兩個 emoji 或單字，宿主畫在按鈕上 */
    icon?: string;
};

/**
 * 機括掛點：面板長在對局畫面的哪兒。
 * float（預設）= 自由懸浮層，位置尺寸全由擺放/mix API 說了算；
 * header / inputbar-left / inputbar-right = 宿主在標題欄或輸入欄畫一顆圖示按鈕，
 *   點選開合面板（按鈕由宿主渲染，樣式統一、位置精確，沙盒碰不到宿主排版）；
 * flow-top / flow-bottom = 面板作為一張內嵌卡直接進滾動流（畫布之下 / 輪次流末尾），
 *   隨內容滾動，autoHeight 常開，不可拖不可縮；
 * hidden = 不畫任何東西，介面程式碼在看不見的沙盒裡後臺跑——只靠對白按鈕 / 鉤子驅動、
 *   用 mix.play / mix.toast 與玩家互動的機括（比如「朗讀」）用它。
 */
export const MIX_PANEL_SLOTS = ["float", "header", "inputbar-left", "inputbar-right", "flow-top", "flow-bottom", "hidden"] as const;
export type MixPanelSlot = (typeof MIX_PANEL_SLOTS)[number];

export const MIX_PANEL_SLOT_LABELS: Record<MixPanelSlot, string> = {
    float: "自由懸浮",
    header: "標題欄按鈕",
    "inputbar-left": "輸入欄左側按鈕",
    "inputbar-right": "輸入欄右側按鈕",
    "flow-top": "正文頂部",
    "flow-bottom": "正文尾部",
    hidden: "無介面（後臺執行）",
};

/** 拖丟了撿不回來，所以無論怎麼拖都至少留這麼多在畫面裡（百分比） */
export const MIX_PANEL_KEEP_IN = 8;
/** 面板最小尺寸：再小就點不中了 */
export const MIX_PANEL_MIN_W = 8;
export const MIX_PANEL_MIN_H = 4;
/** 層級上限：再高會壓到應用自己的彈窗上面去 */
export const MIX_PANEL_MAX_Z = 9;

/** 四個老停靠位對應的擺放：只用來把老材料換算過來，編輯器裡不再提供選擇 */
export const MIX_DOCK_PRESETS: Record<MixDock, MixPanelLayout> = {
    left: { x: 2, y: 12, w: 38, h: 52, drag: true, chrome: "bar", plate: true },
    right: { x: 60, y: 12, w: 38, h: 52, drag: true, chrome: "bar", plate: true },
    bottom: { x: 3, y: 58, w: 94, h: 34, drag: true, chrome: "bar", plate: true },
    float: { x: 55, y: 66, w: 45, h: 26, drag: true, chrome: "bar", plate: true, collapsed: true },
};

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num * 100) / 100));
}

/**
 * 規整一份擺放。匯入的 JSON、雲端拿回來的記錄、介面自己 postMessage 上來的請求
 * 都從這裡過一遍——越界的夾回來，認不出的欄位丟掉。
 */
export function normalizeMixPanelLayout(value: unknown): MixPanelLayout | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    const w = clampNum(record.w, MIX_PANEL_MIN_W, 100, 40);
    const h = clampNum(record.h, MIX_PANEL_MIN_H, 100, 30);
    // 允許負數與超過 100：面板可以有一部分在畫面外，只要留得下 KEEP_IN 那一塊
    const x = clampNum(record.x, MIX_PANEL_KEEP_IN - w, 100 - MIX_PANEL_KEEP_IN, 4);
    // 比 KEEP_IN 還矮的面板仍可貼著頂端
    const y = clampNum(record.y, Math.min(0, MIX_PANEL_KEEP_IN - h), 100 - MIX_PANEL_KEEP_IN, 12);
    const layout: MixPanelLayout = { x, y, w, h };
    if (record.autoHeight === true) layout.autoHeight = true;
    layout.drag = record.drag !== false;
    if (record.resize === true) layout.resize = true;
    layout.chrome = record.chrome === "none" ? "none" : "bar";
    layout.plate = record.plate !== false;
    const design = clampNum(record.designWidth, 120, 1600, 0);
    if (design) layout.designWidth = Math.round(design);
    const z = clampNum(record.z, 0, MIX_PANEL_MAX_Z, 0);
    if (Math.round(z)) layout.z = Math.round(z);
    if (record.collapsed === true) layout.collapsed = true;
    if (typeof record.slot === "string" && record.slot !== "float" && (MIX_PANEL_SLOTS as readonly string[]).includes(record.slot)) {
        layout.slot = record.slot as MixPanelSlot;
    }
    if (typeof record.icon === "string" && record.icon.trim()) layout.icon = clipText(record.icon.trim(), 4);
    return layout;
}

/** 一份擺放實際落在哪個掛點 */
export function mixPanelSlotOf(layout: MixPanelLayout | undefined): MixPanelSlot {
    return layout?.slot ?? "float";
}

/**
 * 寫了介面程式碼但沒寫擺放時用的起始值。
 * 擺放是介面自己在程式碼裡用 mix.move / mix.size / mix.chrome … 定的，
 * 這裡只是「程式碼還沒跑起來的那一幀」站的地方：應用一筆都不畫，位置給箇中性的框。
 */
export const MIX_PANEL_DEFAULT_LAYOUT: MixPanelLayout = {
    x: 6, y: 14, w: 88, h: 44, drag: true, chrome: "none", plate: false,
};

/**
 * 一件機括最終按哪份擺放畫。
 * 自己寫了就用自己的；只有老停靠位就換算過來；兩樣都沒有但寫了介面程式碼，
 * 就落在中性的起始值上，等介面程式碼自己挪走——有介面程式碼就有介面，不再另外宣告一次。
 */
export function mixPanelLayoutOf(material: { layout?: MixPanelLayout; dock?: MixDock; panelHtml?: string }): MixPanelLayout | undefined {
    const own = normalizeMixPanelLayout(material.layout);
    if (own) return own;
    if (material.dock) return { ...MIX_DOCK_PRESETS[material.dock] };
    return material.panelHtml?.trim() ? { ...MIX_PANEL_DEFAULT_LAYOUT } : undefined;
}

/** 詳情頁上用一行字說清這份擺放 */
export function mixPanelLayoutSummary(layout: MixPanelLayout): string {
    const slot = mixPanelSlotOf(layout);
    if (slot !== "float") {
        return `${MIX_PANEL_SLOT_LABELS[slot]}${layout.icon ? ` · 圖示 ${layout.icon}` : ""}`;
    }
    const parts = [
        `左 ${layout.x}% · 上 ${layout.y}%`,
        `${layout.w}% × ${layout.autoHeight ? "隨內容" : `${layout.h}%`}`,
    ];
    if (layout.designWidth) parts.push(`按 ${layout.designWidth}px 寬排版`);
    const flags: string[] = [];
    if (layout.drag !== false) flags.push("可拖動");
    if (layout.resize) flags.push("可縮放");
    if ((layout.chrome ?? "bar") === "none") flags.push("無外殼");
    if (layout.plate === false) flags.push("無底板");
    if (flags.length) parts.push(flags.join("、"));
    return parts.join(" · ");
}

/**
 * 自由擺放換算回最接近的老停靠位。老材料改存時一起寫上去，
 * 老版本客戶端拿到這件機括時還能把它掛在個大致對的地方，而不是直接不顯示。
 */
export function mixNearestDock(layout: MixPanelLayout): MixDock {
    if (layout.w >= 70) return "bottom";
    if (layout.h <= 34 && layout.y >= 50) return "float";
    return layout.x + layout.w / 2 < 50 ? "left" : "right";
}

/**
 * 機括：兩個部分，任一半可留空。
 * - 鉤子：在流水線的固定幾個口子上被叫起來跑一下，收資料包、還資料包，
 *   跑在沒有網路、碰不到宿主頁面的沙盒裡，還帶超時熔斷。
 * - 常駐介面：按自己寫的座標與尺寸掛一段 HTML，跨輪活著、有自己的儲存。
 * 兩半共用同一個儲存桶，天然能互相看見。
 */
export type MixMechanismMaterial = MixMaterialMeta & {
    kind: "mechanism";
    /** 鉤子程式碼：定義 onSessionStart / onBeforeSend / onAfterReply / onSessionEnd */
    script?: string;
    /** @deprecated 第一版的四個停靠位，只為認得出老材料而保留；新材料寫 layout */
    dock?: MixDock;
    /**
     * 常駐介面的起始擺放。新材料一般沒有這個欄位——畫在哪、多大、要不要應用畫外殼，
     * 都在介面程式碼裡用 mix.move / mix.size / mix.chrome … 寫。有沒有介面看 panelHtml。
     */
    layout?: MixPanelLayout;
    /** 常駐介面的 HTML（含 CSS/JS），在沙盒 iframe 裡跑 */
    panelHtml?: string;
    /**
     * 介面要用的聯結器名字（如 ["tts"]）。聯結器是玩家自己在酒櫃裡配的外部介面
     * （地址與金鑰只留在本機），介面通過 mix.call(名字, 引數) 請宿主代調。
     * 只有在這裡宣告過的名字才調得動——材料拿不到沒宣告的介面，玩家也一眼知道它要什麼。
     */
    connectors?: string[];
    /**
     * 對白按鈕（舊寫法，仍然認）：現在由程式碼自己登記——介面裡 window.mix.dialogueButton({ icon, title })，
     * 信任模式 mix.dialogueButton({ icon, title })。宿主在每句「對白」後面畫一顆小圖示，點選把這句話遞進
     * 介面（window.onMixDialogue）。編輯器裡不再有這個框；老材料上填過的照常生效。
     */
    dialogueButton?: MixDialogueButton;
    /**
     * 信任模式：script 直接在對局頁面裡執行（不進沙盒），像聊天外掛一樣拿到裸 DOM——
     * 每輪正文、每輪下方、懸浮層都可以隨意畫，也能自己 fetch。代價是它看得到整臺小手機的
     * 資料。裝入配方 / 入櫃 / 匯入時都會向玩家明示。panelHtml 在此模式下不用，介面由程式碼畫。
     */
    trusted?: boolean;
};

export type MixDialogueButton = {
    /** 畫在按鈕上的一兩個 emoji 或單字 */
    icon: string;
    /** 長按/懸停提示，選填 */
    title?: string;
};

/** 對白按鈕的狀態（介面用 mix.mark 回報）：busy 轉圈、playing 高亮、空串恢復 */
export type MixDialogueState = "busy" | "playing" | "";

/** 對白按鈕的內建圖示名（畫成與特調同色系的線性圖示）；不在這裡的當 emoji / 單字原樣顯示 */
export const MIX_DIALOGUE_ICON_NAMES = ["speaker", "play", "translate", "note", "bookmark", "star", "heart", "quote", "spark"] as const;

export function normalizeMixDialogueButton(value: unknown): MixDialogueButton | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    const rawIcon = typeof record.icon === "string" ? record.icon.trim() : "";
    // 內建名字整個留下（"speaker" 截成 "spea" 就畫不出圖示了）；emoji / 單字最多四個字元
    const icon = (MIX_DIALOGUE_ICON_NAMES as readonly string[]).includes(rawIcon.toLowerCase()) ? rawIcon.toLowerCase() : clipText(rawIcon, 4);
    if (!icon) return undefined;
    const title = typeof record.title === "string" ? clipText(record.title.trim(), 24) : "";
    return title ? { icon, title } : { icon };
}

/** 聯結器名字：機括按它找聯結器。只收短的識別符號，免得大小寫/空格對不上 */
export const MIX_CONNECTOR_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const MIX_CONNECTOR_MAX = 20;

/** 規整一份聯結器名單：去空、去重、只留合法名字 */
export function normalizeMixConnectorNames(value: unknown): string[] {
    const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,，、\s]+/) : [];
    const out: string[] = [];
    for (const item of raw) {
        const name = String(item ?? "").trim().toLowerCase();
        if (!MIX_CONNECTOR_NAME_RE.test(name) || out.includes(name)) continue;
        out.push(name);
        if (out.length >= MIX_CONNECTOR_MAX) break;
    }
    return out;
}

/** 聯結器的響應怎麼交給機括：json 解析成物件；text 原樣字串；blob 轉成 data: URL（音訊/圖片） */
export type MixConnectorResponse = "json" | "text" | "blob";

/**
 * 聯結器：玩家自己配的一個外部介面。地址、請求頭（金鑰在這裡）、請求體模板都是玩家的，
 * 材料只知道名字。mix.call 傳來的引數替換模板裡的 {{引數名}}（可寫預設值 {{引數名|預設}}），
 * 宿主代為發請求，把響應交回沙盒。不隨材料匯出、不上大廳，永遠只留在本機。
 */
export type MixConnector = {
    id: string;
    /** 機括按這個名字找它，滿足 MIX_CONNECTOR_NAME_RE */
    name: string;
    /** 給自己看的說明（選填） */
    note?: string;
    url: string;
    method: "POST" | "GET";
    /** 請求頭；值裡同樣可用 {{引數名}} */
    headers: Record<string, string>;
    /** 請求體模板；GET 忽略。模板本身是 JSON 時，替換進去的字串會自動轉義 */
    body: string;
    response: MixConnectorResponse;
    /** 由哪個預設生成（僅展示用） */
    preset?: string;
    createdAt: number;
    updatedAt: number;
};

export type MixMaterial =
    | MixCharacterCard
    | MixPersonaMaterial
    | MixTextMaterial
    | MixTicketMaterial
    | MixGarnishMaterial
    | MixEncoreMaterial
    | MixFilterMaterial
    | MixMechanismMaterial;

/** 條件裡的比較符 */
export type MixCompareOp = ">" | ">=" | "<" | "<=" | "=" | "!=";

/**
 * 一件材料的生效條件。不寫 = 一直生效。
 * 刻意只做「一句話能說清」的四種，不支援巢狀、不做表示式求值——
 * 條件是純資料，跟著材料分享出去也不會執行任何東西。
 */
export type MixCondition =
    /** 聊到第 N 輪之後 */
    | { type: "turn"; after: number }
    /** 記住的某個值滿足比較（數字按數字比，其餘按文字比） */
    | { type: "var"; name: string; op: MixCompareOp; value: string }
    /** 最近 within 輪裡提到過其中任一個詞（預設只看最近 1 輪） */
    | { type: "keyword"; words: string[]; within?: number }
    /** 隨機 percent% 的輪次生效 */
    | { type: "chance"; percent: number };

/** 配方里的一條材料：材料 id + 生效條件 */
export type MixSlotEntry = {
    materialId: string;
    when?: MixCondition;
};

/** 對局記住的值：可能是數字（好感度 61），也可能是文字（時段 深夜） */
export type MixStateValue = string | number;
export type MixState = Record<string, MixStateValue>;

/** 相容早期資料：那時一格只放一件，槽位存的是材料 id 字串 */
export type MixSlotsRaw = Partial<Record<MixMaterialKind, string | MixSlotEntry[]>>;

/** 讀一格里的材料清單（吃得下新舊兩種形狀） */
export function mixSlotEntries(slots: MixSlotsRaw | undefined, kind: MixMaterialKind): MixSlotEntry[] {
    const raw = slots?.[kind];
    if (!raw) return [];
    if (typeof raw === "string") return [{ materialId: raw }];
    return raw.filter((entry) => entry && typeof entry.materialId === "string" && entry.materialId);
}

/** 一格里第一件材料的 id（角色卡、面具這種單件格用） */
export function mixSlotFirstId(slots: MixSlotsRaw | undefined, kind: MixMaterialKind): string | undefined {
    return mixSlotEntries(slots, kind)[0]?.materialId;
}

/** 把任意形狀的槽位統一成新形狀（讀盤時做一次，之後全程按新形狀走） */
export function normalizeMixSlots(slots: MixSlotsRaw | undefined): Partial<Record<MixMaterialKind, MixSlotEntry[]>> {
    const out: Partial<Record<MixMaterialKind, MixSlotEntry[]>> = {};
    for (const kind of MIX_SLOT_ORDER) {
        const entries = mixSlotEntries(slots, kind);
        if (entries.length) out[kind] = entries;
    }
    return out;
}

/** 特調方案：每個槽位記錄所用材料（材料本體在酒櫃裡） */
export type MixRecipe = {
    id: string;
    name: string;
    /** kind → 這一格疊的材料（有序，不設數量上限）；角色卡必有，其餘可缺 */
    slots: Partial<Record<MixMaterialKind, MixSlotEntry[]>>;
    /** 作者署名與頭像：從配方頁入櫃時帶回；自己的配方展示本地創作者資料 */
    author?: string;
    authorAvatar?: string;
    /** 已上架到配方頁時的線上 id */
    publishedId?: string;
    /** 最近一次同步到雲端成功時的 updatedAt 快照 */
    publishedAt?: number;
    /** 從配方頁匯入的別人的配方：不能二次釋出 */
    imported?: boolean;
    createdAt: number;
    updatedAt: number;
};

/**
 * 一輪裡的一塊殼內原文（狀態列或小劇場）。
 * id = 供稿材料：渲染時按它找皮（現役件 → 退役快照 → 酒櫃同 id 件）；
 * 抽不到歸屬（舊格式輸出、契約外的多餘塊）時預設，渲染退回這一格的第一件。
 */
export type MixTurnBlock = {
    id?: string;
    raw: string;
};

/** 對局訊息 */
export type MixTurn = {
    id: string;
    role: "user" | "assistant";
    /** 正文（assistant 側已剝離小票塊） */
    text: string;
    /**
     * 這一輪的原始輸出（assistant 側）：進剝離/濾網/機括之前的完整原文，
     * 含機括標記行與被濾網洗掉的字。
     * 「編輯原始輸出」展示並回寫的就是這一份；老資料沒有這個欄位，
     * 編輯時退回用產物拼裝（mixTurnRawText 的兜底路徑）。
     */
    rawText?: string;
    /** 該輪小票殼內原文（有小票材料且 AI 按契約輸出時才有）；多塊時為第一塊，全量見 ticketRaws */
    ticketRaw?: string;
    /** 該輪小劇場殼內原文（尾調寫了契約且 AI 輸出時才有）；多塊時為第一塊，全量見 encoreRaws */
    encoreRaw?: string;
    /**
     * 多塊並行（一輪多個狀態列/小劇場）時的全量塊序列，按輸出順序排列。
     * 老資料沒有這兩個欄位——讀取一律走 mixTurnTicketBlocks / mixTurnEncoreBlocks，
     * 它們會把舊的單塊欄位包裝成一塊返回。
     */
    ticketRaws?: MixTurnBlock[];
    encoreRaws?: MixTurnBlock[];
    /**
     * 供稿材料戳（可選）：平時不寫——歷史輪跟著當前件的渲染程式碼走（整體換皮）。
     * 只在局中換小票/尾調那一刻，由舊件給已有的輪蓋上自己的 id；
     * 渲染時有戳的輪用戳指向的皮（見 MixSession.retiredRender），新輪用新件。
     * 多塊格式的輪不用戳——每塊自帶供稿材料 id。
     */
    ticketId?: string;
    encoreId?: string;
    /**
     * 這一輪結束時記住的值。回溯 / 重說 / 編輯某輪之後，
     * 直接取剩下最後一輪的這份快照還原，數字不會停留在被丟掉的未來。
     */
    state?: MixState;
    /**
     * 這一輪結束時的機括儲存（與 state 同一套語義，只在 assistant 輪上）。
     * 有它才談得上"乾淨回溯"：機括儲存是任意可讀寫的，不像 turns 那樣只增不改，
     * 砍掉幾輪推不出過去的樣子，只能當時拍照留檔。
     *
     * 只留最近 MIX_STORE_SNAPSHOT_TURNS 輪（見 engine.ts）——儲存桶單件上限 100KB，
     * 逐輪全留會把對局存檔撐爆。視窗外的回溯退到現存最早的那份；老對局沒有這個
     * 欄位，回溯時維持現狀，絕不清空。
     */
    mechanismStore?: Record<string, Record<string, string>>;
    /**
     * 玩家在機括面板裡手改過的桶（materialId → 桶），記在手改發生的那一輪上。
     * 編輯早先某一輪後要把後面每一輪按原文重畫一遍，重畫走到這一輪時會拿它再蓋一次：
     * 手改是玩家親手定的事實，永遠壓過重畫算出來的結果。
     */
    mechanismStoreEdits?: Record<string, Record<string, string>>;
    createdAt: number;
};

/** 對局：一次「角色卡 + 特調」的執行 */
export type MixSession = {
    id: string;
    /** 開局時的方案快照（防止事後改方案影響舊局回放語義） */
    recipe: MixRecipe;
    /** 角色名快照（列表展示用，酒櫃裡的卡被刪也不受影響） */
    charName: string;
    /** 使用者的名字（{{user}}），空則用預設 */
    userName?: string;
    /** 選用的開場索引 */
    openingIndex: number;
    turns: MixTurn[];
    /** 當前記住的值（小票裡勾了「記住」的項，每輪更新） */
    state?: MixState;
    /**
     * 每件機括自己的儲存桶（materialId → 鍵值表），退出再進來還在。
     * 刻意不隨輪次做快照：儲存桶上限給到 100KB，逐輪留檔會把對局撐爆。
     * 回溯之後機括看到的還是回溯前的私有記憶——資料包裡帶了 turnCount，
     * 需要的話機括可以自己發現輪數倒退並復位。
     */
    mechanismStore?: Record<string, Record<string, string>>;
    /**
     * 最後一輪出杯後鉤子跑之前的機括儲存快照 + 它屬於哪一輪。
     * 編輯原始輸出後的「替換重跑」靠它：先回到這輪記賬前的底稿再重跑一次鉤子，
     * 原來那筆賬自然作廢，反覆編輯反覆同步也只記一筆。只留最後一輪——
     * 編輯角色回覆本來就會把之後的輪全部截掉，編輯完它一定是最後一輪。
     */
    mechanismStorePrev?: Record<string, Record<string, string>>;
    mechanismStorePrevTurn?: string;
    /**
     * 玩家自己拖動/縮放過的面板位置（materialId → 擺放），只在這一局有效。
     * 不寫回材料：材料是作者的作品，玩家挪一下自己的螢幕不該改到別人的作品。
     */
    panelBox?: Record<string, MixPanelLayout>;
    /**
     * 按鈕位機括面板的開合狀態（materialId → 是否展開），按局記憶。
     * 只對掛在 header/inputbar-* 的機括有意義；關掉的面板不渲染（重開會過載，
     * 需要留住的狀態放機括儲存桶裡）。
     */
    panelOpen?: Record<string, boolean>;
    /**
     * 機括在程式碼裡登記過的對白按鈕（materialId → 圖示/提示）。按鈕位面板關著時程式碼沒跑、登記不到，
     * 記住上一次登記的，重進對局照樣先把按鈕畫出來。
     */
    dialogueButtons?: Record<string, MixDialogueButton>;
    /**
     * 退役的渲染皮（materialId → 渲染 HTML）：局中換小票/尾調那一刻，舊件的
     * 渲染程式碼快照進來，被蓋了戳的歷史輪（MixTurn.ticketId/encoreId）按這份
     * 皮回放——舊件之後從酒櫃刪掉也不受影響。每件只存一份，不逐輪存。
     */
    retiredRender?: Record<string, string>;
    /**
     * 回傳上下文輪數上限（一輪 = 一次 AI 回覆）。不設 = 全部歷史回傳；
     * 設了只把最近 N 輪發給模型——隻影響請求內容，儲存與介面回放永遠完整。
     */
    historyLimit?: number;
    /**
     * 背景觀感微調（對局頁右上角亮度按鈕）：mask = 蒙版亮度 -40~100（0 為預設
     * 三段蒙版原樣，負值在蒙版外再壓一層勻黑更暗，100 為完全無蒙版）；
     * blur = 封面模糊 0~20px。按局儲存——不同封面的明暗各不相同，各局各調。
     */
    bgTune?: { mask: number; blur: number };
    createdAt: number;
    updatedAt: number;
};

/**
 * 讀一輪的狀態列塊序列：新格式（ticketRaws）直接用；老資料把單塊欄位包裝成一塊，
 * 塊的歸屬沿用換裝時蓋的戳（沒蓋過就是預設 = 跟當前件走）。
 */
export function mixTurnTicketBlocks(turn: MixTurn): MixTurnBlock[] {
    if (turn.ticketRaws?.length) return turn.ticketRaws;
    if (turn.ticketRaw) return [{ id: turn.ticketId, raw: turn.ticketRaw }];
    return [];
}

/** 讀一輪的小劇場塊序列（同 mixTurnTicketBlocks） */
export function mixTurnEncoreBlocks(turn: MixTurn): MixTurnBlock[] {
    if (turn.encoreRaws?.length) return turn.encoreRaws;
    if (turn.encoreRaw) return [{ id: turn.encoreId, raw: turn.encoreRaw }];
    return [];
}

/**
 * 與雲端的關聯狀態（參考應用市場的顯式同步模型）：
 * local = 沒上架過；synced = 已上架且本地無改動；dirty = 已上架但本地改動還沒同步。
 * 同步是顯式動作——本地儲存永遠不自動推雲端，雲端也不會反向覆蓋本地。
 */
export function mixCloudState(item: { publishedId?: string; publishedAt?: number; updatedAt: number }): "local" | "synced" | "dirty" {
    if (!item.publishedId) return "local";
    if (!item.publishedAt || item.updatedAt > item.publishedAt) return "dirty";
    return "synced";
}

/** 生成短 id（本地實體通用） */
export function createMixId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
