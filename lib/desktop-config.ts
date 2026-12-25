import type { CustomAppIconId } from "@/lib/custom-app-types";

export type IconId =
  | "chat"
  | "diary"
  | "music"
  | "reading"
  | "cocreate"
  | "story"
  | "game"
  | "appmarket"
  | "xiaohongshu"
  | "dwelling"
  | "checkphone"
  | "shopping"
  | "calendar"
  | "package"
  | "hotnews"
  | "threads"
  | "realworld"
  | "focus"
  | "letters"
  | "strategy"
  | "dreams"
  | "ledger"
  | "vocab"
  | "interview_magazine"
  | "vnmode"
  | "mapmode"
  | "vnplay"
  | "vnchapters"
  | "moments"
  | "group_chat"
  | "settings"
  | "theme"
  | "resources"
  | "resource_hub"
  | "characters"
  | "worldbuilder"
  | "realitybridge"
  | "qa"
  | "mixology";

// 桌面資料夾：以 folder: 字首的 id 偽裝成圖標占一個格子參與拖拽/換頁，
// 內容（名字 + 成員圖示）另存 DesktopFolderMap。資料夾不允許進 dock。
export type FolderIconId = `folder:${string}`;

export function isFolderIconId(id: string): id is FolderIconId {
  return id.startsWith("folder:");
}

export function createFolderIconId(): FolderIconId {
  return `folder:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export type DesktopIconId = IconId | CustomAppIconId | FolderIconId;

export type IconPosition = { id: DesktopIconId; row: number; col: number };

export type IconMeta = {
  id: IconId;
  label: string;
  tone: string;
  placeholder: boolean;
  path?: string;
};

export const PAGE_1_DEFAULT: IconId[] = ["chat", "diary", "music", "calendar", "checkphone", "shopping", "reading", "interview_magazine"];

export const PAGE_2_DEFAULT: IconId[] = [
  "cocreate",
  "game",
  "appmarket",
  "xiaohongshu",
  "dwelling",
  "story",
  "vnmode",
  "mapmode"
];

// 第三頁預設圖示：右半邊 2×3 排布（左半邊留給日曆元件），位置見 createDefaultDesktopIconLayout
export const PAGE_3_DEFAULT: IconId[] = ["worldbuilder", "qa", "resource_hub", "realitybridge", "mixology", "package"];

// 第四頁預設圖示：熱點日報（第三頁右半邊已滿 6 格，放不下第 7 個圖示）
export const PAGE_4_DEFAULT: IconId[] = ["hotnews", "threads", "realworld", "focus", "ledger", "vocab", "letters", "strategy", "dreams"];

export const DOCK_DEFAULT: IconId[] = ["settings", "theme", "resources", "characters"];

export const ICONS: Record<IconId, IconMeta> = {
  chat: { id: "chat", label: "\u804a\u5929", tone: "var(--c-icon-green)", placeholder: false },
  diary: { id: "diary", label: "手記", tone: "var(--ui-sky)", placeholder: false },
  music: { id: "music", label: "音樂", tone: "var(--c-icon-coral)", placeholder: false },
  reading: { id: "reading", label: "閱讀", tone: "var(--c-icon-amber)", placeholder: false },
  cocreate: { id: "cocreate", label: "共創", tone: "var(--c-icon-cocreate, #c8b58a)", placeholder: false },
  story: { id: "story", label: "劇情", tone: "var(--c-icon-story, #8b6f52)", placeholder: false },
  game: { id: "game", label: "遊戲", tone: "var(--c-icon-blue)", placeholder: false },
  appmarket: { id: "appmarket", label: "應用市場", tone: "var(--c-icon-teal)", placeholder: false },
  xiaohongshu: {
    id: "xiaohongshu",
    label: "小紅書",
    tone: "color-mix(in srgb, var(--ui-sky) 64%, white)",
    placeholder: false
  },
  checkphone: { id: "checkphone", label: "查手機", tone: "var(--c-icon-slate)", placeholder: false },
  dwelling: {
    id: "dwelling",
    label: "棲所",
    tone: "color-mix(in srgb, var(--ui-sky) 64%, white)",
    placeholder: false
  },
  shopping: { id: "shopping", label: "購物", tone: "var(--c-icon-amber)", placeholder: false },
  calendar: { id: "calendar", label: "日曆", tone: "color-mix(in srgb, var(--ui-sky) 64%, white)", placeholder: true },
  package: { id: "package", label: "\u5305\u88F9", tone: "var(--c-icon-amber)", placeholder: false },
  hotnews: { id: "hotnews", label: "熱點", tone: "var(--c-icon-coral)", placeholder: false },
  threads: { id: "threads", label: "脆", tone: "color-mix(in srgb, var(--c-icon-teal) 48%, white)", placeholder: false },
  realworld: { id: "realworld", label: "現實世界", tone: "var(--c-icon-teal)", placeholder: false },
  focus: { id: "focus", label: "專注", tone: "var(--c-icon-amber)", placeholder: false },
  letters: { id: "letters", label: "時光信", tone: "color-mix(in srgb, var(--ui-sky) 64%, white)", placeholder: false },
  strategy: { id: "strategy", label: "攻略本", tone: "var(--c-icon-coral)", placeholder: false },
  dreams: { id: "dreams", label: "夢境劇場", tone: "color-mix(in srgb, var(--c-icon-teal) 48%, white)", placeholder: false },
  ledger: { id: "ledger", label: "記帳", tone: "var(--c-icon-teal)", placeholder: false },
  vocab: { id: "vocab", label: "背單字", tone: "var(--c-icon-coral)", placeholder: false },
  interview_magazine: { id: "interview_magazine", label: "在場", tone: "color-mix(in srgb, var(--c-icon-teal) 48%, white)", placeholder: false },
  vnmode: { id: "vnmode", label: "漫卷", tone: "color-mix(in srgb, var(--ui-sky) 64%, white)", placeholder: false },
  mapmode: { id: "mapmode", label: "冒險", tone: "var(--c-icon-amber)", placeholder: false },
  vnplay: { id: "vnplay", label: "漫卷播放", tone: "color-mix(in srgb, var(--ui-sky) 64%, white)", placeholder: true },
  vnchapters: { id: "vnchapters", label: "章節", tone: "color-mix(in srgb, var(--ui-sky) 64%, white)", placeholder: true },
  moments: { id: "moments", label: "\u670B\u53CB\u5708", tone: "color-mix(in srgb, var(--c-icon-teal) 48%, white)", placeholder: false },
  group_chat: { id: "group_chat", label: "\u7FA4\u804A", tone: "var(--c-icon-teal)", placeholder: false },
  realitybridge: { id: "realitybridge", label: "iOS現實橋", tone: "var(--c-icon-teal)", placeholder: false },
  settings: { id: "settings", label: "設定", tone: "var(--c-icon-slate)", placeholder: false },
  theme: { id: "theme", label: "主題", tone: "var(--ui-sky)", placeholder: true },
  resources: { id: "resources", label: "資源庫", tone: "var(--c-icon-teal)", placeholder: false },
  resource_hub: { id: "resource_hub", label: "資源集市", tone: "var(--c-icon-amber)", placeholder: false },
  characters: {
    id: "characters",
    label: "\u89D2\u8272",
    tone: "color-mix(in srgb, var(--c-icon-teal) 48%, white)",
    placeholder: false,
    path: "/characters"
  },
  worldbuilder: {
    id: "worldbuilder",
    label: "築境",
    tone: "var(--c-icon-amber)",
    placeholder: false,
    path: "/world-builder"
  },
  qa: { id: "qa", label: "工坊", tone: "var(--c-icon-qa, #4a505c99)", placeholder: false },
  mixology: { id: "mixology", label: "獨家特調", tone: "var(--ui-sky)", placeholder: false },
};

// 繁體化遷移：舊版桌面/主題資料裡可能存了簡體預設標籤。
// 只映射與預設簡體名稱完全相同的標籤，使用者自訂名稱不動。
const LEGACY_SIMPLIFIED_LABELS: Record<string, string> = {
  "手记": "手記",
  "音乐": "音樂",
  "阅读": "閱讀",
  "共创": "共創",
  "剧情": "劇情",
  "游戏": "遊戲",
  "应用市场": "應用市場",
  "小红书": "小紅書",
  "查手机": "查手機",
  "栖所": "棲所",
  "购物": "購物",
  "日历": "日曆",
  "在场": "在場",
  "冒险": "冒險",
  "章节": "章節",
  "iOS现实桥": "iOS現實橋",
  "设置": "設定",
  "主题": "主題",
  "资源库": "資源庫",
  "资源集市": "資源集市",
  "筑境": "築境",
  "独家特调": "獨家特調",
};

export function migrateDesktopLabel(label: string): string {
  return LEGACY_SIMPLIFIED_LABELS[label] ?? label;
}

/** 名字不好懂的 App：打開時在標題旁顯示的一句白話說明（名字不改）。 */
export const APP_PLAIN_DESCRIPTIONS: Partial<Record<IconId, string>> = {
  interview_magazine: "角色專訪雜誌，你提問、他受訪",
  dwelling: "他住的地方，看他怎麼佈置房間",
  worldbuilder: "自己動手搭 3D 場景",
  vnmode: "把劇情變成有立繪的視覺小說",
  mixology: "用材料調出一套劇情玩法，和角色開一局",
  dreams: "偷看他忘掉的夢，或和他一起寫一場夢",
};
