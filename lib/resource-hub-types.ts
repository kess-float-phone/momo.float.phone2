// lib/resource-hub-types.ts
// 資源集市：GitHub 倉庫當後端的社群資源市場。
// 倉庫資料夾結構完全自由——市場首頁顯示倉庫根目錄的資料夾，
// 索引 _index.json 由資源倉庫的 GitHub Actions 自動生成（含時間/說明/圖片）。

export type ShareIndexFolder = {
    name: string;
    count: number;
};

export type ShareIndexEntry = {
    /** 所屬一級資料夾名 */
    folder: string;
    /** 展示名（子資料夾名或檔名去副檔名） */
    name: string;
    /** dir = 子資料夾式資源；file = 孤立檔案式資源 */
    type: "dir" | "file";
    /** 倉庫相對路徑 */
    path: string;
    /** 資源本體檔案（不含說明與圖片） */
    files: string[];
    /** 圖片（倉庫相對路徑），列表頁顯示第一張 */
    images: string[];
    /** 說明摘要（來自 說明.txt / README.md） */
    description: string;
    /** 投稿人（來自 .author 檔案，可為空） */
    author?: string;
    /** 投稿人頭像的倉庫路徑（.avatar.png，可為空） */
    avatar?: string;
    /** 釋出者鑰匙的 SHA-256 指紋（.owner 內容），用於換裝置認領 */
    ownerHash?: string;
    /** 最近更新時間（ISO），索引生成時來自 git log */
    updatedAt: string | null;
};

export type ShareIndex = {
    schema: "ai_phone_share_index";
    schemaVersion: number;
    generatedAt?: string;
    folders: ShareIndexFolder[];
    entries: ShareIndexEntry[];
};

// ── 圖片資源標記 ──────────────────────────────────
// 索引按副檔名分流：圖片進 images（詳情頁直接展示），其餘進 files（可選中下載/匯入）。
// 但圖片本身也可能就是資源——PNG 角色卡、表情包、貼紙——那樣它就永遠沒有下載入口了。
// 投稿人在上傳頁其實已經分過一次（「選擇資原始檔」vs「選擇配圖」），只是這個意圖之前
// 沒被帶上去。現在把用它當資原始檔傳的圖片改名加上 .asset 標記，索引照標記分流。
//
// 標記只加在"圖片當資原始檔"這一種情況上：沒標記的一律沿用舊規則（圖片進 images），
// 所以存量資源的展示一個字都不會變。
export const ASSET_IMAGE_MARK = ".asset";
const IMAGE_NAME_RE = /\.(jpe?g|png|webp|gif)$/i;
const ASSET_IMAGE_RE = /\.asset\.[^.]+$/i;

/** 這個檔名是不是"被當成資原始檔的圖片" */
export function isAssetImageName(name: string): boolean {
    return ASSET_IMAGE_RE.test(name);
}

/** 上傳前給圖片加標記；非圖片、已帶標記的原樣返回 */
export function markAssetImageName(name: string): string {
    if (!IMAGE_NAME_RE.test(name) || ASSET_IMAGE_RE.test(name)) return name;
    return name.replace(/(\.[^.]+)$/, `${ASSET_IMAGE_MARK}$1`);
}

/** 展示/下載/匯入時把標記摘掉，使用者看到的是乾淨的檔名 */
export function stripAssetImageMark(name: string): string {
    return name.replace(/\.asset(\.[^.]+)$/i, "$1");
}

/** 索引分流：true = 進 images（只展示），false = 進 files（可下載可匯入） */
export function isPreviewImagePath(name: string): boolean {
    return IMAGE_NAME_RE.test(name) && !ASSET_IMAGE_RE.test(name);
}

export type ResourceHubSource = {
    owner: string;
    repo: string;
    branch: string;
};

export const RESOURCE_HUB_DEFAULT_SOURCE: ResourceHubSource = {
    owner: "xiaolongbao0709",
    repo: "ai-virtual-phone-share",
    branch: "main",
};

/** 匯入目的地（使用者在匯入時選擇） */
export type ImportDestination =
    | "preset"
    | "regex"
    | "worldbook"
    | "character"
    | "chat_session_css"
    | "chat_app_css"
    | "global_css"
    | "custom_app"
    | "game"
    | "theater"
    | "plugin"
    | "theme"
    | "preset_entry"
    | "status_bar"
    | "mixology";

export const IMPORT_DESTINATIONS: Array<{ key: ImportDestination; label: string; hint: string }> = [
    { key: "preset", label: "預設", hint: "預設管理頁匯出的 JSON" },
    { key: "regex", label: "正則", hint: "正則管理頁匯出的 JSON" },
    { key: "worldbook", label: "世界書", hint: "世界書管理頁匯出的 JSON" },
    { key: "character", label: "角色卡", hint: "角色卡 JSON 或 PNG" },
    { key: "chat_session_css", label: "聊天室CSS", hint: "需選擇應用到哪個角色" },
    { key: "chat_app_css", label: "聊天主頁CSS", hint: "應用到聊天主頁" },
    { key: "global_css", label: "全域性CSS", hint: "應用到外觀頁全域性樣式" },
    { key: "custom_app", label: "應用", hint: "應用市場 zip 安裝包或單 HTML" },
    { key: "game", label: "遊戲", hint: "遊戲草稿箱匯出的 JSON，匯入後進我的櫃子直接可玩" },
    { key: "theater", label: "黑市劇場", hint: "劇場草稿箱匯出的 JSON，匯入後進本地暗櫃直接開演" },
    { key: "plugin", label: "外掛", hint: "聊天外掛 JS 原始碼檔案" },
    { key: "theme", label: "主題包", hint: "外觀頁匯出的主題包 zip" },
    { key: "preset_entry", label: "預設條目", hint: "單條預設條目，插入或覆蓋到已有預設" },
    { key: "status_bar", label: "狀態列", hint: "聊天資訊頁匯出的自定義狀態列 JSON，匯入後進方案庫" },
    { key: "mixology", label: "特調", hint: "獨家特調匯出的材料或配方檔案（JSON/PNG），內容全部自動入櫃" },
];
