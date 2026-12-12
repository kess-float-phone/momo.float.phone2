// lib/mascot-tools.ts
// 小卷工具系統：12 個套件，支援文本協議和原生協議雙軌。
//
// 套件設計（預設只暴露 loader，按需展開）：
//   - 角色卡套件 (character_pack)     — 3 個子工具
//   - 世界書套件 (worldbook_pack)     — 5 個子工具
//   - 預設套件 (preset_pack)          — 9 個子工具
//   - 正則套件 (regex_pack)           — 5 個子工具
//   - CSS套件 (css_pack)              — 3 個子工具
//   - 影像處理套件 (image_pack)       — 10 個子工具
//   - 線上聊天狀態列 (status_bar_pack) — 3 個子工具
//   - 邀請見面卡片 (meeting_invite_pack) — 3 個子工具
//   - 劇情方案套件 (story_scheme_pack) — 5 個子工具（劇情狀態列/小劇場方案）
//   - 桌面元件套件 (widget_pack)      — 6 個子工具
//   - 獨家特調套件 (mixology_pack)    — 9 個子工具
//   - 導航工具 (navigate)             — 1 個獨立工具（直接暴露）

import type { LlmToolDefinition } from "./llm-provider-adapter";
import type { ToolCall, ToolResult } from "./tool-executor";
import type { MascotPageContext } from "./mascot-context";
import type { Prompt } from "./settings-types";
import type { StoryCharacterSettings, StoryTailScheme } from "./story-storage";
import { CHARACTER_CARD_PROMPT, CHARACTER_WORLD_PROMPT, WORLDBOOK_PROMPT, PRESET_PROMPT, GENERAL_PRESET_PROMPT, REGEX_PROMPT, CSS_PROMPT, WIDGET_PROMPT, MIXOLOGY_PROMPT } from "./mascot-prompts";
import {
    buildCssAssetNineSliceCss,
    calibrateCssAssetNineSlice,
    convertCssAsset,
    createCssAssetFromGeneratedImage,
    cropCssAsset,
    importUserImageAsCssAsset,
    listOrReadCssAssets,
    listUserUploadedImages,
    removeCssAssetBackground,
    uploadCssAssetToImageHost,
    type CssAssetUserImageHistoryMessage,
} from "./css-asset-tools";

// ── 通用型別 ────────────────────────────────────────────

export type MascotSubTool = {
    name: string;
    description: string;
    parameterSchema: Record<string, unknown>;
};

export type MascotToolPackage = {
    id: string;
    label: string;
    description: string;
    subTools: MascotSubTool[];
    usageGuide?: string; // 文本協議下，展開時額外的寫作指南
};

// ── 工具引數 Schema 定義 ────────────────────────────────

// ── CSS 工具 ──
const CSS_LOCATION_ENUM = ["chat_app", "chat_session", "mascot_chat", "story", "music", "calendar"];

const SESSION_NAME_DESC = "（僅 location=chat_session 或 story 時使用）會話名：聊天室填角色名/備註名/群名；劇情會話填角色名/標題。不傳則用當前頁面正在開啟的會話；當前頁面沒開啟會話時，工具會返回可選會話列表讓你確認。mascot_chat 不需要傳。";

const READ_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "CSS 位置；不傳則返回所有位置的狀態概覽" },
        sessionName: { type: "string", description: SESSION_NAME_DESC },
    },
    additionalProperties: false,
};

const OVERWRITE_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "CSS 位置" },
        css: { type: "string", description: "新的完整 CSS 內容，會替換該位置的所有 CSS" },
        sessionName: { type: "string", description: SESSION_NAME_DESC },
    },
    required: ["location", "css"],
    additionalProperties: false,
};

const CLEAR_CSS_SCHEMA = {
    type: "object",
    properties: {
        location: { type: "string", enum: CSS_LOCATION_ENUM, description: "CSS 位置" },
        sessionName: { type: "string", description: SESSION_NAME_DESC },
    },
    required: ["location"],
    additionalProperties: false,
};

// ── 影像處理工具 ──
const IMAGE_ASSET_KIND_ENUM = ["bubble", "icon", "texture", "background", "misc"];

const GENERATE_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        description: { type: "string", description: "要生成的圖片素材描述。用於 CSS 的素材應明確用途、顏色和尺寸傾向。製作氣泡/圖示時，不要要求透明背景；應要求純白背景/solid white background、不要透明棋盤格/checkerboard、不要示例文字/水印、主體四周留白，生成後再用「去底透明」轉透明。製作九宮格氣泡時，重要裝飾應靠四角或尾部，避開頂部/底部橫向中間、左右豎向中間和中心拉伸區。" },
        kind: { type: "string", enum: IMAGE_ASSET_KIND_ENUM, description: "素材型別：bubble=聊天氣泡，icon=圖示，texture=紋理，background=背景，misc=其他" },
        label: { type: "string", description: "素材名稱，便於後續讀取/裁切/上傳" },
        characterId: { type: "string", description: "可選：使用某角色參考圖時傳角色 id" },
        useReferenceImage: { type: "boolean", description: "是否使用角色參考圖；不確定不要傳 true" },
    },
    required: ["description"],
    additionalProperties: false,
};

const LIST_USER_IMAGES_SCHEMA = {
    type: "object",
    properties: {
        limit: { type: "number", description: "最多返回多少張最近使用者圖片，預設 12，最大 20" },
    },
    additionalProperties: false,
};

const IMPORT_USER_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        sourceImageId: { type: "string", description: "使用者圖片 id，從「列出使用者圖片」獲取；不傳則預設匯入 user_image_1" },
        messageOffset: { type: "number", description: "可選：第幾條帶圖使用者訊息，0=最近；傳 sourceImageId 時忽略" },
        imageIndex: { type: "number", description: "可選：同一條訊息裡的第幾張圖，0=第一張；傳 sourceImageId 時忽略" },
        kind: { type: "string", enum: IMAGE_ASSET_KIND_ENUM, description: "素材型別：bubble=聊天氣泡，icon=圖示，texture=紋理，background=背景，misc=其他" },
        label: { type: "string", description: "匯入後的素材名稱" },
    },
    additionalProperties: false,
};

const CROP_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id，從「生成影像素材」或「列出讀取素材」結果獲取" },
        cropMode: { type: "string", enum: ["coordinates", "auto_trim"], description: "coordinates=按座標裁切；auto_trim=自動裁掉透明/近似純色邊緣" },
        unit: { type: "string", enum: ["pixel", "percent"], description: "座標單位；預設 pixel。percent 表示 0-100 百分比" },
        x: { type: "number", description: "裁切框左上角 x；coordinates 模式使用" },
        y: { type: "number", description: "裁切框左上角 y；coordinates 模式使用" },
        width: { type: "number", description: "裁切框寬度；coordinates 模式使用" },
        height: { type: "number", description: "裁切框高度；coordinates 模式使用" },
        padding: { type: "number", description: "裁切框額外保留邊距，單位畫素；auto_trim 時常用 2-12" },
        tolerance: { type: "number", description: "auto_trim 的邊緣容差，0-255；預設 18，背景邊緣不乾淨時可提高" },
        outputWidth: { type: "number", description: "可選：輸出寬度。不傳則使用裁切寬度" },
        outputHeight: { type: "number", description: "可選：輸出高度。不傳則使用裁切高度" },
        label: { type: "string", description: "新素材名稱" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const REMOVE_IMAGE_BACKGROUND_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id" },
        tolerance: { type: "number", description: "底色容差，0-255；白底/淺灰底預設 36，仍有白邊可提高到 45-70" },
        feather: { type: "number", description: "邊緣羽化半徑，0-4；預設 2，用來減輕白邊鋸齒" },
        backgroundColor: { type: "string", description: "可選：指定要去掉的底色，例如 #ffffff；不傳則自動取四角平均色" },
        format: { type: "string", enum: ["png", "webp"], description: "輸出格式；預設 png，保留透明度" },
        label: { type: "string", description: "新素材名稱" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const CONVERT_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id" },
        format: { type: "string", enum: ["webp", "png", "jpeg"], description: "輸出格式；CSS 素材優先 webp" },
        quality: { type: "number", description: "圖片質量，0.1-1；webp/jpeg 有效，預設 0.82" },
        maxWidth: { type: "number", description: "最大寬度；不傳則不放大也不縮小" },
        maxHeight: { type: "number", description: "最大高度；不傳則不放大也不縮小" },
        label: { type: "string", description: "新素材名稱" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const NINE_SLICE_CSS_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id；如果素材已上傳圖床，會自動使用 publicUrl" },
        url: { type: "string", description: "可選：直接傳圖片 URL；傳了 url 時可不傳 assetId" },
        selector: { type: "string", description: "要應用九宮格的 CSS 選擇器，預設 .chat-bubble-role-assistant；使用者氣泡通常用 .chat-bubble-role-user" },
        sliceTop: { type: "number", description: "九宮格上切片畫素；必須使用「校準九宮格」返回值" },
        sliceRight: { type: "number", description: "九宮格右切片畫素；必須使用「校準九宮格」返回值" },
        sliceBottom: { type: "number", description: "九宮格下切片畫素；必須使用「校準九宮格」返回值" },
        sliceLeft: { type: "number", description: "九宮格左切片畫素；必須使用「校準九宮格」返回值" },
        displayTop: { type: "number", description: "實際顯示的上邊區寬度，單位 CSS 畫素；必須使用「校準九宮格」返回值，不是源圖 slice" },
        displayRight: { type: "number", description: "實際顯示的右邊區寬度，單位 CSS 畫素；通常 12-48" },
        displayBottom: { type: "number", description: "實際顯示的下邊區寬度，單位 CSS 畫素；通常 14-56" },
        displayLeft: { type: "number", description: "實際顯示的左邊區寬度，單位 CSS 畫素；通常 12-48" },
        paddingTop: { type: "number", description: "文字離氣泡外框頂部的留白，獨立於九宮格保護區；文字可以進入保護區，必須使用「校準九宮格」返回值" },
        paddingRight: { type: "number", description: "文字離氣泡外框右側的留白，獨立於九宮格保護區；文字可以進入保護區，必須使用「校準九宮格」返回值" },
        paddingBottom: { type: "number", description: "文字離氣泡外框底部的留白，獨立於九宮格保護區；文字可以進入保護區，必須使用「校準九宮格」返回值" },
        paddingLeft: { type: "number", description: "文字離氣泡外框左側的留白，獨立於九宮格保護區；文字可以進入保護區，必須使用「校準九宮格」返回值" },
        minWidth: { type: "number", description: "左右保護區最低寬度；有「校準九宮格」返回值時必須照傳，用來防止左右保護區互相擠壓" },
        minHeight: { type: "number", description: "上下保護區最低高度；有「校準九宮格」返回值時必須照傳，用來防止上下保護區互相擠壓" },
    },
    required: [
        "sliceTop",
        "sliceRight",
        "sliceBottom",
        "sliceLeft",
        "displayTop",
        "displayRight",
        "displayBottom",
        "displayLeft",
        "paddingTop",
        "paddingRight",
        "paddingBottom",
        "paddingLeft",
    ],
    additionalProperties: false,
};

const CALIBRATE_NINE_SLICE_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "要校準九宮格切線的素材 id" },
        selector: { type: "string", description: "要應用九宮格的 CSS 選擇器，預設 .chat-bubble-role-assistant；使用者氣泡通常用 .chat-bubble-role-user" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

const READ_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "可選：素材 id。不傳則列出最近 20 個素材" },
    },
    additionalProperties: false,
};

const UPLOAD_IMAGE_ASSET_SCHEMA = {
    type: "object",
    properties: {
        assetId: { type: "string", description: "素材 id" },
        filename: { type: "string", description: "上傳檔名，可選" },
        expirationSeconds: { type: "number", description: "ImgBB 過期秒數；0=永久，60-15552000=定時過期。不傳則用設定頁預設值" },
    },
    required: ["assetId"],
    additionalProperties: false,
};

// ── 角色工具 ──
const READ_CHARACTER_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "角色名；不傳則列出所有角色" },
    },
    additionalProperties: false,
};

const CREATE_CHARACTER_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "角色全名" },
        persona: { type: "string", description: "完整人設（7 段式 markdown）" },
        personality: { type: "string", description: "性格簡介（80-200 字）" },
        briefPersona: { type: "string", description: "簡量版人設（可選，100-200 字）：寫給同世界且與該角色有關聯的其他角色看，讓它們提到或與它互動時不 OOC" },
    },
    required: ["name", "persona", "personality"],
    additionalProperties: false,
};

const UPDATE_CHARACTER_FIELD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "要修改的角色名" },
        field: { type: "string", enum: ["name", "persona", "personality", "briefPersona"], description: "欄位名" },
        value: { type: "string", description: "新值" },
    },
    required: ["name", "field", "value"],
    additionalProperties: false,
};

// ── 角色世界（世界卷宗）工具 ──
const LIST_CHARACTER_WORLDS_SCHEMA = {
    type: "object",
    properties: {},
    additionalProperties: false,
};

const CREATE_CHARACTER_WORLD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "世界卷宗名稱，例如：現代都市 / 仙俠界" },
    },
    required: ["name"],
    additionalProperties: false,
};

const RENAME_CHARACTER_WORLD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "世界卷宗名稱" },
        newName: { type: "string", description: "新的卷宗名稱" },
    },
    required: ["name", "newName"],
    additionalProperties: false,
};

const UPDATE_CHARACTER_WORLD_DESC_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "世界卷宗名稱" },
        description: { type: "string", description: "世界觀描述（會注入該世界所有角色的上下文）" },
    },
    required: ["name", "description"],
    additionalProperties: false,
};

const DELETE_CHARACTER_WORLD_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "要刪除的世界卷宗名稱（預設世界不可刪除）" },
    },
    required: ["name"],
    additionalProperties: false,
};

const MOVE_CHARACTER_TO_WORLD_SCHEMA = {
    type: "object",
    properties: {
        characterName: { type: "string", description: "角色名，用「讀取角色」確認" },
        worldName: { type: "string", description: "目標世界卷宗名稱；角色會從原世界移出並加入這個世界" },
    },
    required: ["characterName", "worldName"],
    additionalProperties: false,
};

const ADD_CHARACTER_RELATION_SCHEMA = {
    type: "object",
    properties: {
        worldName: { type: "string", description: "世界卷宗名稱（兩個角色須已在同一世界，否則先用「移動角色到世界」）" },
        fromCharacterName: { type: "string", description: "關係發起方角色名。例：「A 是 B 的哥哥」→ from=A" },
        toCharacterName: { type: "string", description: "關係指向方角色名。例：「A 是 B 的哥哥」→ to=B" },
        label: { type: "string", description: "關係標籤，如：哥哥 / 宿敵 / 上司 / 戀人 / 發小" },
    },
    required: ["worldName", "fromCharacterName", "toCharacterName", "label"],
    additionalProperties: false,
};

const DELETE_CHARACTER_RELATION_SCHEMA = {
    type: "object",
    properties: {
        worldName: { type: "string", description: "世界卷宗名稱" },
        relationId: { type: "string", description: "關係 id（從「列出世界卷宗」結果獲取）" },
    },
    required: ["worldName", "relationId"],
    additionalProperties: false,
};

// ── 世界書工具 ──
const LIST_WORLDBOOKS_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "世界書名；不傳則列出所有世界書" },
    },
    additionalProperties: false,
};

const READ_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "世界書名" },
        entryComment: { type: "string", description: "詞條的 comment（備註名）" },
    },
    required: ["worldbook", "entryComment"],
    additionalProperties: false,
};

const CREATE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "世界書名；如果不存在會自動建立" },
        comment: { type: "string", description: "詞條備註（使用者可見的標籤）" },
        key: { type: "string", description: "觸發關鍵詞，多個用逗號分隔" },
        content: { type: "string", description: "詞條內容（推薦用 XML 標籤包裹）" },
        constant: { type: "boolean", description: "是否常駐（true=每次都注入，false=關鍵詞觸發）" },
        position: { type: "string", enum: ["0", "1"], description: "0=角色描述前，1=角色描述後" },
    },
    required: ["worldbook", "comment", "key", "content"],
    additionalProperties: false,
};

const UPDATE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "世界書名" },
        entryUid: { type: "string", description: "詞條 uid（從讀取/列出結果裡獲取）" },
        field: { type: "string", enum: ["key", "content", "comment", "constant", "position"], description: "要更新的欄位" },
        value: { type: "string", description: "新值（boolean 欄位用 'true'/'false'，position 用 '0'/'1'）" },
    },
    required: ["worldbook", "entryUid", "field", "value"],
    additionalProperties: false,
};

const DELETE_WORLDBOOK_ENTRY_SCHEMA = {
    type: "object",
    properties: {
        worldbook: { type: "string", description: "世界書名" },
        entryUid: { type: "string", description: "詞條 uid" },
    },
    required: ["worldbook", "entryUid"],
    additionalProperties: false,
};

// ── 預設工具 ──
const LIST_PRESETS_SCHEMA = {
    type: "object",
    properties: {},
    additionalProperties: false,
};

const READ_PRESET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "預設名" },
    },
    required: ["name"],
    additionalProperties: false,
};

const READ_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "預設 id（從讀取預設結果獲取）" },
        promptIndex: { type: "number", description: "條目索引（從讀取預設結果獲取，從 0 開始）" },
    },
    required: ["presetId", "promptIndex"],
    additionalProperties: false,
};

const DUPLICATE_PRESET_SCHEMA = {
    type: "object",
    properties: {
        sourceName: { type: "string", description: "要複製的源預設名" },
        newName: { type: "string", description: "副本的新名字" },
        newDescription: { type: "string", description: "副本描述（可選，預設沿用源預設的描述）" },
    },
    required: ["sourceName", "newName"],
    additionalProperties: false,
};

const CREATE_STORY_PRESET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "預設名" },
        description: { type: "string", description: "預設描述" },
        prompts: {
            type: "array",
            description: "Prompt 列表，按板塊順序排列。每條至少有 name；marker 條目（◇ 開頭）只需 name；普通條目傳 name+content；assistant 角色額外加 role:'assistant'",
            items: {
                type: "object",
                properties: {
                    name: { type: "string", description: "Prompt 名（◇ 開頭會被識別為 marker）" },
                    role: { type: "string", enum: ["system", "user", "assistant"] },
                    content: { type: "string", description: "Prompt 內容；marker 無需 content" },
                },
                required: ["name"],
            },
        },
    },
    required: ["name", "prompts"],
    additionalProperties: false,
};

const CLONE_BUILTIN_PRESET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "新預設名" },
        description: { type: "string", description: "新預設描述（可選，預設空）" },
    },
    required: ["name"],
    additionalProperties: false,
};

const UPDATE_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "預設 id" },
        promptIndex: { type: "number", description: "Prompt 在陣列中的索引（從 0 開始）" },
        field: { type: "string", enum: ["name", "role", "content", "identifier"], description: "要更新的欄位" },
        value: { type: "string", description: "新值" },
    },
    required: ["presetId", "promptIndex", "field", "value"],
    additionalProperties: false,
};

const ADD_PRESET_PROMPT_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "預設 id（從讀取預設結果獲取）" },
        name: { type: "string", description: "Prompt 名；◇ 開頭會被識別為 marker 並清空 content" },
        role: { type: "string", enum: ["system", "user", "assistant"], description: "角色，預設 system" },
        content: { type: "string", description: "Prompt 內容；marker 條目可不傳" },
        identifier: { type: "string", description: "可選 identifier；不傳則自動生成且避開重複" },
        insertAfterIndex: { type: "number", description: "可選：插到該 promptIndex 後；不傳則追加到末尾" },
        enabled: { type: "boolean", description: "是否啟用，預設 true" },
        tags: {
            type: "array",
            description: "可選：通用預設的適用標籤陣列；不確定不要傳",
            items: { type: "string" },
        },
    },
    required: ["presetId", "name"],
    additionalProperties: false,
};

const UPDATE_PRESET_INFO_SCHEMA = {
    type: "object",
    properties: {
        presetId: { type: "string", description: "預設 id" },
        name: { type: "string", description: "新的預設名（可選）" },
        description: { type: "string", description: "新的預設描述（可選）" },
    },
    required: ["presetId"],
    additionalProperties: false,
};

// ── 正則工具 ──
const LIST_REGEX_GROUPS_SCHEMA = {
    type: "object",
    properties: {},
    additionalProperties: false,
};

const READ_REGEX_GROUP_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "正則組名" },
    },
    required: ["name"],
    additionalProperties: false,
};

const REGEX_RULE_OBJ = {
    type: "object",
    properties: {
        scriptName: { type: "string", description: "規則名" },
        findRegex: { type: "string", description: "查詢正則（/pattern/flags 格式）" },
        replaceString: { type: "string", description: "替換字串（支援 $0/$1 等捕獲組）" },
        tags: {
            type: "array",
            items: { type: "string", enum: ["chat", "text", "group_chat", "story", "offline"] },
            description: "必填適用範圍，四選一：聊天=[\"chat\",\"text\"]；群聊=[\"group_chat\",\"text\"]；劇情/故事模式=[\"story\"]；線下=[\"offline\"]。不要留空。",
        },
        placement: { type: "array", items: { type: "number" }, description: "[1]=輸入,[2]=輸出(聊天/群聊/線下的狀態列·內心·狀態值都在這),[5]=世界書,[6]=思維鏈/推理(僅劇情·漫卷模式獲取,聊天等用不到)" },
        disabled: { type: "boolean" },
        markdownOnly: { type: "boolean", description: "僅顯示層應用，不影響儲存" },
        promptOnly: { type: "boolean", description: "僅 prompt 應用，不影響顯示" },
        historyOnly: { type: "boolean", description: "僅歷史訊息（true=這條規則只作用於聊天曆史訊息，不碰系統提示詞/預設/世界書）。與「使用者輸入」位置 + promptOnly 組合時，可精確剝離歷史訊息裡的自定義標籤（如 <thinking>/<pixel-console>），且不會誤刪系統提示詞裡的格式約束示例" },
        substituteRegex: { type: "string", enum: ["0", "1", "2"], description: "0=不替換 1=原始替換 2=轉義後替換宏（如{{user}}）" },
        minDepth: { type: "number", description: "最小訊息深度（可選）。最近一條訊息 depth=0，越舊數字越大；-1=不限制最小深度，即只看最新一條往前的範圍下界。不傳=不限" },
        maxDepth: { type: "number", description: "最大訊息深度（可選）。0=只處理最新一條訊息；不傳=不限（含 ∞ 語義）。只處理最近幾條時配合 minDepth 使用" },
    },
    required: ["scriptName", "findRegex", "replaceString"],
};

const CREATE_REGEX_GROUP_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "正則組名" },
        rules: { type: "array", items: REGEX_RULE_OBJ, description: "規則列表" },
    },
    required: ["name", "rules"],
    additionalProperties: false,
};

const ADD_REGEX_RULE_SCHEMA = {
    type: "object",
    properties: {
        groupName: { type: "string", description: "正則組名" },
        rule: REGEX_RULE_OBJ,
    },
    required: ["groupName", "rule"],
    additionalProperties: false,
};

const UPDATE_REGEX_RULE_SCHEMA = {
    type: "object",
    properties: {
        groupName: { type: "string", description: "正則組名" },
        ruleId: { type: "string", description: "規則 id" },
        updates: { ...REGEX_RULE_OBJ, required: [] as string[] },
    },
    required: ["groupName", "ruleId", "updates"],
    additionalProperties: false,
};

// ── 桌面元件工具 ──
const WIDGET_SIZE_ENUM = ["1x1", "1x2", "1x4", "2x1", "2x2", "2x3", "2x4", "3x2", "3x3", "3x4", "4x2", "4x3", "4x4", "5x4", "6x4"];

const LIST_WIDGET_CATALOG_SCHEMA = {
    type: "object",
    properties: {},
    additionalProperties: false,
};

const READ_DESKTOP_LAYOUT_SCHEMA = {
    type: "object",
    properties: {
        page: { type: "number", description: "桌面頁碼（1 起），預設 1" },
    },
    additionalProperties: false,
};

const CREATE_DIY_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "元件名（顯示在元件挑選器裡）" },
        size: { type: "string", enum: WIDGET_SIZE_ENUM, description: "尺寸，行x列" },
        htmlString: { type: "string", description: "完整自包含 HTML 文件（內聯全部 CSS/JS）" },
        autoPlace: { type: "boolean", description: "建立後自動擺上桌面空位，預設 true" },
        page: { type: "number", description: "自動擺放的目標頁碼（1 起），預設 1" },
    },
    required: ["name", "size", "htmlString"],
    additionalProperties: false,
};

const UPDATE_DIY_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        templateId: { type: "string", description: "DIY 模板 id（diy- 開頭）" },
        name: { type: "string", description: "新元件名" },
        size: { type: "string", enum: WIDGET_SIZE_ENUM, description: "新尺寸；桌面例項位置放不下新尺寸時該例項會被移下桌面" },
        htmlString: { type: "string", description: "新的完整 HTML 文件；桌面例項會即時熱更新" },
    },
    required: ["templateId"],
    additionalProperties: false,
};

const PREVIEW_DIY_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        templateId: { type: "string", description: "要預覽的 DIY 模板 id" },
    },
    required: ["templateId"],
    additionalProperties: false,
};

const PLACE_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        type: { type: "string", description: "元件型別：DIY 模板 id（diy- 開頭）或內建元件型別名（見元件目錄）" },
        page: { type: "number", description: "目標頁碼（1 起），預設 1" },
        row: { type: "number", description: "起始行（1-6）；和 col 一起傳則精確擺放，否則自動找空位" },
        col: { type: "number", description: "起始列（1-4）" },
    },
    required: ["type"],
    additionalProperties: false,
};

const REMOVE_DIY_WIDGET_SCHEMA = {
    type: "object",
    properties: {
        widgetId: { type: "string", description: "要移下桌面的元件例項 id（檢視桌面佈局可得；僅限 DIY 例項）" },
        templateId: { type: "string", description: "要刪除的 DIY 模板 id；會連同它的所有桌面例項一起移除" },
    },
    additionalProperties: false,
};

// ── 導航工具 ──
const NAVIGATE_SCHEMA = {
    type: "object",
    properties: {
        page: { type: "string", enum: ["chat", "characters", "story", "vnmode", "moments", "calendar", "music", "resources", "settings"], description: "頁面名" },
        subpage: { type: "string", enum: ["presets", "worldbook", "regex", "api", "voice", "binding", "data", "identity"], description: "子頁面（僅 settings 下有效）" },
    },
    required: ["page"],
    additionalProperties: false,
};

const IMAGE_ASSET_USAGE_GUIDE = [
    "影像處理套件用於給 CSS 主題製作可複用素材。推薦工作流：",
    "1. 先用「生成影像素材」得到素材 id 和預覽。製作氣泡/圖示時，生圖提示詞裡要寫 plain solid white background / no checkerboard background / no sample text / no watermark / subject centered with margin，不要寫 transparent background。",
    "2. 製作九宮格氣泡時，生圖提示詞必須要求 decorative elements only near corners or the speech-tail area / keep the center and middle edges clean / avoid decorations in the top-center, bottom-center, left-middle, right-middle, and center stretch areas。貓頭、蝴蝶結、花、爪子等大裝飾不要放在橫向或豎向中間。",
    "3. Image 2 這類模型常會把“透明背景”畫成偽透明棋盤格：用白底生成後，再用「去底透明」把外緣連通的白底轉透明，最後用「裁切素材」裁掉多餘畫布。",
    "4. 如果使用者上傳了現成素材，先用「列出使用者圖片」確認 sourceImageId，再用「匯入使用者圖片為素材」匯入素材庫。",
    "5. 氣泡/圖示如果有多餘邊緣，優先用 cropMode=auto_trim 的「裁切素材」；結果不理想再按座標微調。",
    "6. 寫入 CSS 前先用「壓縮轉換素材」轉 WebP，並限制尺寸，減少主題載入負擔。",
    "7. 只有使用者允許圖床上傳且設定了 ImgBB key 後，才用「上傳圖床」拿公開 URL。",
    "8. 圖片氣泡不允許自動猜九宮格引數。需要圖片氣泡時，先呼叫「校準九宮格」讓使用者在彈窗裡手動拖切線；校準結果會返回 slice/display/padding 和 CSS。",
    "9. 「生成九宮格CSS」只接受已經校準好的完整引數；缺引數時會失敗。不要用系統預設比例、不要自己瞎猜引數。",
    "10. 不要用 background-size: 100% 100% 或 background-size: cover 直接拉伸整張氣泡圖。",
    "11. 上傳成功後只會得到圖床URL；不要把 API Key 或 delete_url 寫入 CSS。",
].join("\n");

// ── 套件定義 ────────────────────────────────────────────

// ── 線上聊天狀態列（自定義狀態列）──────────────────────
const STATUS_BAR_SESSION_DESC = "會話名：單聊填角色名/備註名，群聊填群名。不傳則用當前頁面正在開啟的會話；沒開啟時工具會返回可選會話列表。";

const READ_STATUS_BAR_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STATUS_BAR_SESSION_DESC },
    },
    required: [],
    additionalProperties: false,
};

const WRITE_STATUS_BAR_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STATUS_BAR_SESSION_DESC },
        contract: { type: "string", description: "輸出契約：提示詞「狀態列」章節的整段正文。必須含【邏輯】【格式】，且明確要求把內容整塊用 [狀態列]...[/狀態列] 包裹。禁止使用 {{char}} 宏。" },
        renderHtml: { type: "string", description: "輸出渲染：完整 HTML（可含 <style>/<script>），沙盒 iframe 執行。資料從 window.STATUS_RAW 取（原文字串），或用 {{RAW}} 直插（已 HTML 轉義）。" },
        previewRaw: { type: "string", description: "示例資料：按契約格式編造的一份樣例，供編輯彈窗預覽。不給的話使用者開啟彈窗會看到與契約對不上的預設樣例。" },
    },
    required: ["contract", "renderHtml", "previewRaw"],
    additionalProperties: false,
};

const PREVIEW_STATUS_BAR_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STATUS_BAR_SESSION_DESC },
    },
    required: [],
    additionalProperties: false,
};

const STATUS_BAR_PROMPT = `線上聊天狀態列 = 讓 AI 每輪在 [狀態列]...[/狀態列] 裡吐一小段資料，
再由一段固定的 HTML 把它畫成卡片（微博主頁、心情面板、隨身物品……隨意）。
資料每輪變、畫法不變，所以比"讓 AI 每輪直接吐 HTML"省很多 token，長相也穩定。

===== 適用範圍（務必先確認）=====
· 只適用於**線上聊天**：單聊 + 群聊，都支援。
· **不適用**：線下模式、劇情/漫卷、語音視訊通話、朋友圈、查手機、小紅書等。
  這些場景要做狀態列，只能用老辦法（讓 AI 輸出 [狀態列]...[/狀態列]，再配 placement=[2] 的正則渲染）。
· 使用者說"聊天狀態列"通常就是指這個；說"劇情裡的狀態列"要走正則那條路，別用本套件。

===== 工作流（3 個工具）=====
1. 讀取線上狀態列 —— 看該會話現在是什麼模式、有沒有已存在的契約/渲染。**改之前必讀**，
   已有內容要先問使用者是覆蓋還是在原基礎上改。
2. 寫線上狀態列 —— 契約 + 渲染 + 示例資料一次寫入，自動置為自定義模式並啟用。
3. 預覽線上狀態列 —— 彈窗裡用示例資料跑一遍給使用者看。寫完建議順手預覽。

===== 契約怎麼寫（硬規則，違反會被工具拒絕）=====
· **必須出現成對的 [狀態列] 與 [/狀態列]**：既要在【格式】裡畫出成對標籤，也要用一句話
  明確要求"按生成的內容整塊用 [狀態列]...[/狀態列] 包裹輸出"。
  漏了這條，AI 會把欄位當成普通聊天訊息發出來——這是最常見的翻車方式。
· **禁止使用 {{char}}**：群聊的輸出格式條目是全群共享的，{{char}} 在那裡會展開成
  全體成員名字的拼接（如"甲、乙、丙"）。一律用第二人稱"你"。
· **只讓 AI 吐資料，不要讓它吐 HTML**。一行一個欄位、用 = 分隔最穩，例如：
  心情=有點煩躁
  位置=公司樓下便利店
  多值欄位用 | 分隔，重複欄位（如多條評論）就重複寫同一個鍵。
· 結構建議：【邏輯】說清這是什麼場景、欄位怎麼取值、要不要跟著劇情變；
  【格式】給出完整的 [狀態列]...[/狀態列] 樣板，欄位用 <尖括號說明> 佔位。
· 欄位別貪多。群聊裡每個發言角色都要各出一份，欄位多了輸出 token 會翻好幾倍。

===== 渲染怎麼寫 =====
· 一段完整 HTML，可含 <style> 與 <script>，在沙盒 iframe 裡跑（allow-scripts，無 same-origin，
  訪問不到宿主也發不了網路請求，一切自包含）。
· 取資料兩個口子：window.STATUS_RAW（原文字串，JS 裡 split 解析）；{{RAW}}（模板直插，
  已 HTML 轉義，只能當純文本用）。想按行解析就用前者。
· **不要用 100vh / 100dvh**：高度由外部自動測量，用視口單位會觸發反饋環保護、把高度鎖死。
· 深淺色都要能看：用 prefers-color-scheme 或半透明疊色，別寫死一種背景。
· 解析要容錯：欄位缺失、順序變化、數量不定都要不崩（AI 的輸出不會每輪都完美）。

===== 示例資料 =====
· 必填。按自己寫的契約格式編一份真實感的樣例，欄位要和契約完全對得上。
· 不給的話，使用者開啟編輯彈窗看到的是內建的預設樣例（微博欄位），和新契約對不上，
  預覽會一片空白或錯亂，使用者會以為壞了。

===== 寫完要告訴使用者的 =====
· 已寫入哪個會話，可在 聊天資訊 → 自定義狀態列 裡看到並繼續手改。
· **啟用後原生的好感度/佔有慾/焦慮值會停止更新**（狀態區整塊被契約取代了）。
· 如果該會話之前用正則渲染過狀態列，兩套會互相競爭，讓使用者二選一。`;

// ── 邀請見面卡片（全域性私聊）──────────────────────────
const READ_MEETING_INVITE_SCHEMA = {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
};

const WRITE_MEETING_INVITE_SCHEMA = {
    type: "object",
    properties: {
        contract: { type: "string", description: "邀請觸發與欄位輸出規則。應說明角色按語境自主邀請，並列出希望角色填寫的 key=value 欄位；系統會自動加不可見的 [邀請見面] 包裹。" },
        renderHtml: { type: "string", description: "完整 HTML/CSS/JS。用 window.STATUS_RAW 或 {{RAW}} 讀取示例資料；同意/拒絕按鈕必須分別帶 data-meeting-action=\"accept\" 和 data-meeting-action=\"decline\"。" },
        previewRaw: { type: "string", description: "預覽示例資料，欄位必須和契約、HTML 一致；建議包含邀請人、標題、說明、同意反應、拒絕反應、狀態=pending。" },
    },
    required: ["contract", "renderHtml", "previewRaw"],
    additionalProperties: false,
};

const PREVIEW_MEETING_INVITE_SCHEMA = {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
};

const MEETING_INVITE_PROMPT = `邀請見面卡片是全域性私聊功能。小卷可以直接製作並儲存一份“觸發契約 + HTML 渲染 + 示例資料”。

===== 工作流 =====
1. 先用「讀取邀請見面卡片」檢視現有方案；已有自定義內容時，應先確認是覆蓋還是在原基礎上改。
2. 用「寫邀請見面卡片」一次寫入完整契約、完整 HTML/CSS/JS 與示例資料，寫入後自動啟用自定義卡片。
3. 用「預覽邀請見面卡片」彈出真實沙盒預覽。

===== HTML 硬規則 =====
· renderHtml 是完整 HTML，可包含 <style> 與 <script>，不是隻能寫 CSS。
· 資料從 window.STATUS_RAW 讀取；{{RAW}} 也可用於安全的純文本直插。
· 同意按鈕必須有 data-meeting-action="accept"，拒絕按鈕必須有 data-meeting-action="decline"，否則頁面看起來有按鈕但不能執行真實操作。
· 不要寫 100vh/100dvh；卡片高度由外層自動測量。
· 沙盒不能訪問宿主頁面或發起網路請求，素材應使用可公開訪問的 URL。
· 示例資料必須與指令碼解析的欄位完全一致，預設建議：邀請人、標題、說明、同意反應、拒絕反應、狀態=pending。
· 契約只寫卡片的觸發邏輯和欄位格式，不再要求舊的 [線下見面邀請] 單標記；系統會在發給角色時自動加 [邀請見面]...[/邀請見面] 包裹，包裹不會顯示給使用者。

寫完後告訴使用者：可在“聊天 → 我的 → 全域性聊天資訊 → 邀請見面卡片 CSS 樣式”繼續修改。`;


// ── 劇情 APP 尾部方案（狀態列方案 / 小劇場方案）────────
const STORY_SCHEME_SESSION_DESC = "劇情會話名：填角色名或劇情標題。不傳則用當前開啟的劇情會話；沒開啟時返回可選列表。";
const STORY_SCHEME_KIND_DESC = "方案類別：status=狀態列方案（內容進入下一輪上下文），theater=小劇場方案（預設僅展示、不進上下文）。";

const LIST_STORY_SCHEMES_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STORY_SCHEME_SESSION_DESC },
    },
    required: [],
    additionalProperties: false,
};

const READ_STORY_SCHEME_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STORY_SCHEME_SESSION_DESC },
        kind: { type: "string", enum: ["status", "theater"], description: STORY_SCHEME_KIND_DESC },
        schemeName: { type: "string", description: "方案名。不傳時讀取當前啟用的方案。" },
    },
    required: ["kind"],
    additionalProperties: false,
};

const CREATE_STORY_SCHEME_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STORY_SCHEME_SESSION_DESC },
        kind: { type: "string", enum: ["status", "theater"], description: STORY_SCHEME_KIND_DESC },
        name: { type: "string", description: "方案名（同類別內不能重名）" },
        prompt: { type: "string", description: "輸出契約：寫給 AI 的整段要求，必須要求用 <story_status> 或 <story_theater> 標籤輸出（與 kind 對應）。狀態列寫清欄位與取值邏輯；小劇場寫清出現時機與內容要求。" },
        renderHtml: { type: "string", description: "輸出渲染：完整 HTML（可含 <style>/<script>），沙盒 iframe 執行。資料從 window.STORY_RAW 取（原文字串），或用 {{RAW}} 直插（已 HTML 轉義）。" },
        preview: { type: "string", description: "示例資料：按契約格式編造的一份樣例，供設定頁預覽。" },
        activate: { type: "boolean", description: "建立後是否立即啟用為當前方案，預設 true" },
    },
    required: ["kind", "name", "prompt", "renderHtml", "preview"],
    additionalProperties: false,
};

const UPDATE_STORY_SCHEME_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STORY_SCHEME_SESSION_DESC },
        kind: { type: "string", enum: ["status", "theater"], description: STORY_SCHEME_KIND_DESC },
        schemeName: { type: "string", description: "要修改的方案名。不傳時修改當前啟用的方案。" },
        name: { type: "string", description: "可選：方案改名" },
        prompt: { type: "string", description: "可選：新的輸出契約（整體替換，不是 diff）" },
        renderHtml: { type: "string", description: "可選：新的渲染 HTML（整體替換）" },
        preview: { type: "string", description: "可選：新的示例資料" },
        activate: { type: "boolean", description: "可選：true 時把該方案設為當前啟用方案" },
    },
    required: ["kind"],
    additionalProperties: false,
};

const DELETE_STORY_SCHEME_SCHEMA = {
    type: "object",
    properties: {
        sessionName: { type: "string", description: STORY_SCHEME_SESSION_DESC },
        kind: { type: "string", enum: ["status", "theater"], description: STORY_SCHEME_KIND_DESC },
        schemeName: { type: "string", description: "要刪除的方案名。不傳時刪除當前啟用的方案；每個類別至少保留一個方案，刪不掉。" },
    },
    required: ["kind"],
    additionalProperties: false,
};

const STORY_SCHEME_PROMPT = `劇情尾部方案 = 劇情 APP 每輪生成的"正文之後"內容：
狀態列方案讓 AI 在 <story_status>...</story_status> 裡吐結構化資料（時間/地點/關係溫度……），
小劇場方案讓 AI 在 <story_theater>...</story_theater> 裡寫一段不影響主線的加演短文，
再由一段固定的 HTML 把它們畫成卡片。資料每輪變、畫法不變。

===== 適用範圍（務必先分流）=====
· 只適用於**劇情 APP**（方案統一存在公用倉庫、所有角色共享；每個角色的劇情會話只記錄"啟用哪一個"）。
· 線上聊天（單聊/群聊）的狀態列用「線上聊天狀態列套件」；線下/漫卷等場景仍走正則老辦法。
· 劇情設定頁（劇情 → 右上角設定 → 劇情尾部）可手動檢視和繼續修改這些方案。

===== 兩條類別的差異 =====
· status 狀態列：輸出預設**進入下一輪上下文**（AI 記得住上一輪的狀態），欄位要精簡、適合長線追蹤。
· theater 小劇場：預設**僅展示、不進上下文**（靠"不進上下文標籤"機制剔除），可以放開寫，不影響主線。

===== 工作流（5 個工具）=====
1. 列出劇情方案 —— 看公用倉庫裡有哪些狀態列/小劇場方案、該角色當前啟用哪個。**改之前先看**。
2. 讀取劇情方案 —— 看某方案的完整契約/渲染/示例。已有內容要先問使用者是覆蓋還是在原基礎上改。
3. 建立劇情方案 —— 新建一套方案（契約 + 渲染 + 示例一次寫入）存進公用倉庫，預設為該角色立即啟用。
4. 更新劇情方案 —— 改方案的名字/契約/渲染/示例（只傳要改的欄位），或切換啟用方案。方案全形色共享，改動會影響所有啟用它的角色。
5. 刪除劇情方案 —— 從公用倉庫刪掉某方案；每個類別至少保留一個，刪不掉；啟用它的角色會自動切換。

===== 契約怎麼寫（硬規則，違反會被工具拒絕）=====
· **必須出現與 kind 對應的標籤**：status 要含 <story_status>，theater 要含 <story_theater>。
  漏了標籤，劇情解析不到塊，方案等於沒生效——這是最常見的翻車方式。
· 只讓 AI 吐資料/正文，不要讓它吐 HTML。狀態列一行一個欄位、用 ｜ 或 ：分隔最穩。
· 狀態列欄位別貪多：內容會進上下文，欄位多了每輪 token 都在漲。
· 小劇場契約寫清"基於本輪劇情、不影響主線"，篇幅建議兩三百字內。

===== 渲染怎麼寫 =====
· 一段完整 HTML，可含 <style> 與 <script>，在沙盒 iframe 裡跑（allow-scripts，無 same-origin）。
· 取資料兩個口子：window.STORY_RAW（原文字串，JS 裡 split 解析）；{{RAW}}（模板直插，已 HTML 轉義）。
  小劇場額外有 window.THEATER_RAW；可用 window.STORY_TAIL_KIND 區分 "status"/"theater"。
· **不要用 100vh / 100dvh**：高度由外部自動測量，視口單位會把高度鎖死。
· 深淺色都要能看：用 prefers-color-scheme 或半透明疊色。
· 解析要容錯：欄位缺失、順序變化都要不崩（AI 的輸出不會每輪都完美）。

===== 示例資料 =====
· 建立時必填。按自己寫的契約編一份真實感樣例，欄位和契約完全對得上，
  使用者在設定頁點開預覽才能立刻看到效果。

===== 寫完要告訴使用者的 =====
· 方案已存入公用倉庫（所有角色可用），已為哪個角色啟用，可在 劇情 → 右上角設定 → 劇情尾部 裡看到並繼續手改。
· 新方案預設已啟用（activate=false 時只儲存不啟用）。`;


// ── 獨家特調工具 ──
const MIX_KIND_ENUM = ["character", "persona", "preface", "base", "flavor", "glass", "strength", "ticket", "garnish", "encore", "checklist", "filter", "mechanism"];

const MIX_LIST_CABINET_SCHEMA = {
    type: "object",
    properties: {
        kind: { type: "string", enum: MIX_KIND_ENUM, description: "可選：只列這一類材料。不傳列全部（含配方清單）。" },
    },
};

const MIX_READ_MATERIAL_SCHEMA = {
    type: "object",
    properties: {
        id: { type: "string", description: "材料 id（優先用，列出酒櫃可查）" },
        name: { type: "string", description: "材料名（無 id 時用；重名會返回候選列表）" },
    },
};

const MIX_READ_CRAFT_SPEC_SCHEMA = {
    type: "object",
    properties: {
        kind: { type: "string", enum: MIX_KIND_ENUM, description: "要讀哪一類材料的製作規格" },
    },
    required: ["kind"],
};

/** 建立/更新共用的欄位說明（按 kind 取用，執行器會校驗欄位歸屬） */
const MIX_MATERIAL_FIELDS = {
    hook: { type: "string", description: "一句話介紹（列表卡片上的鉤子文案）" },
    cover: { type: "string", description: "封面圖地址，僅角色卡接受：http(s) URL（使用者發圖時可經影像處理套件「匯入使用者圖片為素材→上傳圖床」取得）或 data:image/ dataURL；其餘種類的列表封面由渲染效果自動生成，傳了會被拒" },
    tags: { type: "array", items: { type: "string" }, description: "標籤陣列，最多 8 個短詞" },
    charName: { type: "string", description: "character：角色名，不傳預設與 name 相同" },
    content: { type: "string", description: "persona/base/flavor/glass/strength：正文" },
    userName: { type: "string", description: "persona：你的名字" },
    baseInfo: { type: "string", description: "character：基礎資訊" },
    personality: { type: "string", description: "character：性格" },
    appearance: { type: "string", description: "character：外貌" },
    background: { type: "string", description: "character：背景" },
    worldview: { type: "string", description: "character：世界觀" },
    cognition: { type: "string", description: "character：對{{user}}的初始認知" },
    relations: { type: "string", description: "character：關係與身份" },
    plot: { type: "string", description: "character：當前劇情" },
    extra: { type: "string", description: "character：附加設定" },
    openings: { type: "array", items: { type: "string" }, description: "character：開場白陣列，每個元素一條完整開場白，至少一條" },
    examples: {
        type: "array",
        items: { type: "object", properties: { role: { type: "string", enum: ["user", "char"] }, text: { type: "string" } }, required: ["role", "text"] },
        description: "character：示例對話",
    },
    canvas: { type: "string", description: "character：開場畫布完整 HTML（規格見 讀取製作說明）" },
    contract: { type: "string", description: "ticket/encore：輸出契約" },
    renderHtml: { type: "string", description: "ticket/encore：渲染程式碼完整 HTML" },
    previewRaw: { type: "string", description: "ticket/encore：預覽示例資料（殼內原文，不帶 [狀態列]/[小劇場] 標記）" },
    historyFeed: { type: "string", enum: ["latest", "all", "none"], description: "ticket/encore 選填：往期輪次的殼內原文要不要回傳給模型。latest（預設）只回傳最近一輪，token 不隨輪數漲；all 全部回傳，契約需要引用往期內容時才用；none 完全不回傳，純展示、最省 token" },
    vars: {
        type: "array",
        items: { type: "object", properties: { name: { type: "string" }, initial: { type: "string" } }, required: ["name"] },
        description: "ticket：要跨輪記住的變數",
    },
    css: { type: "string", description: "garnish：完整 CSS" },
    rules: {
        type: "array",
        items: { type: "object", properties: { find: { type: "string" }, replace: { type: "string" }, mode: { type: "string", enum: ["display", "context"] } }, required: ["find", "mode"] },
        description: "filter：清洗規則陣列",
    },
    script: { type: "string", description: "mechanism：鉤子邏輯純 JS" },
    layout: {
        type: "object",
        description: "mechanism 選填：擺放物件。slot 掛點：float（預設自由懸浮）/header/inputbar-left/inputbar-right（宿主畫圖示按鈕點選開合面板，配 icon 一兩個 emoji）/flow-top/flow-bottom（作為內嵌卡進滾動流）/hidden（不畫面板，只在後臺跑）；x/y/w/h 為佔畫面的百分比，autoHeight 高度隨內容",
    },
    panelHtml: { type: "string", description: "mechanism：常駐介面完整 HTML（信任模式下不用）" },
    trusted: { type: "boolean", description: "mechanism 選填：true = 信任模式，script 直接在對局頁面裡執行（不進沙盒），用 mix.slot(坑位, (el, ctx)=>…) 拿裸 DOM 畫進正文（坑位 turn/prose/float/bottom）、mix.on(時機, fn) 登記鉤子；能自己 fetch。使用者裝入時會看到風險提示。只在使用者明確要\"自由渲染進正文\"或需要聯網時用，其餘一律沙盒" },
    dialogueButton: { type: "object", properties: { icon: { type: "string" }, title: { type: "string" } }, description: "mechanism 選填（舊寫法，優先在介面程式碼裡 window.mix.dialogueButton({icon,title}) 登記）：對白按鈕 {icon, title}。icon 用內建名字 speaker/play/translate/note/bookmark/star/heart/quote/spark（畫成特調同色系線性圖示）。宿主在對局每句「對白」後畫這顆圖示，點選把這句遞進介面 window.onMixDialogue({id, text, turnId})，介面可 mix.mark(id, 狀態) 改圖示、mix.play(id, 音訊) 讓宿主放、mix.toast(text) 提示。做「點一句念一句」這類玩法用它，需要有 panelHtml；不想畫面板就 layout.slot 寫 hidden" },
    connectors: { type: "array", items: { type: "string" }, description: "mechanism 選填：介面要用的聯結器名字，如 [\"tts\"]。只有宣告過的名字 mix.call 才放行；聯結器本身用 建立聯結器 建，使用者到酒櫃「聯結器」裡填金鑰" },
};

const MIX_LIST_CONNECTORS_SCHEMA = { type: "object", properties: {} };

const MIX_SAVE_CONNECTOR_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "聯結器名字，機括按它找（小寫字母/數字/-/_，如 tts）。用預設時可不傳，預設取預設的名字" },
        preset: { type: "string", enum: ["minimax-cn", "minimax-global"], description: "一鍵預設：minimax-cn = MiniMax 語音國內版，minimax-global = 海外版。傳了預設則 url/headers/body/response 自動填好，金鑰留佔位由使用者自己填" },
        url: { type: "string", description: "介面地址，可含 {{引數名}} 佔位；用預設可不傳" },
        method: { type: "string", enum: ["POST", "GET"], description: "預設 POST" },
        headers: { type: "object", description: "請求頭物件。金鑰寫佔位「你的金鑰」，不要向用戶索要真實金鑰，讓使用者到酒櫃「聯結器」裡自己填" },
        body: { type: "string", description: "POST 請求體模板：{{引數名}} 會換成機括 mix.call 傳的引數，可寫 {{引數名|預設值}}；模板是 JSON 時替進去的字串自動轉義" },
        response: { type: "string", enum: ["json", "text", "blob"], description: "響應交給機括的形式：json 解析成物件（預設）/ text 字串 / blob 二進位制轉 data: URL（音訊、圖片）" },
        note: { type: "string", description: "給使用者看的一句說明" },
        overwrite: { type: "boolean", description: "同名聯結器已存在時是否覆蓋，預設不覆蓋" },
    },
};

const MIX_DELETE_CONNECTOR_SCHEMA = {
    type: "object",
    properties: { name: { type: "string", description: "要刪除的聯結器名字" } },
    required: ["name"],
};

const MIX_CREATE_MATERIAL_SCHEMA = {
    type: "object",
    properties: {
        kind: { type: "string", enum: MIX_KIND_ENUM, description: "材料種類" },
        name: { type: "string", description: "材料名（character 時同時作為角色名）" },
        ...MIX_MATERIAL_FIELDS,
    },
    required: ["kind", "name"],
};

const MIX_UPDATE_MATERIAL_SCHEMA = {
    type: "object",
    properties: {
        id: { type: "string", description: "要更新的材料 id（讀取材料/列出酒櫃可查）" },
        name: { type: "string", description: "可選：新材料名" },
        ...MIX_MATERIAL_FIELDS,
    },
    required: ["id"],
};

const MIX_SAVE_RECIPE_SCHEMA = {
    type: "object",
    properties: {
        name: { type: "string", description: "這杯特調的名字；與已有自建配方同名則覆蓋更新" },
        slots: {
            type: "array",
            description: "槽位清單。角色卡必有；character/persona 每類 1 件，其餘每類最多 3 件。",
            items: {
                type: "object",
                properties: {
                    kind: { type: "string", enum: MIX_KIND_ENUM },
                    material: { type: "string", description: "材料名或 id" },
                    when: {
                        type: "object",
                        description: "可選生效條件（character/persona 不可設）：{type:'turn',after:N} / {type:'var',name,op,value} / {type:'keyword',words:[…],within?} / {type:'chance',percent:N}",
                        properties: {
                            type: { type: "string", enum: ["turn", "var", "keyword", "chance"] },
                            after: { type: "number" }, name: { type: "string" }, op: { type: "string" },
                            value: { type: "string" }, words: { type: "array", items: { type: "string" } },
                            within: { type: "number" }, percent: { type: "number" },
                        },
                        required: ["type"],
                    },
                },
                required: ["kind", "material"],
            },
        },
    },
    required: ["name", "slots"],
};

export const MASCOT_TOOL_PACKAGES: MascotToolPackage[] = [
    {
        id: "css_pack",
        label: "CSS樣式套件",
        description: "檢視 / 覆寫 / 清除 各頁面的自定義 CSS。工作流：先 讀取CSS 拿到當前內容和可用選擇器，再把（要保留的舊內容 + 要修改的部分）拼成完整新內容，最後 覆寫CSS 寫回。",
        subTools: [
            { name: "讀取CSS", description: "讀取指定位置的當前 CSS 內容 + 該位置可用的選擇器/變數參考。修改前必讀。不傳 location 時返回 5 個位置的狀態概覽。", parameterSchema: READ_CSS_SCHEMA },
            { name: "覆寫CSS", description: "用新內容替換該位置的全部 CSS。需要小卷自己把（保留的舊規則 + 改動）拼成完整內容再寫入。", parameterSchema: OVERWRITE_CSS_SCHEMA },
            { name: "清除CSS", description: "清空指定位置的所有自定義 CSS。", parameterSchema: CLEAR_CSS_SCHEMA },
        ],
        usageGuide: CSS_PROMPT,
    },
    {
        id: "image_pack",
        label: "影像處理套件",
        description: "生成、匯入使用者圖、去底透明、裁切、壓縮轉換、列出讀取、上傳和生成九宮格 CSS。適合製作聊天氣泡、圖示、背景紋理等主題素材。",
        subTools: [
            { name: "生成影像素材", description: "呼叫已配置的影像生成介面，生成一張可用於 CSS 的素材並儲存到本地素材庫，返回素材 id 和預覽。", parameterSchema: GENERATE_IMAGE_ASSET_SCHEMA },
            { name: "列出使用者圖片", description: "列出最近小卷對話裡使用者上傳的圖片，返回 sourceImageId 和預覽，用於選擇要匯入的素材。", parameterSchema: LIST_USER_IMAGES_SCHEMA },
            { name: "匯入使用者圖片為素材", description: "把使用者上傳給小卷的圖片匯入 CSS 素材庫，返回 assetId，後續可繼續裁切、去底、上傳和寫 CSS。", parameterSchema: IMPORT_USER_IMAGE_ASSET_SCHEMA },
            { name: "去底透明", description: "把與圖片外緣連通的白底/純色底轉成透明，適合處理 Image 2 生成的白底氣泡/圖示。", parameterSchema: REMOVE_IMAGE_BACKGROUND_SCHEMA },
            { name: "裁切素材", description: "基於素材 id 生成裁切後的新素材。支援座標裁切，也支援自動裁掉透明/近似純色邊緣。", parameterSchema: CROP_IMAGE_ASSET_SCHEMA },
            { name: "壓縮轉換素材", description: "把素材轉換成 WebP/PNG/JPEG，可限制最大寬高和壓縮質量，生成新的素材 id。", parameterSchema: CONVERT_IMAGE_ASSET_SCHEMA },
            { name: "列出讀取素材", description: "不傳 assetId 時列出最近素材；傳 assetId 時讀取該素材詳情並返回預覽。", parameterSchema: READ_IMAGE_ASSET_SCHEMA },
            { name: "上傳圖床", description: "把素材上傳到設定頁配置的 ImgBB 圖床，返回公開 URL 並儲存到素材記錄。", parameterSchema: UPLOAD_IMAGE_ASSET_SCHEMA },
            { name: "校準九宮格", description: "開啟彈窗讓使用者手動拖動九宮格切線，並返回精確 slice/display/padding 引數；複雜圖片氣泡必須先用它校準。", parameterSchema: CALIBRATE_NINE_SLICE_SCHEMA },
            { name: "生成九宮格CSS", description: "根據已校準的完整 slice/display/padding 引數生成 border-image 九宮格 CSS；不會自動猜引數。", parameterSchema: NINE_SLICE_CSS_SCHEMA },
        ],
        usageGuide: IMAGE_ASSET_USAGE_GUIDE,
    },
    {
        id: "character_pack",
        label: "角色卡套件",
        description: "建立 / 修改 / 檢視 角色卡。角色由 name/persona/personality 三個欄位組成，可另寫簡量人設 briefPersona（給同世界有關聯的角色看，防 OOC）。",
        subTools: [
            { name: "讀取角色", description: "不傳 name 時列出所有角色；傳 name 時返回完整欄位。", parameterSchema: READ_CHARACTER_SCHEMA },
            { name: "建立角色", description: "新建一張角色卡。persona 必須包含 7 段式人設（基礎資訊/外貌/世界觀/性格/補充資訊/經歷）。", parameterSchema: CREATE_CHARACTER_SCHEMA },
            { name: "更新角色欄位", description: "修改某角色的單個欄位（name/persona/personality）。", parameterSchema: UPDATE_CHARACTER_FIELD_SCHEMA },
        ],
        usageGuide: CHARACTER_CARD_PROMPT,
    },
    {
        id: "character_world_pack",
        label: "角色世界套件",
        description: "管理「角色世界」的世界卷宗：建立/重新命名/刪除世界卷宗、把角色移入某個世界、在角色之間拉關係線（如 A 是 B 的哥哥）。關係線會注入相關角色上下文，同世界角色才能互見朋友圈。",
        subTools: [
            { name: "列出世界卷宗", description: "列出所有世界卷宗，含成員名單、關係線（帶 relationId）與世界觀描述。操作前建議先看。", parameterSchema: LIST_CHARACTER_WORLDS_SCHEMA },
            { name: "建立世界卷宗", description: "新建一個世界卷宗（如：現代都市 / 仙俠界），初始為空，之後用「移動角色到世界」把角色放進去。", parameterSchema: CREATE_CHARACTER_WORLD_SCHEMA },
            { name: "重新命名世界卷宗", description: "修改某個世界卷宗的名字（預設世界不可改名）。", parameterSchema: RENAME_CHARACTER_WORLD_SCHEMA },
            { name: "更新世界描述", description: "寫入或修改某個世界卷宗的世界觀描述，會注入該世界所有角色的上下文。", parameterSchema: UPDATE_CHARACTER_WORLD_DESC_SCHEMA },
            { name: "刪除世界卷宗", description: "刪除某個世界卷宗（預設世界不可刪除），其成員自動並回預設世界。", parameterSchema: DELETE_CHARACTER_WORLD_SCHEMA },
            { name: "移動角色到世界", description: "把某個角色移入目標世界卷宗；角色會自動從原世界移出。", parameterSchema: MOVE_CHARACTER_TO_WORLD_SCHEMA },
            { name: "新增關係", description: "在同一世界的兩個角色之間拉一條關係線（如：A 是 B 的哥哥 / 宿敵 / 上司）。兩個角色必須已在同一世界。", parameterSchema: ADD_CHARACTER_RELATION_SCHEMA },
            { name: "刪除關係", description: "剪斷某條關係線，relationId 從「列出世界卷宗」獲取。", parameterSchema: DELETE_CHARACTER_RELATION_SCHEMA },
        ],
        usageGuide: CHARACTER_WORLD_PROMPT,
    },
    {
        id: "worldbook_pack",
        label: "世界書套件",
        description: "管理世界書及其詞條。一個世界書包含多個詞條，每個詞條可以是常駐或關鍵詞觸發。",
        subTools: [
            { name: "列出世界書", description: "不傳 name 時列出所有世界書；傳 name 時返回該世界書的詞條列表（含 uid）。", parameterSchema: LIST_WORLDBOOKS_SCHEMA },
            { name: "讀取詞條", description: "讀取某個詞條的完整內容。", parameterSchema: READ_WORLDBOOK_ENTRY_SCHEMA },
            { name: "建立詞條", description: "在世界書裡新建詞條。如果指定的世界書不存在會自動建立。content 推薦用 XML 標籤包裹增強結構性。", parameterSchema: CREATE_WORLDBOOK_ENTRY_SCHEMA },
            { name: "更新詞條", description: "修改詞條的某個欄位（key/content/comment/constant/position）。", parameterSchema: UPDATE_WORLDBOOK_ENTRY_SCHEMA },
            { name: "刪除詞條", description: "刪除世界書裡的某個詞條。", parameterSchema: DELETE_WORLDBOOK_ENTRY_SCHEMA },
        ],
        usageGuide: WORLDBOOK_PROMPT,
    },
    {
        id: "preset_pack",
        label: "預設套件",
        description: "管理 LLM 預設。預設分為劇情型(story)和通用型(general)；通用型基於內建預設克隆。每個預設包含多條 prompt，按順序拼接成系統提示詞。",
        subTools: [
            { name: "列出預設", description: "列出所有預設（含型別和是否內建）。", parameterSchema: LIST_PRESETS_SCHEMA },
            { name: "讀取預設", description: "讀取某預設的條目列表（含每條的 promptIndex/name/tag/role/content 摘要前 100 字）。不返回完整內容，全量條目可能有數十條，省 token。需要看某條詳情用「讀取預設條目」。", parameterSchema: READ_PRESET_SCHEMA },
            { name: "讀取預設條目", description: "讀取某預設中單條 prompt 的完整內容（按 promptIndex 定位）。", parameterSchema: READ_PRESET_PROMPT_SCHEMA },
            { name: "建立劇情預設", description: "建立空白劇情預設。劇情預設沒有內建模板，prompts 必須自己按 8 板塊順序填寫（主人格→標記位→劇情指導→文風→防崩→附加→輸出格式→COT）。", parameterSchema: CREATE_STORY_PRESET_SCHEMA },
            { name: "克隆內建預設", description: "基於系統內建的通用預設克隆一份新預設（含 70+ 條 prompt 覆蓋所有 app 模式）。克隆後通常用「更新預設條目」按需改 1-5 條。", parameterSchema: CLONE_BUILTIN_PRESET_SCHEMA },
            { name: "複製預設", description: "深複製使用者已有的某個預設做副本（保留所有條目+順序+tag）。適合「基於現有 XX 預設做個變體」場景，劇情/通用預設都能複製。", parameterSchema: DUPLICATE_PRESET_SCHEMA },
            { name: "新增預設條目", description: "向已有預設追加或插入一條 prompt，並同步 prompt_order。", parameterSchema: ADD_PRESET_PROMPT_SCHEMA },
            { name: "更新預設條目", description: "修改預設中某條 prompt 的單個欄位。", parameterSchema: UPDATE_PRESET_PROMPT_SCHEMA },
            { name: "更新預設資訊", description: "修改預設的 name 或 description。", parameterSchema: UPDATE_PRESET_INFO_SCHEMA },
        ],
        usageGuide: `${PRESET_PROMPT}\n\n=== 通用型預設（type=general）補充規則 ===\n${GENERAL_PRESET_PROMPT}`,
    },
    {
        id: "regex_pack",
        label: "正則套件",
        description: "管理正則規則組。每個組包含多條規則，每條規則定義查詢/替換模式和應用範圍。",
        subTools: [
            { name: "列出正則組", description: "列出所有正則組及其規則數量。", parameterSchema: LIST_REGEX_GROUPS_SCHEMA },
            { name: "讀取正則組", description: "讀取某組的所有規則（含 rule id）。", parameterSchema: READ_REGEX_GROUP_SCHEMA },
            { name: "建立正則組", description: "新建正則組並填入規則。", parameterSchema: CREATE_REGEX_GROUP_SCHEMA },
            { name: "新增正則規則", description: "向現有組追加一條規則。", parameterSchema: ADD_REGEX_RULE_SCHEMA },
            { name: "更新正則規則", description: "修改某規則的欄位（updates 裡傳部分欄位即可）。", parameterSchema: UPDATE_REGEX_RULE_SCHEMA },
        ],
        usageGuide: REGEX_PROMPT,
    },
    {
        id: "status_bar_pack",
        label: "線上聊天狀態列套件",
        description: "為**線上聊天**（單聊 + 群聊）配置自定義狀態列：寫一份輸出契約（AI 每輪吐什麼資料）+ 一段輸出渲染（怎麼把資料畫成卡片），直接寫入指定會話並啟用，使用者可在聊天資訊頁繼續手改。不適用於線下模式、劇情、通話、朋友圈——那些場景只能用 [狀態列] + 正則的老辦法。",
        subTools: [
            { name: "讀取線上狀態列", description: "讀取某會話當前的狀態列模式、契約、渲染與示例資料。改之前必讀。不傳會話名時用當前開啟的會話。", parameterSchema: READ_STATUS_BAR_SCHEMA },
            { name: "寫線上狀態列", description: "把契約 + 渲染 + 示例資料寫入指定會話並啟用（自動置為自定義模式）。契約必須含成對的 [狀態列]/[/狀態列] 且不能用 {{char}}，否則工具會拒絕。", parameterSchema: WRITE_STATUS_BAR_SCHEMA },
            { name: "預覽線上狀態列", description: "在對話裡彈窗預覽該會話已寫入的狀態列效果（用示例資料渲染），不離開聊天。", parameterSchema: PREVIEW_STATUS_BAR_SCHEMA },
        ],
        usageGuide: STATUS_BAR_PROMPT,
    },
    {
        id: "meeting_invite_pack",
        label: "邀請見面卡片套件",
        description: "讓小卷為全域性私聊製作邀請見面卡片：支援完整 HTML/CSS/JS、觸發契約、示例資料與真實沙盒預覽。儲存後所有私聊共用，使用者仍可在全域性聊天資訊裡繼續修改。",
        subTools: [
            { name: "讀取邀請見面卡片", description: "讀取當前全域性邀請見面卡片的模式、觸發契約、完整 HTML 渲染與示例資料。修改前必讀。", parameterSchema: READ_MEETING_INVITE_SCHEMA },
            { name: "寫邀請見面卡片", description: "寫入觸發契約 + 完整 HTML/CSS/JS + 示例資料並啟用。HTML 中必須保留可互動的同意/拒絕 data-meeting-action。", parameterSchema: WRITE_MEETING_INVITE_SCHEMA },
            { name: "預覽邀請見面卡片", description: "在小卷對話中彈窗執行已儲存的 HTML 邀請卡片，不離開當前頁面。", parameterSchema: PREVIEW_MEETING_INVITE_SCHEMA },
        ],
        usageGuide: MEETING_INVITE_PROMPT,
    },
    {
        id: "story_scheme_pack",
        label: "劇情方案套件",
        description: "管理**劇情 APP** 的「狀態列方案」與「小劇場方案」：方案儲存在公用倉庫（所有角色共享），每個角色可單獨選擇啟用哪一套（輸出契約 + HTML 渲染 + 示例資料）。狀態列內容進入下一輪上下文，小劇場預設僅展示。只覆蓋劇情 APP；線上聊天的狀態列用「線上聊天狀態列套件」。",
        subTools: [
            { name: "列出劇情方案", description: "列出公用倉庫裡的全部狀態列方案與小劇場方案（含方案名、該角色是否啟用、契約摘要）。修改前先看。不傳會話名時用當前開啟的劇情會話。", parameterSchema: LIST_STORY_SCHEMES_SCHEMA },
            { name: "讀取劇情方案", description: "讀取某方案的完整契約、渲染與示例資料。不傳方案名時讀當前啟用的方案。", parameterSchema: READ_STORY_SCHEME_SCHEMA },
            { name: "建立劇情方案", description: "在公用倉庫新建一套狀態列或小劇場方案（所有角色可用），預設為該角色立即啟用。契約必須含與類別對應的 <story_status>/<story_theater> 標籤，否則工具會拒絕。", parameterSchema: CREATE_STORY_SCHEME_SCHEMA },
            { name: "更新劇情方案", description: "修改公用倉庫裡某方案的名字/契約/渲染/示例（只傳要改的欄位；全形色共享，會影響所有啟用它的角色），或把它設為該角色當前啟用的方案。", parameterSchema: UPDATE_STORY_SCHEME_SCHEMA },
            { name: "刪除劇情方案", description: "從公用倉庫刪除某套方案；每個類別至少保留一個方案，最後一個不可刪；原本啟用它的角色會自動切換到剩餘首個方案。", parameterSchema: DELETE_STORY_SCHEME_SCHEMA },
        ],
        usageGuide: STORY_SCHEME_PROMPT,
    },
    {
        id: "widget_pack",
        label: "桌面元件套件",
        description: "建立 / 更新 / 預覽 / 擺放 DIY 桌面元件（自包含 HTML，沙箱渲染）。更新後桌面即時熱更新，適合小步迭代。",
        subTools: [
            { name: "列出元件目錄", description: "列出內建元件與 DIY 元件模板（含 templateId、尺寸、模式）。", parameterSchema: LIST_WIDGET_CATALOG_SCHEMA },
            { name: "檢視桌面佈局", description: "檢視某一頁 6x4 網格的佔用情況和該頁元件例項列表（含例項 id）。", parameterSchema: READ_DESKTOP_LAYOUT_SCHEMA },
            { name: "建立DIY元件", description: "用完整 HTML 新建 DIY 元件模板，預設自動擺上桌面空位。", parameterSchema: CREATE_DIY_WIDGET_SCHEMA },
            { name: "更新DIY元件", description: "修改 DIY 模板的名稱/尺寸/HTML；桌面上的例項即時熱更新。", parameterSchema: UPDATE_DIY_WIDGET_SCHEMA },
            { name: "預覽DIY元件", description: "在對話裡彈窗預覽某個 DIY 模板的當前效果，不離開聊天。", parameterSchema: PREVIEW_DIY_WIDGET_SCHEMA },
            { name: "擺放元件", description: "把 DIY 模板或內建元件擺上桌面；不傳行列時自動找空位。", parameterSchema: PLACE_WIDGET_SCHEMA },
            { name: "移除DIY元件", description: "把 DIY 例項移下桌面，或刪除 DIY 模板（連同其所有桌面例項）。", parameterSchema: REMOVE_DIY_WIDGET_SCHEMA },
        ],
        usageGuide: WIDGET_PROMPT,
    },
    {
        id: "mixology_pack",
        label: "獨家特調套件",
        description: "管理「獨家特調」App（調酒式角色扮演）的酒櫃材料與配方：12 類材料（角色卡/面具/序言/基底/風味/杯型/苦精/小票/外觀/尾調/濾網/機括）的建立修改、配方調變，以及機括調外部介面用的聯結器。與聊天系統的角色卡完全無關。寫程式碼類材料前必須先 讀取製作說明。",
        subTools: [
            { name: "列出酒櫃", description: "列出酒櫃材料與官方出廠件（含 id/種類/來源），不傳 kind 時附配方清單。", parameterSchema: MIX_LIST_CABINET_SCHEMA },
            { name: "讀取材料", description: "按 id 或名字讀取一件材料的完整欄位。匯入的他人角色卡正文封存，只回元資訊。", parameterSchema: MIX_READ_MATERIAL_SCHEMA },
            { name: "讀取製作說明", description: "獲取某類材料的完整製作規格（機制約束 + 質量要求 + 欄位對照）。新建小票/尾調/機括/帶畫布的角色卡之前必讀。", parameterSchema: MIX_READ_CRAFT_SPEC_SCHEMA },
            { name: "建立材料", description: "新建一件材料入櫃。欄位按 kind 取用（見各欄位說明），執行器會按類校驗並給出精確報錯。", parameterSchema: MIX_CREATE_MATERIAL_SCHEMA },
            { name: "更新材料", description: "增量修改一件自建材料（只傳要改的欄位）。官方件與匯入件不可改。", parameterSchema: MIX_UPDATE_MATERIAL_SCHEMA },
            { name: "儲存配方", description: "把酒櫃/官方材料按槽位配成一杯特調（可設生效條件），使用者在吧檯即可選它開局。", parameterSchema: MIX_SAVE_RECIPE_SCHEMA },
            { name: "列出聯結器", description: "列出使用者本機的聯結器（機括 mix.call 用的外部介面：名字/地址/金鑰是否已填）與可用預設。金鑰值不會返回。", parameterSchema: MIX_LIST_CONNECTORS_SCHEMA },
            { name: "建立聯結器", description: "替使用者建一個聯結器：傳 preset 一鍵生成（如 MiniMax 語音），或自己給 url/headers/body。金鑰留佔位，由使用者到酒櫃「聯結器」裡填。", parameterSchema: MIX_SAVE_CONNECTOR_SCHEMA },
            { name: "刪除聯結器", description: "按名字刪除一個聯結器。", parameterSchema: MIX_DELETE_CONNECTOR_SCHEMA },
        ],
        usageGuide: MIXOLOGY_PROMPT,
    },
];

// 導航是獨立工具（不在套件裡），直接暴露
export const MASCOT_NAVIGATE_TOOL: MascotSubTool = {
    name: "導航",
    description: "跳轉到手機裡指定頁面。subpage 僅在 page=settings 時生效。",
    parameterSchema: NAVIGATE_SCHEMA,
};

// ── 文本協議下的工具列表渲染 ─────────────────────────────

/** 緊湊工具列表（每輪都注入到 system prompt） */
export function buildMascotToolsListPrompt(): string {
    const lines: string[] = [];
    lines.push("===== 你的工具 =====");
    lines.push("以下工具按套件分組。需要使用某套件時，先呼叫 `展開[套件名]套件` 獲取詳細動作說明，再執行具體動作。");
    lines.push("");
    for (const pkg of MASCOT_TOOL_PACKAGES) {
        lines.push(`【${pkg.label}】${pkg.description}`);
    }
    // 導航工具不在套件裡，schema 直接在這裡展開（只一個工具，省得用 [獲取指令] 再載入）
    lines.push("【獨立工具】導航 — 跳轉到指定頁面，可直接呼叫。");
    lines.push("  引數：");
    lines.push("    · page (必填) — 頁面名。可選值：chat / characters / story / vnmode / moments / calendar / music / resources / settings");
    lines.push("    · subpage (可選) — 子頁面（僅 page=settings 時有效）。可選值：presets / worldbook / regex / api / voice / binding / data / identity");
    lines.push("  呼叫：[執行動作:導航({\"page\":\"chat\"})] 或 [執行動作:導航({\"page\":\"settings\",\"subpage\":\"presets\"})]");
    lines.push("");
    lines.push("===== 呼叫規則 =====");
    lines.push("· 展開套件：使用 [獲取指令:套件名] 格式，例如 [獲取指令:CSS樣式套件]");
    lines.push("· 執行動作：使用 [執行動作:動作名({\"引數\":\"值\"})] 格式，例如 [執行動作:讀取CSS({\"location\":\"chat_session\"})]");
    lines.push("· 同時展開的套件最多 2 個，超過會自動淘汰最舊的");
    lines.push("· 不需要工具時直接回覆文字，正常聊天");
    lines.push("· 重要：呼叫動作時，回覆文本里**不要複述**動作引數的內容（比如不要把 persona 完整文本再寫一遍），回覆只用一兩句話簡短說明你在做什麼");
    return lines.join("\n");
}

/** 套件展開後的詳細 schema（用於 [獲取指令] 響應） */
export function buildMascotPackageSchemaPrompt(packageLabel: string, protocol: "text" | "native" = "text"): string {
    const pkg = MASCOT_TOOL_PACKAGES.find(p => p.label === packageLabel || p.id === packageLabel);
    if (!pkg) return `（找不到套件：${packageLabel}）`;

    const lines: string[] = [];
    lines.push(`【${pkg.label}】動作詳解`);
    lines.push(pkg.description);
    lines.push("");
    for (const tool of pkg.subTools) {
        lines.push(`◆ ${tool.name}`);
        lines.push(`  說明：${tool.description}`);
        const params = (tool.parameterSchema as Record<string, unknown>).properties as Record<string, Record<string, unknown>> | undefined;
        const required = (tool.parameterSchema as Record<string, unknown>).required as string[] | undefined;
        if (params && Object.keys(params).length > 0) {
            lines.push(`  引數：`);
            for (const [paramName, paramDef] of Object.entries(params)) {
                const isRequired = required?.includes(paramName) ? "必填" : "可選";
                const enumStr = paramDef.enum ? `（列舉：${(paramDef.enum as unknown[]).join("/")}）` : "";
                lines.push(`    · ${paramName} (${paramDef.type}, ${isRequired})${enumStr} — ${paramDef.description || ""}`);
            }
        } else {
            lines.push(`  引數：無`);
        }
        // 文本協議下展示 [執行動作:...] 語法；原生協議下 LLM 已經能直接看 tool schema，不需要這一行
        if (protocol === "text") {
            lines.push(`  呼叫：[執行動作:${tool.name}(${formatExampleArgs(tool.parameterSchema)})]`);
        }
        lines.push("");
    }
    if (pkg.usageGuide) {
        lines.push("===== 寫作指南 =====");
        lines.push(pkg.usageGuide);
    }
    return lines.join("\n");
}

function formatExampleArgs(schema: Record<string, unknown>): string {
    const props = schema.properties as Record<string, Record<string, unknown>> | undefined;
    if (!props || Object.keys(props).length === 0) return "{}";
    const example: Record<string, unknown> = {};
    for (const [k, def] of Object.entries(props)) {
        if (def.enum && Array.isArray(def.enum)) example[k] = def.enum[0];
        else if (def.type === "string") example[k] = "...";
        else if (def.type === "number") example[k] = 0;
        else if (def.type === "boolean") example[k] = true;
        else if (def.type === "array") example[k] = [];
        else example[k] = null;
    }
    return JSON.stringify(example);
}

function numberOption(value: unknown, fallback: number): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
}


// ── 原生協議下的工具定義 ─────────────────────────────────

const MASCOT_NATIVE_TOOL_NAMES: Record<string, string> = {
    "導航": "mascot_navigate",
    "讀取CSS": "mascot_read_css",
    "覆寫CSS": "mascot_write_css",
    "清除CSS": "mascot_clear_css",
    "讀取線上狀態列": "mascot_read_status_bar",
    "寫線上狀態列": "mascot_write_status_bar",
    "預覽線上狀態列": "mascot_preview_status_bar",
    "讀取邀請見面卡片": "mascot_read_meeting_invite_card",
    "寫邀請見面卡片": "mascot_write_meeting_invite_card",
    "預覽邀請見面卡片": "mascot_preview_meeting_invite_card",
    "列出劇情方案": "mascot_list_story_schemes",
    "讀取劇情方案": "mascot_read_story_scheme",
    "建立劇情方案": "mascot_create_story_scheme",
    "更新劇情方案": "mascot_update_story_scheme",
    "刪除劇情方案": "mascot_delete_story_scheme",
    "生成影像素材": "mascot_generate_css_asset",
    "列出使用者圖片": "mascot_list_user_images",
    "匯入使用者圖片為素材": "mascot_import_user_image_asset",
    "去底透明": "mascot_remove_css_asset_background",
    "裁切素材": "mascot_crop_css_asset",
    "壓縮轉換素材": "mascot_convert_css_asset",
    "列出讀取素材": "mascot_read_css_asset",
    "上傳圖床": "mascot_upload_css_asset",
    "校準九宮格": "mascot_calibrate_nine_slice",
    "列出酒櫃": "mascot_mix_list_cabinet",
    "讀取材料": "mascot_mix_read_material",
    "讀取製作說明": "mascot_mix_read_craft_spec",
    "建立材料": "mascot_mix_create_material",
    "更新材料": "mascot_mix_update_material",
    "儲存配方": "mascot_mix_save_recipe",
    "列出聯結器": "mascot_mix_list_connectors",
    "建立聯結器": "mascot_mix_save_connector",
    "刪除聯結器": "mascot_mix_delete_connector",
    "生成九宮格CSS": "mascot_build_nine_slice_css",
    "讀取角色": "mascot_read_character",
    "建立角色": "mascot_create_character",
    "更新角色欄位": "mascot_update_character_field",
    "列出世界卷宗": "mascot_list_character_worlds",
    "建立世界卷宗": "mascot_create_character_world",
    "重新命名世界卷宗": "mascot_rename_character_world",
    "更新世界描述": "mascot_update_character_world_description",
    "刪除世界卷宗": "mascot_delete_character_world",
    "移動角色到世界": "mascot_move_character_to_world",
    "新增關係": "mascot_add_character_relation",
    "刪除關係": "mascot_delete_character_relation",
    "列出世界書": "mascot_list_worldbooks",
    "讀取詞條": "mascot_read_worldbook_entry",
    "建立詞條": "mascot_create_worldbook_entry",
    "更新詞條": "mascot_update_worldbook_entry",
    "刪除詞條": "mascot_delete_worldbook_entry",
    "列出預設": "mascot_list_presets",
    "讀取預設": "mascot_read_preset",
    "讀取預設條目": "mascot_read_preset_prompt",
    "建立劇情預設": "mascot_create_story_preset",
    "克隆內建預設": "mascot_clone_builtin_preset",
    "複製預設": "mascot_duplicate_preset",
    "新增預設條目": "mascot_add_preset_prompt",
    "更新預設條目": "mascot_update_preset_prompt",
    "更新預設資訊": "mascot_update_preset_info",
    "列出正則組": "mascot_list_regex_groups",
    "讀取正則組": "mascot_read_regex_group",
    "建立正則組": "mascot_create_regex_group",
    "新增正則規則": "mascot_add_regex_rule",
    "更新正則規則": "mascot_update_regex_rule",
    "列出元件目錄": "mascot_list_widget_catalog",
    "檢視桌面佈局": "mascot_read_desktop_layout",
    "建立DIY元件": "mascot_create_diy_widget",
    "更新DIY元件": "mascot_update_diy_widget",
    "預覽DIY元件": "mascot_preview_diy_widget",
    "擺放元件": "mascot_place_widget",
    "移除DIY元件": "mascot_remove_diy_widget",
};

const MASCOT_NATIVE_LOADER_NAMES: Record<string, string> = {
    css_pack: "mascot_load_css_pack",
    image_pack: "mascot_load_image_pack",
    character_pack: "mascot_load_character_pack",
    character_world_pack: "mascot_load_character_world_pack",
    worldbook_pack: "mascot_load_worldbook_pack",
    preset_pack: "mascot_load_preset_pack",
    regex_pack: "mascot_load_regex_pack",
    status_bar_pack: "mascot_load_status_bar_pack",
    meeting_invite_pack: "mascot_load_meeting_invite_pack",
    story_scheme_pack: "mascot_load_story_scheme_pack",
    widget_pack: "mascot_load_widget_pack",
    mixology_pack: "mascot_load_mixology_pack",
};

export function getMascotNativeToolName(displayName: string): string {
    const name = MASCOT_NATIVE_TOOL_NAMES[displayName];
    if (!name) throw new Error(`Missing mascot native tool alias: ${displayName}`);
    return name;
}

export function getMascotNativeLoaderName(packageId: string): string {
    const name = MASCOT_NATIVE_LOADER_NAMES[packageId];
    if (!name) throw new Error(`Missing mascot native loader alias: ${packageId}`);
    return name;
}

/** 根據已展開的套件 id，構建原生 LLM 工具定義列表 */
export function getMascotNativeToolDefinitions(expandedPackageIds: string[] = []): LlmToolDefinition[] {
    const defs: LlmToolDefinition[] = [];

    // 導航工具：始終暴露
    defs.push({
        name: getMascotNativeToolName(MASCOT_NAVIGATE_TOOL.name),
        description: MASCOT_NAVIGATE_TOOL.description,
        parameters: MASCOT_NAVIGATE_TOOL.parameterSchema,
    });

    // 每個套件先暴露一個 loader（除非已展開）
    const expanded = new Set(expandedPackageIds);
    for (const pkg of MASCOT_TOOL_PACKAGES) {
        if (expanded.has(pkg.id)) {
            // 已展開 → 暴露所有子工具
            for (const tool of pkg.subTools) {
                defs.push({
                    name: getMascotNativeToolName(tool.name),
                    description: tool.description,
                    parameters: tool.parameterSchema,
                });
            }
        } else {
            // 未展開 → 暴露 loader
            // 注：properties 故意帶一個無意義可選欄位，避免某些 provider（如 Gemini）把空 args 視為未初始化的 protobuf Struct 而拒絕。
            defs.push({
                name: getMascotNativeLoaderName(pkg.id),
                description: `展開「${pkg.label}」動作說明。${pkg.description}`,
                parameters: {
                    type: "object",
                    properties: {
                        reason: { type: "string", description: "可選：為什麼要展開這個套件" },
                    },
                    additionalProperties: false,
                },
            });
        }
    }
    return defs;
}

/** 原生工具名 → 中文工具名對映（用於將 LLM 呼叫轉回中文工具名執行） */
export function buildMascotNativeNameMap(): Map<string, string> {
    const map = new Map<string, string>();
    map.set(getMascotNativeToolName(MASCOT_NAVIGATE_TOOL.name), MASCOT_NAVIGATE_TOOL.name);
    for (const pkg of MASCOT_TOOL_PACKAGES) {
        map.set(getMascotNativeLoaderName(pkg.id), `_loader:${pkg.id}`);
        for (const tool of pkg.subTools) {
            map.set(getMascotNativeToolName(tool.name), tool.name);
        }
    }
    return map;
}

// ── 工具執行器 ────────────────────────────────────────

export type MascotToolContext = {
    pageContext: MascotPageContext;
    history?: CssAssetUserImageHistoryMessage[];
    /** 同一條使用者訊息觸發的整輪任務共享，用於保證每個角色只備份一次。 */
    characterBackupIds?: Set<string>;
};

/** 執行小卷工具呼叫 */
export async function executeMascotToolCall(call: ToolCall, ctx: MascotToolContext): Promise<ToolResult> {
    try {
        switch (call.name) {
            // ─── CSS ───
            case "讀取CSS": case "读取CSS": return await handleReadCss(call.args, ctx);
            case "覆寫CSS": case "覆写CSS": return await handleOverwriteCss(call.args, ctx);
            case "清除CSS": return await handleClearCss(call.args, ctx);
            // ─── 線上聊天狀態列 ───
            case "讀取線上狀態列": case "读取线上状态栏": return await handleReadStatusBar(call.args, ctx);
            case "寫線上狀態列": case "写线上状态栏": return await handleWriteStatusBar(call.args, ctx);
            case "預覽線上狀態列": case "预览线上状态栏": return await handlePreviewStatusBar(call.args, ctx);
            // ─── 全域性私聊邀請見面卡片 ───
            case "讀取邀請見面卡片": case "读取邀请见面卡片": return await handleReadMeetingInviteCard();
            case "寫邀請見面卡片": return await handleWriteMeetingInviteCard(call.args);
            case "預覽邀請見面卡片": case "预览邀请见面卡片": return await handlePreviewMeetingInviteCard();

            // ─── 劇情尾部方案（狀態列方案 / 小劇場方案）───
            case "列出劇情方案": return await handleListStorySchemes(call.args, ctx);
            case "讀取劇情方案": case "读取剧情方案": return await handleReadStoryScheme(call.args, ctx);
            case "建立劇情方案": case "创建剧情方案": return await handleCreateStoryScheme(call.args, ctx);
            case "更新劇情方案": return await handleUpdateStoryScheme(call.args, ctx);
            case "刪除劇情方案": return await handleDeleteStoryScheme(call.args, ctx);

            // ─── 影像處理 ───
            case "生成影像素材": return await handleGenerateCssAsset(call.args);
            case "列出使用者圖片": return await handleListUserImages(call.args, ctx);
            case "匯入使用者圖片為素材": return await handleImportUserImageAsAsset(call.args, ctx);
            case "去底透明": return await handleRemoveCssAssetBackground(call.args);
            case "裁切素材": return await handleCropCssAsset(call.args);
            case "壓縮轉換素材": return await handleConvertCssAsset(call.args);
            case "列出讀取素材": return await handleListOrReadCssAssets(call.args);
            case "上傳圖床": return await handleUploadCssAsset(call.args);
            case "校準九宮格": return await handleCalibrateNineSlice(call.args);
            case "生成九宮格CSS": return await handleBuildNineSliceCss(call.args);

            // ─── 角色 ───
            case "讀取角色": return await handleReadCharacter(call.args);
            case "建立角色": return await handleCreateCharacter(call.args);
            case "更新角色欄位": return await handleUpdateCharacterField(call.args, ctx);

            // ─── 角色世界（世界卷宗）───
            case "列出世界卷宗": return await handleListCharacterWorlds();
            case "建立世界卷宗": return await handleCreateCharacterWorld(call.args);
            case "重新命名世界卷宗": return await handleRenameCharacterWorld(call.args);
            case "更新世界描述": return await handleUpdateCharacterWorldDescription(call.args);
            case "刪除世界卷宗": return await handleDeleteCharacterWorld(call.args);
            case "移動角色到世界": return await handleMoveCharacterToWorld(call.args);
            case "新增關係": return await handleAddCharacterRelation(call.args);
            case "刪除關係": return await handleDeleteCharacterRelation(call.args);

            // ─── 世界書 ───
            case "列出世界書": return await handleListWorldbooks(call.args);
            case "讀取詞條": return await handleReadWorldbookEntry(call.args);
            case "建立詞條": return await handleCreateWorldbookEntry(call.args);
            case "更新詞條": return await handleUpdateWorldbookEntry(call.args);
            case "刪除詞條": return await handleDeleteWorldbookEntry(call.args);

            // ─── 預設 ───
            case "列出預設": return await handleListPresets();
            case "讀取預設": return await handleReadPreset(call.args);
            case "讀取預設條目": return await handleReadPresetPrompt(call.args);
            case "建立劇情預設": return await handleCreateStoryPreset(call.args);
            case "克隆內建預設": return await handleCloneBuiltinPreset(call.args);
            case "複製預設": return await handleDuplicatePreset(call.args);
            case "新增預設條目": return await handleAddPresetPrompt(call.args);
            case "更新預設條目": return await handleUpdatePresetPrompt(call.args);
            case "更新預設資訊": return await handleUpdatePresetInfo(call.args);

            // ─── 正則 ───
            case "列出正則組": return await handleListRegexGroups();
            case "讀取正則組": return await handleReadRegexGroup(call.args);
            case "建立正則組": return await handleCreateRegexGroup(call.args);
            case "新增正則規則": return await handleAddRegexRule(call.args);
            case "更新正則規則": return await handleUpdateRegexRule(call.args);

            // ─── 桌面元件 ───
            case "列出元件目錄": return await handleListWidgetCatalog();
            case "檢視桌面佈局": return await handleReadDesktopLayout(call.args);
            case "建立DIY元件": return await handleCreateDiyWidget(call.args);
            case "更新DIY元件": return await handleUpdateDiyWidget(call.args);
            case "預覽DIY元件": return await handlePreviewDiyWidget(call.args);
            case "擺放元件": return await handlePlaceWidget(call.args);
            case "移除DIY元件": return await handleRemoveDiyWidget(call.args);

            // ─── 獨家特調 ───
            case "列出酒櫃": case "讀取材料": case "讀取製作說明": case "建立材料": case "更新材料": case "儲存配方":
            case "列出聯結器": case "建立聯結器": case "刪除聯結器": {
                const mix = await import("./mixology/mascot-tools");
                switch (call.name) {
                    case "列出酒櫃": return mix.mixToolListCabinet(call.args);
                    case "讀取材料": return mix.mixToolReadMaterial(call.args);
                    case "讀取製作說明": return mix.mixToolReadCraftSpec(call.args);
                    case "建立材料": return mix.mixToolCreateMaterial(call.args);
                    case "更新材料": return mix.mixToolUpdateMaterial(call.args);
                    case "列出聯結器": return mix.mixToolListConnectors();
                    case "建立聯結器": return mix.mixToolSaveConnector(call.args);
                    case "刪除聯結器": return mix.mixToolDeleteConnector(call.args);
                    default: return mix.mixToolSaveRecipe(call.args);
                }
            }

            // ─── 導航 ───
            case "導航": return await handleNavigate(call.args);

            default:
                return { name: call.name, success: false, error: `未知工具：${call.name}` };
        }
    } catch (err) {
        return { name: call.name, success: false, error: (err as Error).message };
    }
}

// ── Image Asset Handlers ───────────────────────

async function handleGenerateCssAsset(args: Record<string, unknown>): Promise<ToolResult> {
    return createCssAssetFromGeneratedImage({
        description: typeof args.description === "string" ? args.description : "",
        kind: args.kind,
        label: typeof args.label === "string" ? args.label : undefined,
        characterId: typeof args.characterId === "string" ? args.characterId : undefined,
        useReferenceImage: args.useReferenceImage === true,
    });
}

async function handleListUserImages(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    return listUserUploadedImages({
        history: ctx.history,
        limit: typeof args.limit === "number" ? args.limit : undefined,
    });
}

async function handleImportUserImageAsAsset(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    return importUserImageAsCssAsset({
        history: ctx.history,
        sourceImageId: typeof args.sourceImageId === "string" ? args.sourceImageId : undefined,
        messageOffset: typeof args.messageOffset === "number" ? args.messageOffset : undefined,
        imageIndex: typeof args.imageIndex === "number" ? args.imageIndex : undefined,
        kind: args.kind,
        label: typeof args.label === "string" ? args.label : undefined,
    });
}

async function handleCropCssAsset(args: Record<string, unknown>): Promise<ToolResult> {
    return cropCssAsset({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        cropMode: args.cropMode === "auto_trim" ? "auto_trim" : "coordinates",
        unit: args.unit === "percent" ? "percent" : "pixel",
        x: typeof args.x === "number" ? args.x : undefined,
        y: typeof args.y === "number" ? args.y : undefined,
        width: typeof args.width === "number" ? args.width : undefined,
        height: typeof args.height === "number" ? args.height : undefined,
        padding: typeof args.padding === "number" ? args.padding : undefined,
        tolerance: typeof args.tolerance === "number" ? args.tolerance : undefined,
        outputWidth: typeof args.outputWidth === "number" ? args.outputWidth : undefined,
        outputHeight: typeof args.outputHeight === "number" ? args.outputHeight : undefined,
        label: typeof args.label === "string" ? args.label : undefined,
    });
}

async function handleRemoveCssAssetBackground(args: Record<string, unknown>): Promise<ToolResult> {
    return removeCssAssetBackground({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        tolerance: typeof args.tolerance === "number" ? args.tolerance : undefined,
        feather: typeof args.feather === "number" ? args.feather : undefined,
        backgroundColor: typeof args.backgroundColor === "string" ? args.backgroundColor : undefined,
        format: args.format === "webp" ? "webp" : "png",
        label: typeof args.label === "string" ? args.label : undefined,
    });
}

async function handleConvertCssAsset(args: Record<string, unknown>): Promise<ToolResult> {
    return convertCssAsset({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        format: args.format === "png" || args.format === "jpeg" || args.format === "webp" ? args.format : undefined,
        quality: typeof args.quality === "number" ? args.quality : undefined,
        maxWidth: typeof args.maxWidth === "number" ? args.maxWidth : undefined,
        maxHeight: typeof args.maxHeight === "number" ? args.maxHeight : undefined,
        label: typeof args.label === "string" ? args.label : undefined,
    });
}

async function handleListOrReadCssAssets(args: Record<string, unknown>): Promise<ToolResult> {
    return listOrReadCssAssets({
        assetId: typeof args.assetId === "string" ? args.assetId : undefined,
    });
}

async function handleCalibrateNineSlice(args: Record<string, unknown>): Promise<ToolResult> {
    return calibrateCssAssetNineSlice({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        selector: typeof args.selector === "string" ? args.selector : undefined,
    });
}

async function handleBuildNineSliceCss(args: Record<string, unknown>): Promise<ToolResult> {
    return buildCssAssetNineSliceCss({
        assetId: typeof args.assetId === "string" ? args.assetId : undefined,
        url: typeof args.url === "string" ? args.url : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined,
        sliceTop: typeof args.sliceTop === "number" ? args.sliceTop : undefined,
        sliceRight: typeof args.sliceRight === "number" ? args.sliceRight : undefined,
        sliceBottom: typeof args.sliceBottom === "number" ? args.sliceBottom : undefined,
        sliceLeft: typeof args.sliceLeft === "number" ? args.sliceLeft : undefined,
        displayTop: typeof args.displayTop === "number" ? args.displayTop : undefined,
        displayRight: typeof args.displayRight === "number" ? args.displayRight : undefined,
        displayBottom: typeof args.displayBottom === "number" ? args.displayBottom : undefined,
        displayLeft: typeof args.displayLeft === "number" ? args.displayLeft : undefined,
        paddingTop: typeof args.paddingTop === "number" ? args.paddingTop : undefined,
        paddingRight: typeof args.paddingRight === "number" ? args.paddingRight : undefined,
        paddingBottom: typeof args.paddingBottom === "number" ? args.paddingBottom : undefined,
        paddingLeft: typeof args.paddingLeft === "number" ? args.paddingLeft : undefined,
        minWidth: typeof args.minWidth === "number" ? args.minWidth : undefined,
        minHeight: typeof args.minHeight === "number" ? args.minHeight : undefined,
    });
}

async function handleUploadCssAsset(args: Record<string, unknown>): Promise<ToolResult> {
    return uploadCssAssetToImageHost({
        assetId: typeof args.assetId === "string" ? args.assetId : "",
        filename: typeof args.filename === "string" ? args.filename : undefined,
        expirationSeconds: typeof args.expirationSeconds === "number" ? args.expirationSeconds : undefined,
    });
}

// ── CSS Handlers ────────────────────────────────

const CSS_LOCATION_LABELS: Record<string, { label: string; storageKey?: string; needsSession?: "chat" | "story" }> = {
    chat_app: { label: "聊天應用 CSS", storageKey: "chat-app-custom-css" },
    chat_session: { label: "單獨聊天室 CSS", needsSession: "chat" },
    mascot_chat: { label: "AI助手聊天室 CSS" },
    story: { label: "劇情模式 CSS", needsSession: "story" },
    music: { label: "音樂 CSS", storageKey: "music-custom-css" },
    calendar: { label: "日曆 CSS", storageKey: "calendar-custom-css" },
};

async function handleListCssLocations(): Promise<ToolResult> {
    const { kvGet } = await import("./kv-db");
    const { getMascotSettingsSnapshot } = await import("./mascot-settings");
    const lines: string[] = [];
    for (const [key, info] of Object.entries(CSS_LOCATION_LABELS)) {
        let status = "—";
        if (key === "mascot_chat") {
            status = getMascotSettingsSnapshot().chatCustomCSS ? "已設定" : "空";
        } else if (info.storageKey) {
            const has = !!kvGet(info.storageKey);
            status = has ? "已設定" : "空";
        } else {
            status = "需在對應會話中檢視";
        }
        lines.push(`· ${key} — ${info.label}：${status}`);
    }
    return { name: "列出CSS位置", success: true, data: lines.join("\n") };
}

/** 根據使用者傳入的 sessionName 或當前頁面 context 解析出 chat session id。
 *  返回 { sessionId, displayName } 或 { error, choices } */
async function resolveChatSession(sessionName: string | undefined, ctx: MascotToolContext): Promise<
    | { sessionId: string; displayName: string }
    | { error: string; choices?: string[] }
> {
    const { loadChatSessions } = await import("./chat-storage");
    const { loadCharacters } = await import("./character-storage");
    const sessions = loadChatSessions();
    if (sessions.length === 0) return { error: "還沒有任何聊天會話，先和角色發起聊天再來改 CSS" };
    const chars = loadCharacters();
    const charNameById = new Map(chars.map((c) => [c.id, c.name || ""]));

    const buildDisplayName = (s: typeof sessions[number]): string => {
        if (s.isGroup) return s.groupName || "群聊";
        return s.alias || charNameById.get(s.contactId) || s.contactId;
    };

    if (sessionName) {
        const lowered = sessionName.toLowerCase();
        const matched = sessions.find((s) => {
            const display = buildDisplayName(s).toLowerCase();
            return display === lowered || display.includes(lowered);
        });
        if (matched) return { sessionId: matched.id, displayName: buildDisplayName(matched) };
        const choices = sessions.map((s) => buildDisplayName(s));
        return { error: `找不到匹配「${sessionName}」的聊天會話`, choices };
    }

    // 沒傳 sessionName：優先用當前頁面的 sessionId
    const ctxSessionId = ctx.pageContext.fields.sessionId;
    if (ctxSessionId) {
        const session = sessions.find((s) => s.id === ctxSessionId);
        if (session) return { sessionId: session.id, displayName: buildDisplayName(session) };
    }
    // 沒法定位 → 列出選項
    const choices = sessions.map((s) => buildDisplayName(s));
    return { error: "請用 sessionName 指定要操作哪個聊天會話", choices };
}

async function resolveStorySession(sessionName: string | undefined, ctx: MascotToolContext): Promise<
    | { sessionId: string; displayName: string }
    | { error: string; choices?: string[] }
> {
    const { loadStorySessions } = await import("./story-storage");
    const { loadCharacters } = await import("./character-storage");
    const sessions = loadStorySessions();
    if (sessions.length === 0) return { error: "還沒有任何劇情會話" };
    const chars = loadCharacters();
    const charNameById = new Map(chars.map((c) => [c.id, c.name || ""]));

    const buildDisplayName = (s: typeof sessions[number]): string => {
        return s.title || charNameById.get((s as Record<string, unknown>).characterId as string || "") || s.id;
    };

    if (sessionName) {
        const lowered = sessionName.toLowerCase();
        const matched = sessions.find((s) => buildDisplayName(s).toLowerCase().includes(lowered));
        if (matched) return { sessionId: matched.id, displayName: buildDisplayName(matched) };
        const choices = sessions.map((s) => buildDisplayName(s));
        return { error: `找不到匹配「${sessionName}」的劇情會話`, choices };
    }

    const ctxSessionId = ctx.pageContext.fields.storySessionId || ctx.pageContext.fields.sessionId;
    if (ctxSessionId) {
        const session = sessions.find((s) => s.id === ctxSessionId);
        if (session) return { sessionId: session.id, displayName: buildDisplayName(session) };
    }
    const choices = sessions.map((s) => buildDisplayName(s));
    return { error: "請用 sessionName 指定要操作哪個劇情會話", choices };
}

async function readCssAt(location: string, ctx: MascotToolContext, sessionName?: string): Promise<{ css: string; sessionId?: string; displayName?: string; note?: string; choices?: string[] }> {
    const { kvGet } = await import("./kv-db");
    if (location === "chat_app") return { css: kvGet("chat-app-custom-css") || "" };
    if (location === "mascot_chat") {
        const { getMascotSettingsSnapshot } = await import("./mascot-settings");
        const settings = getMascotSettingsSnapshot();
        return { css: settings.chatCustomCSS || "", displayName: settings.nickname || "AI助手" };
    }
    if (location === "music") return { css: kvGet("music-custom-css") || "" };
    if (location === "calendar") return { css: kvGet("calendar-custom-css") || "" };
    if (location === "chat_session") {
        const resolved = await resolveChatSession(sessionName, ctx);
        if ("error" in resolved) return { css: "", note: resolved.error, choices: resolved.choices };
        try {
            const { loadChatSessions } = await import("./chat-storage");
            const session = loadChatSessions().find((s) => s.id === resolved.sessionId);
            return { css: (session as Record<string, unknown>)?.customCSS as string || "", sessionId: resolved.sessionId, displayName: resolved.displayName };
        } catch { return { css: "", sessionId: resolved.sessionId, displayName: resolved.displayName }; }
    }
    if (location === "story") {
        const resolved = await resolveStorySession(sessionName, ctx);
        if ("error" in resolved) return { css: "", note: resolved.error, choices: resolved.choices };
        try {
            const { loadStorySessions } = await import("./story-storage");
            const session = loadStorySessions().find((s) => s.id === resolved.sessionId);
            return { css: (session as Record<string, unknown>)?.customCSS as string || "", sessionId: resolved.sessionId, displayName: resolved.displayName };
        } catch { return { css: "", sessionId: resolved.sessionId, displayName: resolved.displayName }; }
    }
    throw new Error(`未知 CSS 位置：${location}`);
}

async function handleReadCss(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const location = args.location as string;
    const sessionName = args.sessionName as string | undefined;
    if (!location) return await handleListCssLocations();
    if (!CSS_LOCATION_LABELS[location]) return { name: "讀取CSS", success: false, error: `未知位置：${location}` };

    // 對 chat_session / story：sessionName 未傳 + 當前頁面也沒開啟對應會話 → 改為"發現模式"，返回會話列表（成功狀態）
    if ((location === "chat_session" || location === "story") && !sessionName) {
        const ctxSessionId = location === "chat_session"
            ? ctx.pageContext.fields.sessionId
            : (ctx.pageContext.fields.storySessionId || ctx.pageContext.fields.sessionId);
        if (!ctxSessionId) {
            const resolved = location === "chat_session"
                ? await resolveChatSession(undefined, ctx)
                : await resolveStorySession(undefined, ctx);
            if ("error" in resolved && resolved.choices) {
                const parts = [
                    `位置：${location}（${CSS_LOCATION_LABELS[location].label}）`,
                    `當前沒指定會話，下面是所有可改的會話：`,
                    ...resolved.choices.map((c) => `· ${c}`),
                    "",
                    `請向使用者確認想改哪一個，然後用 sessionName 引數重新呼叫本工具讀取。`,
                ];
                return { name: "讀取CSS", success: true, data: parts.join("\n") };
            }
            if ("error" in resolved) {
                return { name: "讀取CSS", success: false, error: resolved.error };
            }
        }
    }

    const result = await readCssAt(location, ctx, sessionName);
    // 傳了 sessionName 但找不到匹配 → 真正的錯誤
    if (result.note && result.choices) {
        return {
            name: "讀取CSS",
            success: false,
            error: `${result.note}。可選會話：${result.choices.map((c) => `「${c}」`).join("、")}`,
        };
    }

    const cssExamples = await import("./css-examples");
    const refMap: Record<string, string> = {
        chat_app: cssExamples.CHAT_APP_CSS_EXAMPLE,
        chat_session: cssExamples.CHAT_SESSION_CSS_EXAMPLE,
        mascot_chat: cssExamples.CHAT_SESSION_CSS_EXAMPLE,
        story: cssExamples.STORY_CSS_EXAMPLE,
        music: cssExamples.MUSIC_CSS_EXAMPLE,
        calendar: cssExamples.CALENDAR_CSS_EXAMPLE,
    };
    const reference = refMap[location] || "";
    const parts: string[] = [];
    parts.push(`位置：${location}（${CSS_LOCATION_LABELS[location].label}）`);
    if (result.displayName) parts.push(`會話：${result.displayName}`);
    if (result.note) parts.push(`注意：${result.note}`);
    parts.push(`\n=== 當前 CSS ===\n${result.css || "(空)"}`);
    parts.push(`\n=== 可用選擇器和變數參考 ===\n${reference}`);
    return { name: "讀取CSS", success: true, data: parts.join("\n") };
}

async function writeCssAt(location: string, css: string, ctx: MascotToolContext, sessionName?: string): Promise<{ displayName?: string }> {
    const { kvSet, kvRemove } = await import("./kv-db");
    const trimmed = css.trim();
    if (location === "chat_app") {
        if (trimmed) kvSet("chat-app-custom-css", trimmed); else kvRemove("chat-app-custom-css");
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-app-css-updated"));
        return {};
    }
    if (location === "mascot_chat") {
        const { getMascotSettingsSnapshot, updateMascotSettings } = await import("./mascot-settings");
        updateMascotSettings({ chatCustomCSS: trimmed });
        return { displayName: getMascotSettingsSnapshot().nickname || "AI助手" };
    }
    if (location === "music") {
        if (trimmed) kvSet("music-custom-css", trimmed); else kvRemove("music-custom-css");
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("music-css-change", { detail: trimmed }));
        return {};
    }
    if (location === "calendar") {
        if (trimmed) kvSet("calendar-custom-css", trimmed); else kvRemove("calendar-custom-css");
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("calendar-css-updated", { detail: trimmed }));
        return {};
    }
    if (location === "chat_session") {
        const resolved = await resolveChatSession(sessionName, ctx);
        if ("error" in resolved) {
            const err = new Error(`${resolved.error}${resolved.choices ? `。可選會話：${resolved.choices.map((c) => `「${c}」`).join("、")}` : ""}`);
            throw err;
        }
        const { loadChatSessions, saveChatSessions } = await import("./chat-storage");
        const sessions = loadChatSessions();
        const idx = sessions.findIndex((s) => s.id === resolved.sessionId);
        if (idx < 0) throw new Error("找不到當前會話");
        (sessions[idx] as Record<string, unknown>).customCSS = trimmed;
        saveChatSessions(sessions);
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-session-css-updated", { detail: { sessionId: resolved.sessionId, css: trimmed } }));
        return { displayName: resolved.displayName };
    }
    if (location === "story") {
        const resolved = await resolveStorySession(sessionName, ctx);
        if ("error" in resolved) {
            const err = new Error(`${resolved.error}${resolved.choices ? `。可選會話：${resolved.choices.map((c) => `「${c}」`).join("、")}` : ""}`);
            throw err;
        }
        const { updateStorySession } = await import("./story-storage");
        updateStorySession(resolved.sessionId, { customCSS: trimmed });
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("story-session-css-updated", { detail: { sessionId: resolved.sessionId, css: trimmed } }));
        return { displayName: resolved.displayName };
    }
    throw new Error(`未知 CSS 位置：${location}`);
}


// ── 線上聊天狀態列 handlers ───────────────────────────
// 只覆蓋「線上聊天」（單聊 + 群聊）。線下模式、劇情、通話、朋友圈都不走這套機制，
// 那些場景仍然只能用 [狀態列] + 正則的老辦法。

async function statusBarSession(
    sessionName: string | undefined,
    ctx: MascotToolContext,
    toolName: string,
): Promise<{ err: ToolResult; ok?: undefined } | { ok: { sessionId: string; displayName: string }; err?: undefined }> {
    const resolved = await resolveChatSession(sessionName, ctx);
    if ("error" in resolved) {
        const hint = resolved.choices?.length ? `。可選：${resolved.choices.join("、")}` : "";
        return { err: { name: toolName, success: false, error: resolved.error + hint } as ToolResult };
    }
    return { ok: resolved };
}

async function handleReadStatusBar(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "讀取線上狀態列";
    const r = await statusBarSession(args.sessionName as string | undefined, ctx, NAME);
    if (r.err) return r.err;
    const { sessionId, displayName } = r.ok;
    const { getStatusRegionConfig, isCustomStatusRegionActive } = await import("./chat-status-region");
    const cfg = getStatusRegionConfig(sessionId);
    const active = isCustomStatusRegionActive(cfg);
    const lines = [
        `會話：${displayName}`,
        `當前模式：${cfg.mode === "custom" ? (active ? "自定義（已生效）" : "自定義（未生效：契約或渲染為空）") : cfg.mode === "off" ? "已關閉狀態區" : "原生狀態列"}`,
        "",
        "【當前契約】",
        cfg.contract.trim() || "（空）",
        "",
        "【當前渲染】",
        cfg.renderHtml.trim() || "（空）",
        "",
        "【當前示例資料】",
        cfg.previewRaw?.trim() || "（空，編輯彈窗會用內建樣例）",
    ];
    return { name: NAME, success: true, data: lines.join("\n") };
}

async function handleWriteStatusBar(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "寫線上狀態列";
    const contract = typeof args.contract === "string" ? args.contract.trim() : "";
    const renderHtml = typeof args.renderHtml === "string" ? args.renderHtml.trim() : "";
    const previewRaw = typeof args.previewRaw === "string" ? args.previewRaw.trim() : "";
    if (!contract) return { name: NAME, success: false, error: "contract 不能為空" };
    if (!renderHtml) return { name: NAME, success: false, error: "renderHtml 不能為空——契約與渲染缺一，自定義狀態列不會生效" };
    // 最常見也最致命的寫法錯誤：契約沒寫包裹要求，AI 會把欄位當普通訊息發出來
    if (!contract.includes("[狀態列]") || !contract.includes("[/狀態列]")) {
        return { name: NAME, success: false, error: "契約裡必須出現 [狀態列] 與 [/狀態列]：既要在【格式】裡給出成對標籤，也要用一句話要求 AI 把內容整塊包裹輸出。缺了這條，AI 會把狀態列欄位當成普通聊天訊息發出來。" };
    }
    if (contract.includes("{{char}}")) {
        return { name: NAME, success: false, error: "契約裡不能用 {{char}}：群聊的共享條目裡它會展開成全體成員名字的拼接（如「甲、乙、丙」）。改用第二人稱「你」。" };
    }
    const r = await statusBarSession(args.sessionName as string | undefined, ctx, NAME);
    if (r.err) return r.err;
    const { sessionId, displayName } = r.ok;
    const { saveStatusRegionConfig, STATUS_REGION_UPDATED_EVENT } = await import("./chat-status-region");
    saveStatusRegionConfig(sessionId, { mode: "custom", contract, renderHtml, previewRaw });
    // 廣播：聊天資訊頁開著時同步重新整理，使用者立刻能在輸入框裡看到並繼續手改
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(STATUS_REGION_UPDATED_EVENT, { detail: { sessionId } }));
    }
    return {
        name: NAME,
        success: true,
        data: `已寫入「${displayName}」的線上狀態列並啟用（契約 ${contract.length} 字元、渲染 ${renderHtml.length} 字元）。使用者可在 聊天資訊 → 自定義狀態列 裡看到並修改。注意：啟用後原生的好感度等狀態值會停止更新。`,
    };
}

async function handlePreviewStatusBar(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "預覽線上狀態列";
    const r = await statusBarSession(args.sessionName as string | undefined, ctx, NAME);
    if (r.err) return r.err;
    const { sessionId, displayName } = r.ok;
    const { getStatusRegionConfig } = await import("./chat-status-region");
    const cfg = getStatusRegionConfig(sessionId);
    if (!cfg.renderHtml.trim()) return { name: NAME, success: false, error: `「${displayName}」還沒有渲染程式碼，先用 寫線上狀態列 寫入` };
    const { requestStatusBarPreview } = await import("./mascot-events");
    const handled = requestStatusBarPreview({
        displayName,
        renderHtml: cfg.renderHtml,
        previewRaw: cfg.previewRaw || "",
    });
    if (!handled) return { name: NAME, success: false, error: "預覽彈窗當前不可用（桌寵介面未掛載）" };
    return { name: NAME, success: true, data: `已彈出「${displayName}」的狀態列預覽，使用者可直接檢視效果。` };
}


// ── 全域性私聊邀請見面卡片 handlers ────────────────────

async function handleReadMeetingInviteCard(): Promise<ToolResult> {
    const NAME = "讀取邀請見面卡片";
    const { loadChatAppSettings, resolveMeetingInviteCardConfig } = await import("./chat-storage");
    const cfg = resolveMeetingInviteCardConfig(loadChatAppSettings());
    return {
        name: NAME,
        success: true,
        data: [
            `當前模式：${cfg.mode === "custom" ? "自定義 HTML（已啟用）" : "Float 預設卡片"}`,
            "",
            "【當前觸發契約】",
            cfg.contract.trim() || "（空）",
            "",
            "【當前 HTML 渲染】",
            cfg.renderHtml.trim() || "（空）",
            "",
            "【當前示例資料】",
            cfg.previewRaw.trim() || "（空）",
        ].join("\n"),
    };
}

async function handleWriteMeetingInviteCard(args: Record<string, unknown>): Promise<ToolResult> {
    const NAME = "寫邀請見面卡片";
    const contract = typeof args.contract === "string" ? args.contract.trim() : "";
    const renderHtml = typeof args.renderHtml === "string" ? args.renderHtml.trim() : "";
    const previewRaw = typeof args.previewRaw === "string" ? args.previewRaw.trim() : "";
    if (!contract) return { name: NAME, success: false, error: "contract 不能為空" };
    if (!renderHtml) return { name: NAME, success: false, error: "renderHtml 不能為空；邀請卡片支援並需要完整 HTML/CSS/JS" };
    if (!previewRaw) return { name: NAME, success: false, error: "previewRaw 不能為空，否則無法確認卡片渲染效果" };
    if (!/data-meeting-action\s*=\s*["']accept["']/i.test(renderHtml)
        || !/data-meeting-action\s*=\s*["']decline["']/i.test(renderHtml)) {
        return { name: NAME, success: false, error: "HTML 必須同時包含 data-meeting-action=\"accept\" 與 data-meeting-action=\"decline\"，否則同意/拒絕按鈕無法執行" };
    }
    const { loadChatAppSettings, saveChatAppSettings } = await import("./chat-storage");
    saveChatAppSettings({
        ...loadChatAppSettings(),
        meetingInviteCard: { mode: "custom", contract, renderHtml, previewRaw },
    });
    return {
        name: NAME,
        success: true,
        data: `已儲存並啟用全域性私聊邀請見面卡片（契約 ${contract.length} 字元、HTML 渲染 ${renderHtml.length} 字元）。可在“聊天 → 我的 → 全域性聊天資訊 → 邀請見面卡片 CSS 樣式”繼續修改。`,
    };
}

async function handlePreviewMeetingInviteCard(): Promise<ToolResult> {
    const NAME = "預覽邀請見面卡片";
    const { loadChatAppSettings, resolveMeetingInviteCardConfig } = await import("./chat-storage");
    const cfg = resolveMeetingInviteCardConfig(loadChatAppSettings());
    if (!cfg.renderHtml.trim()) return { name: NAME, success: false, error: "當前沒有邀請卡片 HTML，請先用 寫邀請見面卡片 寫入" };
    const { requestMeetingInvitePreview } = await import("./mascot-events");
    const handled = requestMeetingInvitePreview({
        displayName: cfg.mode === "custom" ? "當前自定義方案" : "Float 預設方案",
        renderHtml: cfg.renderHtml,
        previewRaw: cfg.previewRaw,
    });
    if (!handled) return { name: NAME, success: false, error: "預覽彈窗當前不可用（桌寵介面未掛載）" };
    return { name: NAME, success: true, data: "已彈出邀請見面卡片 HTML 預覽，示例按鈕僅展示樣式，不會建立真實劇情。" };
}


// ── 劇情尾部方案 handlers ──────────────────────────────
// 劇情 APP 的「狀態列方案」與「小劇場方案」：每角色多套、可切換啟用。
// 狀態列輸出進下一輪上下文；小劇場預設僅展示（靠"不進上下文標籤"剔除）。

const STORY_SCHEME_TAG: Record<"status" | "theater", string> = {
    status: "<story_status>",
    theater: "<story_theater>",
};

const STORY_SCHEME_KIND_LABEL: Record<"status" | "theater", string> = {
    status: "狀態列方案",
    theater: "小劇場方案",
};

type StorySchemeTarget = {
    sessionId: string;
    displayName: string;
    settings: StoryCharacterSettings;
    repo: import("./story-storage").StorySchemeRepository;
    schemes: StoryTailScheme[];
    activeId: string;
};

async function storySchemeTarget(
    args: Record<string, unknown>,
    ctx: MascotToolContext,
    toolName: string,
): Promise<{ err: ToolResult; ok?: undefined } | { ok: StorySchemeTarget; err?: undefined }> {
    const kind = parseStorySchemeKind(args.kind);
    if (!kind) return { err: { name: toolName, success: false, error: "kind 必須是 status（狀態列）或 theater（小劇場）" } as ToolResult };
    const resolved = await resolveStorySession(args.sessionName as string | undefined, ctx);
    if ("error" in resolved) {
        const hint = resolved.choices?.length ? `。可選：${resolved.choices.join("、")}` : "";
        return { err: { name: toolName, success: false, error: resolved.error + hint } as ToolResult };
    }
    // 方案定義統一存於公用倉庫（所有角色共享）；會話設定裡只保留“啟用哪一個”
    const { loadStorySessions, loadStorySchemeRepository, STORY_DEFAULT_STATUS_SCHEME, STORY_DEFAULT_THEATER_SCHEME } = await import("./story-storage");
    const session = loadStorySessions().find((item) => item.id === resolved.sessionId);
    if (!session) return { err: { name: toolName, success: false, error: "找不到該劇情會話" } as ToolResult };
    const settings = session.settings || {};
    const repo = loadStorySchemeRepository();
    const schemes = kind === "status" ? repo.statusSchemes : repo.theaterSchemes;
    const activeId = (kind === "status" ? settings.activeStatusSchemeId : settings.activeTheaterSchemeId)
        || (kind === "status" ? STORY_DEFAULT_STATUS_SCHEME.id : STORY_DEFAULT_THEATER_SCHEME.id);
    return { ok: { sessionId: resolved.sessionId, displayName: resolved.displayName, settings, repo, schemes, activeId } };
}

function parseStorySchemeKind(value: unknown): "status" | "theater" | null {
    return value === "status" || value === "theater" ? value : null;
}

/** 內建方案可能沒存 renderHtml：讀取時如實展示為空（劇情頁渲染時對內建 id 會自動回退預設畫布）。 */
function storySchemeRenderHtml(scheme: StoryTailScheme): string {
    if (scheme.renderHtml?.trim()) return scheme.renderHtml;
    return "";
}

/** 儲存公用方案倉庫；activateId 存在時同時把該角色的啟用選擇切過去。 */
async function persistStorySchemeRepo(
    sessionId: string,
    repo: import("./story-storage").StorySchemeRepository,
    kind: "status" | "theater",
    activateId: string | undefined,
    settings: StoryCharacterSettings | undefined,
): Promise<void> {
    const { saveStorySchemeRepository, updateStorySession } = await import("./story-storage");
    if (activateId && settings) {
        updateStorySession(sessionId, {
            settings: {
                ...settings,
                ...(kind === "status" ? { activeStatusSchemeId: activateId } : { activeTheaterSchemeId: activateId }),
            },
        });
    }
    // 儲存倉庫會派發 story-scheme-repo-updated；會話設定變化單獨廣播
    saveStorySchemeRepository(repo);
    if (activateId && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("story-session-settings-updated", { detail: { sessionId } }));
    }
}

function findStorySchemeByName(schemes: StoryTailScheme[], name: string | undefined, activeId: string): StoryTailScheme | null {
    if (!name?.trim()) return schemes.find((item) => item.id === activeId) || schemes[0] || null;
    const trimmed = name.trim();
    return schemes.find((item) => item.name === trimmed)
        || schemes.find((item) => item.name.toLowerCase() === trimmed.toLowerCase())
        || null;
}

async function handleListStorySchemes(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "列出劇情方案";
    const resolved = await resolveStorySession(args.sessionName as string | undefined, ctx);
    if ("error" in resolved) {
        const hint = resolved.choices?.length ? `。可選：${resolved.choices.join("、")}` : "";
        return { name: NAME, success: false, error: resolved.error + hint };
    }
    const { loadStorySessions, loadStorySchemeRepository, STORY_DEFAULT_STATUS_SCHEME, STORY_DEFAULT_THEATER_SCHEME } = await import("./story-storage");
    const session = loadStorySessions().find((item) => item.id === resolved.sessionId);
    if (!session) return { name: NAME, success: false, error: "找不到該劇情會話" };
    const settings = session.settings || {};
    const repo = loadStorySchemeRepository();
    const activeStatusId = settings.activeStatusSchemeId || STORY_DEFAULT_STATUS_SCHEME.id;
    const activeTheaterId = settings.activeTheaterSchemeId || STORY_DEFAULT_THEATER_SCHEME.id;
    const fmt = (list: StoryTailScheme[], activeId: string) => list.map((item) => {
        const mark = item.id === activeId ? "★啟用" : "  ";
        const summary = item.prompt.replace(/\s+/g, " ").trim().slice(0, 50);
        return `${mark} ${item.name} — ${summary}${item.prompt.replace(/\s+/g, " ").trim().length > 50 ? "…" : ""}`;
    });
    const lines = [
        `劇情會話：${resolved.displayName}`,
        "",
        `【狀態列方案】（內容進入下一輪上下文）`,
        ...fmt(repo.statusSchemes, activeStatusId),
        "",
        `【小劇場方案】（預設僅展示、不進上下文）`,
        ...fmt(repo.theaterSchemes, activeTheaterId),
        "",
        "提示：★ 是該角色當前啟用的方案；全部方案儲存在公用倉庫、所有角色共享。看全文用 讀取劇情方案；改內容用 更新劇情方案；換啟用也用 更新劇情方案（activate=true）。",
    ];
    return { name: NAME, success: true, data: lines.join("\n") };
}

async function handleReadStoryScheme(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "讀取劇情方案";
    const r = await storySchemeTarget(args, ctx, NAME);
    if (r.err) return r.err;
    const kind = parseStorySchemeKind(args.kind)!;
    const scheme = findStorySchemeByName(r.ok.schemes, args.schemeName as string | undefined, r.ok.activeId);
    if (!scheme) {
        return { name: NAME, success: false, error: `找不到方案「${args.schemeName}」。可先用 列出劇情方案 檢視現有方案名。` };
    }
    const lines = [
        `劇情會話：${r.ok.displayName}`,
        `類別：${STORY_SCHEME_KIND_LABEL[kind]}${scheme.id === r.ok.activeId ? "（當前啟用）" : ""}`,
        `方案名：${scheme.name}`,
        "",
        "【輸出契約】",
        scheme.prompt.trim() || "（空）",
        "",
        "【輸出渲染】",
        storySchemeRenderHtml(scheme) || "（空）",
        "",
        "【示例資料】",
        scheme.preview?.trim() || "（空）",
    ];
    return { name: NAME, success: true, data: lines.join("\n") };
}

async function handleCreateStoryScheme(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "建立劇情方案";
    const kind = parseStorySchemeKind(args.kind);
    if (!kind) return { name: NAME, success: false, error: "kind 必須是 status（狀態列）或 theater（小劇場）" };
    const name = typeof args.name === "string" ? args.name.trim() : "";
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    const renderHtml = typeof args.renderHtml === "string" ? args.renderHtml.trim() : "";
    const preview = typeof args.preview === "string" ? args.preview.trim() : "";
    if (!name) return { name: NAME, success: false, error: "name 不能為空" };
    if (!prompt) return { name: NAME, success: false, error: "prompt 不能為空" };
    if (!renderHtml) return { name: NAME, success: false, error: "renderHtml 不能為空——契約與渲染缺一，方案畫不出卡片" };
    if (!preview) return { name: NAME, success: false, error: "preview 不能為空——沒有示例資料，使用者在設定頁預覽會一片空白" };
    const tag = STORY_SCHEME_TAG[kind];
    if (!prompt.includes(tag) || !prompt.includes(tag.replace("<", "</"))) {
        return { name: NAME, success: false, error: `契約裡必須出現成對的 ${tag} 與 ${tag.replace("<", "</")}：既要在契約裡畫出標籤，也要明確要求 AI 把內容用這對標籤包裹輸出。缺了標籤劇情解析不到塊，方案等於沒生效。` };
    }
    const r = await storySchemeTarget(args, ctx, NAME);
    if (r.err) return r.err;
    const { repo, schemes } = r.ok;
    if (schemes.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        return { name: NAME, success: false, error: `已存在同名方案「${name}」。想改內容請用 更新劇情方案；想另建一套請換個名字。` };
    }
    const id = `${kind === "status" ? "story_status" : "story_theater"}-${Date.now()}`;
    const scheme: StoryTailScheme = { id, name, prompt, renderHtml, preview };
    // 方案存入公用倉庫（所有角色共享）；activate 只改這一個角色的啟用選擇
    if (kind === "status") repo.statusSchemes = [...repo.statusSchemes, scheme];
    else repo.theaterSchemes = [...repo.theaterSchemes, scheme];
    const activate = args.activate !== false;
    await persistStorySchemeRepo(r.ok.sessionId, repo, kind, activate ? id : undefined, r.ok.settings);
    return {
        name: NAME,
        success: true,
        data: `已在公用倉庫建立${STORY_SCHEME_KIND_LABEL[kind]}「${name}」（所有角色可用），併為「${r.ok.displayName}」${activate ? "啟用" : "儲存（未啟用）"}。使用者可在 劇情 → 右上角設定 → 劇情尾部 裡看到並繼續手改。`,
    };
}

async function handleUpdateStoryScheme(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "更新劇情方案";
    const kind = parseStorySchemeKind(args.kind);
    if (!kind) return { name: NAME, success: false, error: "kind 必須是 status（狀態列）或 theater（小劇場）" };
    const r = await storySchemeTarget(args, ctx, NAME);
    if (r.err) return r.err;
    const { settings, repo, schemes, activeId } = r.ok;
    const target = findStorySchemeByName(schemes, args.schemeName as string | undefined, activeId);
    if (!target) {
        return { name: NAME, success: false, error: `找不到方案「${args.schemeName || ""}」。可先用 列出劇情方案 檢視現有方案名。` };
    }
    const updates: Partial<StoryTailScheme> = {};
    const newName = typeof args.name === "string" ? args.name.trim() : "";
    if (newName && newName !== target.name) {
        if (schemes.some((item) => item.id !== target.id && item.name.toLowerCase() === newName.toLowerCase())) {
            return { name: NAME, success: false, error: `已存在同名方案「${newName}」，改名會撞名。` };
        }
        updates.name = newName;
    }
    if (typeof args.prompt === "string" && args.prompt.trim()) {
        const tag = STORY_SCHEME_TAG[kind];
        if (!args.prompt.includes(tag) || !args.prompt.includes(tag.replace("<", "</"))) {
            return { name: NAME, success: false, error: `新契約裡必須出現成對的 ${tag} 與 ${tag.replace("<", "</")}，否則劇情解析不到塊。` };
        }
        updates.prompt = args.prompt.trim();
    }
    if (typeof args.renderHtml === "string" && args.renderHtml.trim()) updates.renderHtml = args.renderHtml.trim();
    if (typeof args.preview === "string" && args.preview.trim()) updates.preview = args.preview.trim();
    if (!updates.name && !updates.prompt && !updates.renderHtml && !updates.preview && args.activate === undefined) {
        return { name: NAME, success: false, error: "沒有要改的欄位：至少傳 name/prompt/renderHtml/preview 之一，或傳 activate 切換啟用。" };
    }
    const nextSchemes = schemes.map((item) => item.id === target.id ? { ...item, ...updates } : item);
    if (kind === "status") repo.statusSchemes = nextSchemes;
    else repo.theaterSchemes = nextSchemes;
    const activate = args.activate === true || (updates.prompt || updates.renderHtml || updates.preview) && target.id === activeId;
    await persistStorySchemeRepo(r.ok.sessionId, repo, kind, activate ? target.id : undefined, settings);
    const changed = Object.keys(updates).join("、") || "無欄位改動";
    return {
        name: NAME,
        success: true,
        data: `已更新公用倉庫裡的${STORY_SCHEME_KIND_LABEL[kind]}「${target.name}」（改動：${changed}${activate ? `；已為「${r.ok.displayName}」設為啟用方案` : ""}）。方案為所有角色共享，其他啟用該方案的角色會一併生效。`,
    };
}

async function handleDeleteStoryScheme(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const NAME = "刪除劇情方案";
    const kind = parseStorySchemeKind(args.kind);
    if (!kind) return { name: NAME, success: false, error: "kind 必須是 status（狀態列）或 theater（小劇場）" };
    const r = await storySchemeTarget(args, ctx, NAME);
    if (r.err) return r.err;
    const { repo, schemes, activeId } = r.ok;
    if (schemes.length <= 1) {
        return { name: NAME, success: false, error: `公用倉庫裡每個類別至少要保留一個方案；當前只有 1 個${STORY_SCHEME_KIND_LABEL[kind]}，不能刪。` };
    }
    const target = findStorySchemeByName(schemes, args.schemeName as string | undefined, activeId);
    if (!target) {
        return { name: NAME, success: false, error: `找不到方案「${args.schemeName || ""}」。可先用 列出劇情方案 檢視現有方案名。` };
    }
    const nextSchemes = schemes.filter((item) => item.id !== target.id);
    if (kind === "status") repo.statusSchemes = nextSchemes;
    else repo.theaterSchemes = nextSchemes;
    const nextActiveId = nextSchemes[0].id;
    // 公用方案被刪後，所有還選著它的角色都回落到剩餘首個方案
    const { loadStorySessions, updateStorySession } = await import("./story-storage");
    for (const session of loadStorySessions()) {
        const currentId = kind === "status" ? session.settings?.activeStatusSchemeId : session.settings?.activeTheaterSchemeId;
        if (currentId !== target.id) continue;
        updateStorySession(session.id, {
            settings: {
                ...session.settings,
                ...(kind === "status" ? { activeStatusSchemeId: nextActiveId } : { activeTheaterSchemeId: nextActiveId }),
            },
        });
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("story-session-settings-updated", { detail: { sessionId: session.id } }));
        }
    }
    await persistStorySchemeRepo(r.ok.sessionId, repo, kind, undefined, undefined);
    return {
        name: NAME,
        success: true,
        data: `已從公用倉庫刪除${STORY_SCHEME_KIND_LABEL[kind]}「${target.name}」；所有角色共享該倉庫，原本啟用它的角色已自動切換為「${nextSchemes[0].name}」。`,
    };
}

async function handleOverwriteCss(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const location = args.location as string;
    const css = args.css as string;
    const sessionName = args.sessionName as string | undefined;
    if (!location || !CSS_LOCATION_LABELS[location]) return { name: "覆寫CSS", success: false, error: `未知位置：${location}` };
    const result = await writeCssAt(location, css, ctx, sessionName);
    return { name: "覆寫CSS", success: true, data: `已覆寫 ${location}${result.displayName ? `（${result.displayName}）` : ""} 的 CSS，共 ${css.length} 字元` };
}

async function handleClearCss(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const location = args.location as string;
    const sessionName = args.sessionName as string | undefined;
    if (!location || !CSS_LOCATION_LABELS[location]) return { name: "清除CSS", success: false, error: `未知位置：${location}` };
    const result = await writeCssAt(location, "", ctx, sessionName);
    return { name: "清除CSS", success: true, data: `已清除 ${location}${result.displayName ? `（${result.displayName}）` : ""} 的 CSS` };
}

// ── Character Handlers ──────────────────────────

async function handleReadCharacter(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadCharacters } = await import("./character-storage");
    const chars = loadCharacters();
    const name = args.name as string | undefined;
    if (!name) {
        if (chars.length === 0) return { name: "讀取角色", success: true, data: "（沒有角色）" };
        const lines = chars.map((c) => `· ${c.name || "(未命名)"} [id: ${c.id}]`);
        return { name: "讀取角色", success: true, data: `共 ${chars.length} 個角色：\n${lines.join("\n")}` };
    }
    const char = chars.find((c) => c.name === name);
    if (!char) return { name: "讀取角色", success: false, error: `找不到角色：${name}` };
    const parts: string[] = [];
    parts.push(`id: ${char.id}`);
    parts.push(`name: ${char.name || ""}`);
    parts.push(`personality: ${char.personality || ""}`);
    parts.push(`briefPersona: ${char.briefPersona || "（未設定）"}`);
    parts.push(`persona:\n${char.persona || ""}`);
    return { name: "讀取角色", success: true, data: parts.join("\n") };
}

async function handleCreateCharacter(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadCharacters, saveCharacters } = await import("./character-storage");
    const chars = loadCharacters();
    if (chars.find((c) => c.name === args.name)) return { name: "建立角色", success: false, error: "已存在同名角色" };
    const now = new Date().toISOString();
    const briefPersona = typeof args.briefPersona === "string" ? args.briefPersona.trim() : "";
    const newChar = {
        id: `char_${Date.now()}`,
        name: args.name as string,
        avatar: null,
        persona: args.persona as string,
        personality: args.personality as string,
        briefPersona: briefPersona || undefined,
        briefPersonaUpdatedAt: briefPersona ? now : undefined,
        createdAt: now,
        updatedAt: now,
    };
    chars.push(newChar as typeof chars[number]);
    saveCharacters(chars);
    return { name: "建立角色", success: true, data: `已建立角色 ${newChar.name} (${newChar.id})${briefPersona ? "，含簡量人設" : ""}` };
}

async function handleUpdateCharacterField(args: Record<string, unknown>, ctx: MascotToolContext): Promise<ToolResult> {
    const { loadCharacters, saveCharacters } = await import("./character-storage");
    const { backupCharacterVersion, getCharacterCurrentVersion } = await import("./character-version-storage");
    const chars = loadCharacters();
    const idx = chars.findIndex((c) => c.name === args.name);
    if (idx < 0) return { name: "更新角色欄位", success: false, error: `找不到角色：${args.name}` };
    const field = args.field as string;
    const value = args.value as string;
    const now = new Date().toISOString();
    const char = { ...chars[idx] } as Record<string, unknown>;
    if (field === "name" || field === "persona" || field === "personality") {
        char[field] = value;
    } else if (field === "briefPersona") {
        char.briefPersona = value;
        char.briefPersonaUpdatedAt = now;
    } else {
        return { name: "更新角色欄位", success: false, error: `不支援的欄位：${field}` };
    }
    // 一條使用者訊息觸發的整輪小卷任務中，同一角色只在第一次寫入前備份。
    const backupIds = ctx.characterBackupIds ?? (ctx.characterBackupIds = new Set<string>());
    const didBackup = !backupIds.has(chars[idx].id);
    const nextVersion = didBackup
        ? backupCharacterVersion(chars[idx], "mascot", "小卷本次任務修改前自動備份")
        : getCharacterCurrentVersion(chars[idx].id);
    backupIds.add(chars[idx].id);

    char.updatedAt = now;
    chars[idx] = char as typeof chars[number];
    saveCharacters(chars);
    return {
        name: "更新角色欄位",
        success: true,
        data: `${didBackup ? "已為本次任務自動備份舊卡，並" : "本次任務已備份，繼續"}更新 ${args.name} 的 ${field}；當前版本 V${nextVersion}`,
    };
}

// ── Worldbook Handlers ──────────────────────────

async function handleListWorldbooks(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks } = await import("./settings-storage");
    const books = loadWorldBooks();
    const name = args.name as string | undefined;
    if (!name) {
        if (books.length === 0) return { name: "列出世界書", success: true, data: "（沒有世界書）" };
        const lines = books.map((b) => `· ${b.name}（${b.entries?.length || 0} 條詞條）`);
        return { name: "列出世界書", success: true, data: `共 ${books.length} 個世界書：\n${lines.join("\n")}` };
    }
    const book = books.find((b) => b.name === name);
    if (!book) return { name: "列出世界書", success: false, error: `找不到世界書：${name}` };
    if (!book.entries || book.entries.length === 0) return { name: "列出世界書", success: true, data: `世界書 ${name} 暫無詞條` };
    const lines = book.entries.map((e) => `· [${e.uid}] ${e.comment || "(無備註)"} — keys: ${e.key || "(無)"} ${e.constant ? "[常駐]" : ""} ${e.position === 0 ? "(前置)" : "(後置)"}`);
    return { name: "列出世界書", success: true, data: `世界書 ${name} 共 ${book.entries.length} 條詞條：\n${lines.join("\n")}` };
}

async function handleReadWorldbookEntry(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks } = await import("./settings-storage");
    const books = loadWorldBooks();
    const book = books.find((b) => b.name === args.worldbook);
    if (!book) return { name: "讀取詞條", success: false, error: `找不到世界書：${args.worldbook}` };
    const entry = book.entries?.find((e) => e.comment === args.entryComment || e.uid === args.entryComment);
    if (!entry) return { name: "讀取詞條", success: false, error: `找不到詞條：${args.entryComment}` };
    const parts: string[] = [];
    parts.push(`uid: ${entry.uid}`);
    parts.push(`comment: ${entry.comment || ""}`);
    parts.push(`key: ${entry.key || ""}`);
    parts.push(`constant: ${entry.constant}`);
    parts.push(`position: ${entry.position}`);
    parts.push(`content:\n${entry.content || ""}`);
    return { name: "讀取詞條", success: true, data: parts.join("\n") };
}

async function handleCreateWorldbookEntry(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks, saveWorldBooks, createWorldBook } = await import("./settings-storage");
    const books = loadWorldBooks();
    let bookIdx = books.findIndex((b) => b.name === args.worldbook);
    if (bookIdx < 0) {
        const newBook = createWorldBook(args.worldbook as string);
        books.push(newBook);
        bookIdx = books.length - 1;
    }
    const book = { ...books[bookIdx] };
    const newEntry = {
        uid: `entry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        key: args.key as string,
        content: args.content as string,
        comment: args.comment as string,
        use_regex: false,
        disable: false,
        constant: (args.constant as boolean) ?? false,
        position: numberOption(args.position, 0),
        insertion_order: 100,
        role: 0,
    };
    book.entries = [...(book.entries || []), newEntry];
    book.updatedAt = Date.now();
    books[bookIdx] = book;
    saveWorldBooks(books);
    return { name: "建立詞條", success: true, data: `已在《${args.worldbook}》建立詞條「${args.comment}」(uid: ${newEntry.uid})` };
}

async function handleUpdateWorldbookEntry(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks, saveWorldBooks } = await import("./settings-storage");
    const books = loadWorldBooks();
    const bookIdx = books.findIndex((b) => b.name === args.worldbook);
    if (bookIdx < 0) return { name: "更新詞條", success: false, error: `找不到世界書：${args.worldbook}` };
    const book = { ...books[bookIdx] };
    const entries = [...(book.entries || [])];
    const entryIdx = entries.findIndex((e) => e.uid === args.entryUid);
    if (entryIdx < 0) return { name: "更新詞條", success: false, error: `找不到詞條 uid：${args.entryUid}` };
    const entry = { ...entries[entryIdx] };
    const field = args.field as string;
    const value = args.value as string;
    if (field === "key") entry.key = value;
    else if (field === "content") entry.content = value;
    else if (field === "comment") entry.comment = value;
    else if (field === "constant") entry.constant = value === "true";
    else if (field === "position") entry.position = parseInt(value, 10) || 0;
    else return { name: "更新詞條", success: false, error: `不支援的欄位：${field}` };
    entries[entryIdx] = entry;
    book.entries = entries;
    book.updatedAt = Date.now();
    books[bookIdx] = book;
    saveWorldBooks(books);
    return { name: "更新詞條", success: true, data: `已更新詞條 ${args.entryUid} 的 ${field}` };
}

async function handleDeleteWorldbookEntry(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadWorldBooks, saveWorldBooks } = await import("./settings-storage");
    const books = loadWorldBooks();
    const bookIdx = books.findIndex((b) => b.name === args.worldbook);
    if (bookIdx < 0) return { name: "刪除詞條", success: false, error: `找不到世界書：${args.worldbook}` };
    const book = { ...books[bookIdx] };
    const before = book.entries?.length || 0;
    book.entries = (book.entries || []).filter((e) => e.uid !== args.entryUid);
    if (book.entries.length === before) return { name: "刪除詞條", success: false, error: `找不到詞條 uid：${args.entryUid}` };
    book.updatedAt = Date.now();
    books[bookIdx] = book;
    saveWorldBooks(books);
    return { name: "刪除詞條", success: true, data: `已刪除詞條 ${args.entryUid}` };
}

// ── 角色世界（世界卷宗）Handlers ───────────────

async function resolveCharacterIdByName(name: string): Promise<{ id: string; name: string } | null> {
    const { loadCharacters } = await import("./character-storage");
    const chars = loadCharacters();
    const exact = chars.find((c) => c.name === name);
    if (exact) return { id: exact.id, name: exact.name };
    const fuzzy = chars.find((c) => c.name && c.name.includes(name));
    if (fuzzy) return { id: fuzzy.id, name: fuzzy.name };
    return null;
}

async function resolveCharacterWorldIdByName(name: string): Promise<{ id: string; name: string; isDefault: boolean } | null> {
    const { loadCharacterWorldGroups, DEFAULT_CHARACTER_WORLD_ID } = await import("./character-world-storage");
    const groups = loadCharacterWorldGroups();
    const exact = groups.find((g) => g.name === name);
    if (exact) return { id: exact.id, name: exact.name, isDefault: exact.id === DEFAULT_CHARACTER_WORLD_ID };
    const fuzzy = groups.find((g) => g.name.includes(name));
    if (fuzzy) return { id: fuzzy.id, name: fuzzy.name, isDefault: fuzzy.id === DEFAULT_CHARACTER_WORLD_ID };
    return null;
}

async function handleListCharacterWorlds(): Promise<ToolResult> {
    const { loadCharacterWorldGroups, DEFAULT_CHARACTER_WORLD_ID } = await import("./character-world-storage");
    const { loadCharacters } = await import("./character-storage");
    const groups = loadCharacterWorldGroups();
    if (groups.length === 0) return { name: "列出世界卷宗", success: true, data: "（還沒有世界卷宗）" };
    const chars = loadCharacters();
    const nameById = new Map(chars.map((c) => [c.id, c.name || c.id]));
    const lines: string[] = [];
    for (const group of groups) {
        lines.push(`· ${group.name} [id: ${group.id}]${group.id === DEFAULT_CHARACTER_WORLD_ID ? "（預設世界，不可改名/刪除）" : ""}`);
        if (group.description.trim()) lines.push(`  描述：${group.description.trim().replace(/\s+/g, " ").slice(0, 80)}`);
        const memberNames = group.memberIds.map((id) => nameById.get(id) || id);
        lines.push(`  成員（${memberNames.length}）：${memberNames.join("、") || "（空）"}`);
        if (group.relations.length > 0) {
            for (const rel of group.relations) {
                lines.push(`  關係：${nameById.get(rel.fromCharacterId) || rel.fromCharacterId} 是 ${nameById.get(rel.toCharacterId) || rel.toCharacterId} 的${rel.label} [relationId: ${rel.id}]`);
            }
        }
    }
    return { name: "列出世界卷宗", success: true, data: lines.join("\n") };
}

async function handleCreateCharacterWorld(args: Record<string, unknown>): Promise<ToolResult> {
    const { createCharacterWorldGroup } = await import("./character-world-storage");
    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (!name) return { name: "建立世界卷宗", success: false, error: "name 不能為空" };
    const group = createCharacterWorldGroup(name);
    return { name: "建立世界卷宗", success: true, data: `已建立世界卷宗「${group.name}」(${group.id})` };
}

async function handleRenameCharacterWorld(args: Record<string, unknown>): Promise<ToolResult> {
    const { renameCharacterWorldGroup } = await import("./character-world-storage");
    const name = typeof args.name === "string" ? args.name : "";
    const newName = typeof args.newName === "string" ? args.newName.trim() : "";
    if (!newName) return { name: "重新命名世界卷宗", success: false, error: "newName 不能為空" };
    const world = await resolveCharacterWorldIdByName(name);
    if (!world) return { name: "重新命名世界卷宗", success: false, error: `找不到世界卷宗：${name}。用「列出世界卷宗」確認名稱。` };
    if (world.isDefault) return { name: "重新命名世界卷宗", success: false, error: "預設世界不可改名" };
    renameCharacterWorldGroup(world.id, newName);
    return { name: "重新命名世界卷宗", success: true, data: `世界卷宗「${world.name}」已改名為「${newName}」` };
}

async function handleUpdateCharacterWorldDescription(args: Record<string, unknown>): Promise<ToolResult> {
    const { updateCharacterWorldDescription } = await import("./character-world-storage");
    const name = typeof args.name === "string" ? args.name : "";
    const description = typeof args.description === "string" ? args.description.trim() : "";
    const world = await resolveCharacterWorldIdByName(name);
    if (!world) return { name: "更新世界描述", success: false, error: `找不到世界卷宗：${name}。用「列出世界卷宗」確認名稱。` };
    updateCharacterWorldDescription(world.id, description);
    return { name: "更新世界描述", success: true, data: `已更新世界卷宗「${world.name}」的世界觀描述` };
}

async function handleDeleteCharacterWorld(args: Record<string, unknown>): Promise<ToolResult> {
    const { deleteCharacterWorldGroup } = await import("./character-world-storage");
    const name = typeof args.name === "string" ? args.name : "";
    const world = await resolveCharacterWorldIdByName(name);
    if (!world) return { name: "刪除世界卷宗", success: false, error: `找不到世界卷宗：${name}` };
    if (world.isDefault) return { name: "刪除世界卷宗", success: false, error: "預設世界不可刪除" };
    deleteCharacterWorldGroup(world.id);
    return { name: "刪除世界卷宗", success: true, data: `已刪除世界卷宗「${world.name}」，其成員已並回預設世界` };
}

async function handleMoveCharacterToWorld(args: Record<string, unknown>): Promise<ToolResult> {
    const { moveCharacterToWorld } = await import("./character-world-storage");
    const characterName = typeof args.characterName === "string" ? args.characterName : "";
    const worldName = typeof args.worldName === "string" ? args.worldName : "";
    const character = await resolveCharacterIdByName(characterName);
    if (!character) return { name: "移動角色到世界", success: false, error: `找不到角色：${characterName}。用「讀取角色」確認名稱。` };
    const world = await resolveCharacterWorldIdByName(worldName);
    if (!world) return { name: "移動角色到世界", success: false, error: `找不到世界卷宗：${worldName}。用「列出世界卷宗」確認名稱，或先「建立世界卷宗」。` };
    moveCharacterToWorld(character.id, world.id);
    return { name: "移動角色到世界", success: true, data: `已將角色「${character.name}」移入世界「${world.name}」` };
}

async function handleAddCharacterRelation(args: Record<string, unknown>): Promise<ToolResult> {
    const { addCharacterWorldRelation } = await import("./character-world-storage");
    const worldName = typeof args.worldName === "string" ? args.worldName : "";
    const fromName = typeof args.fromCharacterName === "string" ? args.fromCharacterName : "";
    const toName = typeof args.toCharacterName === "string" ? args.toCharacterName : "";
    const label = typeof args.label === "string" ? args.label.trim() : "";
    if (!label) return { name: "新增關係", success: false, error: "label 不能為空" };
    const world = await resolveCharacterWorldIdByName(worldName);
    if (!world) return { name: "新增關係", success: false, error: `找不到世界卷宗：${worldName}。用「列出世界卷宗」確認名稱。` };
    const from = await resolveCharacterIdByName(fromName);
    if (!from) return { name: "新增關係", success: false, error: `找不到角色：${fromName}。用「讀取角色」確認名稱。` };
    const to = await resolveCharacterIdByName(toName);
    if (!to) return { name: "新增關係", success: false, error: `找不到角色：${toName}。用「讀取角色」確認名稱。` };
    if (from.id === to.id) return { name: "新增關係", success: false, error: "不能給角色自己建立關係" };
    // 儲存層對非成員會靜默拒絕——先查成員資格，別報假成功
    const { loadCharacterWorldGroups } = await import("./character-world-storage");
    const group = loadCharacterWorldGroups().find((g) => g.id === world.id);
    const memberSet = new Set(group?.memberIds ?? []);
    const missing = [from, to].filter((c) => !memberSet.has(c.id)).map((c) => c.name);
    if (missing.length > 0) {
        return { name: "新增關係", success: false, error: `${missing.join("、")}不在世界「${world.name}」裡。先用「移動角色到世界」把角色移進去。` };
    }
    addCharacterWorldRelation(world.id, from.id, to.id, label);
    return { name: "新增關係", success: true, data: `已新增關係：${from.name} 是 ${to.name} 的${label}（世界：${world.name}）` };
}

async function handleDeleteCharacterRelation(args: Record<string, unknown>): Promise<ToolResult> {
    const { deleteCharacterWorldRelation } = await import("./character-world-storage");
    const worldName = typeof args.worldName === "string" ? args.worldName : "";
    const relationId = typeof args.relationId === "string" ? args.relationId : "";
    if (!relationId) return { name: "刪除關係", success: false, error: "缺少 relationId，先用「列出世界卷宗」獲取" };
    const world = await resolveCharacterWorldIdByName(worldName);
    if (!world) return { name: "刪除關係", success: false, error: `找不到世界卷宗：${worldName}` };
    deleteCharacterWorldRelation(world.id, relationId);
    return { name: "刪除關係", success: true, data: `已刪除世界「${world.name}」中的關係 ${relationId}` };
}

// ── Preset Handlers ────────────────────────────

const MARKER_NAMES: Record<string, string> = {
    "◇ 使用者人設": "personaDescription", "◇ 世界書（角色前）": "worldInfoBefore",
    "◇ 角色描述": "charDescription", "◇ 角色性格": "charPersonality",
    "◇ 角色關係": "characterRelations",
    "◇ 世界書（角色後）": "worldInfoAfter", "◇ 日程": "calendarSchedule",
    "◇ 核心記憶": "memoryCore", "◇ 長期記憶": "memoryLongTerm", "◇ [短期記憶]": "shortTermMemory",
};

async function loadPresetStorage() {
    const storage = await import("./settings-storage");
    await storage.ensureSettingsStorageHydrated();
    return storage;
}

function createPresetPromptIdentifier(name: string, requested: unknown, existingIds: Set<string>): string {
    const requestedId = typeof requested === "string" ? requested.trim() : "";
    const markerId = name.startsWith("◇ ") ? MARKER_NAMES[name] : "";
    const generatedId = name.replace(/[^\w一-鿿]/g, "").slice(0, 30);
    const base = requestedId || markerId || generatedId || `prompt_${Date.now()}`;
    if (!existingIds.has(base)) return base;

    let counter = 2;
    let candidate = `${base}_${counter}`;
    while (existingIds.has(candidate)) {
        counter += 1;
        candidate = `${base}_${counter}`;
    }
    return candidate;
}

function rebuildPresetPromptOrder(prompts: Prompt[], previousOrder: Array<{ identifier: string; enabled: boolean }> | undefined) {
    const previousEnabled = new Map((previousOrder || []).map((entry) => [entry.identifier, entry.enabled]));
    return prompts
        .filter((prompt) => prompt.identifier)
        .map((prompt) => ({
            identifier: prompt.identifier,
            enabled: previousEnabled.get(prompt.identifier) ?? prompt.enabled,
        }));
}

async function handleListPresets(): Promise<ToolResult> {
    const { loadPresets } = await loadPresetStorage();
    const presets = loadPresets();
    if (presets.length === 0) return { name: "列出預設", success: true, data: "（沒有預設）" };
    const lines = presets.map((p) => {
        const featureTag = (p.prompts || []).some((x) => (x as Record<string, unknown>).featureTag);
        return `· ${p.name}${p.builtIn ? "（內建）" : ""} — ${featureTag ? "通用型" : "劇情型"} [id: ${p.id}]`;
    });
    return { name: "列出預設", success: true, data: `共 ${presets.length} 個預設：\n${lines.join("\n")}` };
}

async function handleReadPreset(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets } = await loadPresetStorage();
    const presets = loadPresets();
    const preset = presets.find((p) => p.name === args.name || p.name.includes(args.name as string));
    if (!preset) return { name: "讀取預設", success: false, error: `找不到預設：${args.name}` };
    const parts: string[] = [];
    parts.push(`id: ${preset.id}`);
    parts.push(`name: ${preset.name}`);
    parts.push(`description: ${preset.description || ""}`);
    parts.push(`builtIn: ${preset.builtIn || false}`);
    parts.push(`prompts (${preset.prompts?.length || 0} 條，僅顯示摘要；檢視完整內容請用「讀取預設條目」)：`);
    (preset.prompts || []).forEach((p, i) => {
        const segs: string[] = [`[${i}] ${p.name || p.identifier || "(無名)"}`];
        if (p.marker) segs.push("(marker)");
        const tags = (p as Record<string, unknown>).tags;
        const legacyTag = (p as Record<string, unknown>).featureTag;
        if (Array.isArray(tags) && tags.length > 0) {
            segs.push(`tags=[${tags.join(",")}]`);
        } else if (legacyTag) {
            segs.push(`tag=${legacyTag}`);
        }
        if (p.role && p.role !== "system") segs.push(`role=${p.role}`);
        // 摘要：僅前 100 字
        if (p.content) {
            const snippet = p.content.replace(/\s+/g, " ").slice(0, 100);
            segs.push(`— ${snippet}${p.content.length > 100 ? "..." : ""}`);
        } else if (!p.marker) {
            segs.push("(無內容)");
        }
        parts.push(segs.join(" "));
    });
    return { name: "讀取預設", success: true, data: parts.join("\n") };
}

async function handleReadPresetPrompt(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets } = await loadPresetStorage();
    const presets = loadPresets();
    const preset = presets.find((p) => p.id === args.presetId);
    if (!preset) return { name: "讀取預設條目", success: false, error: `找不到預設 id：${args.presetId}` };
    const idx = args.promptIndex as number;
    const p = preset.prompts?.[idx];
    if (!p) return { name: "讀取預設條目", success: false, error: `promptIndex ${idx} 越界（共 ${preset.prompts?.length || 0} 條）` };
    const parts: string[] = [];
    parts.push(`promptIndex: ${idx}`);
    parts.push(`identifier: ${p.identifier}`);
    parts.push(`name: ${p.name || ""}`);
    parts.push(`role: ${p.role || "system"}`);
    parts.push(`marker: ${p.marker || false}`);
    const tags = (p as Record<string, unknown>).tags;
    const legacyTag = (p as Record<string, unknown>).featureTag;
    if (Array.isArray(tags) && tags.length > 0) {
        parts.push(`tags: [${tags.join(", ")}]`);
    } else if (legacyTag) {
        parts.push(`featureTag: ${legacyTag}（舊欄位）`);
    }
    parts.push(`content:\n${p.content || "(空)"}`);
    return { name: "讀取預設條目", success: true, data: parts.join("\n") };
}

async function handleCreateStoryPreset(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync, createPreset } = await loadPresetStorage();
    const presets = loadPresets();
    if (presets.find((p) => p.name === args.name)) return { name: "建立劇情預設", success: false, error: "已存在同名預設" };

    const promptInputs = (args.prompts as Array<Record<string, unknown>>) || [];
    // 用現成的 createPreset 拿帶預設取樣引數（temperature/top_p 等）的骨架，避免缺欄位
    const newPreset = createPreset(args.name as string);
    newPreset.description = (args.description as string) || "";

    for (let i = 0; i < promptInputs.length; i++) {
        const input = promptInputs[i];
        const name = input.name as string;
        const isMarker = name.startsWith("◇ ");
        const identifier = isMarker && MARKER_NAMES[name]
            ? MARKER_NAMES[name]
            : (input.identifier as string) || name.replace(/[^\w一-鿿]/g, "").slice(0, 30) || `prompt_${i}`;
        const prompt = {
            identifier,
            name,
            role: (input.role as "system" | "user" | "assistant") || "system",
            content: isMarker ? "" : (input.content as string) || "",
            injection_position: 0,
            injection_depth: isMarker ? 0 : 4,
            enabled: true,
            marker: isMarker,
            system_prompt: false,
            forbid_overrides: false,
        };
        newPreset.prompts.push(prompt);
    }
    const firstSysIdx = newPreset.prompts.findIndex((p) => !p.marker && p.role === "system" && p.content);
    newPreset.prompts.forEach((p, i) => { p.system_prompt = i === firstSysIdx; });
    newPreset.prompt_order = newPreset.prompts
        .filter((p) => p.identifier)
        .map((p) => ({ identifier: p.identifier, enabled: true }));

    presets.push(newPreset);
    await savePresetsAsync(presets);
    return { name: "建立劇情預設", success: true, data: `已建立劇情預設 ${newPreset.name} (${newPreset.id})，含 ${newPreset.prompts.length} 條 prompt` };
}

async function handleCloneBuiltinPreset(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    if (presets.find((p) => p.name === args.name)) return { name: "克隆內建預設", success: false, error: "已存在同名預設" };

    const builtIn = presets.find((p) => p.builtIn);
    if (!builtIn) return { name: "克隆內建預設", success: false, error: "系統裡沒有內建預設，無法克隆" };

    const copy = JSON.parse(JSON.stringify(builtIn)) as typeof builtIn;
    copy.id = `preset_${Date.now()}`;
    copy.name = args.name as string;
    copy.description = (args.description as string) || "";
    copy.builtIn = false;
    (copy as Record<string, unknown>).builtInVersion = undefined;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    presets.push(copy);
    await savePresetsAsync(presets);
    return { name: "克隆內建預設", success: true, data: `已克隆內建預設為「${copy.name}」(${copy.id})，含 ${copy.prompts.length} 條 prompt。後續按需用「更新預設條目」改` };
}

async function handleDuplicatePreset(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    const source = presets.find((p) => p.name === args.sourceName || p.name.includes(args.sourceName as string));
    if (!source) return { name: "複製預設", success: false, error: `找不到源預設：${args.sourceName}` };
    const newName = args.newName as string;
    if (presets.find((p) => p.name === newName)) return { name: "複製預設", success: false, error: `已存在同名預設：${newName}` };
    const copy = JSON.parse(JSON.stringify(source)) as typeof source;
    copy.id = `preset_${Date.now()}`;
    copy.name = newName;
    if (args.newDescription !== undefined) copy.description = args.newDescription as string;
    copy.builtIn = false;
    (copy as Record<string, unknown>).builtInVersion = undefined;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    presets.push(copy);
    await savePresetsAsync(presets);
    return { name: "複製預設", success: true, data: `已基於「${source.name}」建立副本「${copy.name}」(${copy.id})，含 ${copy.prompts.length} 條 prompt` };
}

async function handleAddPresetPrompt(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    const idx = presets.findIndex((p) => p.id === args.presetId);
    if (idx < 0) return { name: "新增預設條目", success: false, error: `找不到預設 id：${args.presetId}` };

    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (!name) return { name: "新增預設條目", success: false, error: "name 不能為空" };

    const preset = { ...presets[idx], prompts: [...(presets[idx].prompts || [])] };
    const existingIds = new Set(preset.prompts.map((prompt) => prompt.identifier).filter(Boolean));
    const isMarker = name.startsWith("◇ ");
    const content = isMarker ? "" : (typeof args.content === "string" ? args.content : "");
    const enabled = typeof args.enabled === "boolean" ? args.enabled : true;
    const prompt: Prompt = {
        identifier: createPresetPromptIdentifier(name, args.identifier, existingIds),
        name,
        role: (args.role as "system" | "user" | "assistant") || "system",
        content,
        injection_position: 0,
        injection_depth: isMarker ? 0 : 4,
        enabled,
        marker: isMarker,
        system_prompt: false,
        forbid_overrides: false,
    };

    if (Array.isArray(args.tags)) {
        const tags = args.tags.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0).map((tag) => tag.trim());
        if (tags.length > 0) prompt.tags = tags;
    }

    const insertAfterIndex = typeof args.insertAfterIndex === "number" && Number.isFinite(args.insertAfterIndex)
        ? Math.trunc(args.insertAfterIndex)
        : null;
    if (insertAfterIndex !== null && insertAfterIndex >= 0 && insertAfterIndex < preset.prompts.length) {
        preset.prompts.splice(insertAfterIndex + 1, 0, prompt);
    } else {
        preset.prompts.push(prompt);
    }

    preset.prompt_order = rebuildPresetPromptOrder(preset.prompts, preset.prompt_order);
    preset.updatedAt = Date.now();
    presets[idx] = preset;
    await savePresetsAsync(presets);

    const promptIndex = preset.prompts.findIndex((item) => item.identifier === prompt.identifier);
    return { name: "新增預設條目", success: true, data: `已新增 prompt[${promptIndex}]「${prompt.name}」(${prompt.identifier})` };
}

async function handleUpdatePresetPrompt(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    const idx = presets.findIndex((p) => p.id === args.presetId);
    if (idx < 0) return { name: "更新預設條目", success: false, error: `找不到預設 id：${args.presetId}` };
    const preset = { ...presets[idx], prompts: [...presets[idx].prompts] };
    const promptIdx = args.promptIndex as number;
    if (promptIdx < 0 || promptIdx >= preset.prompts.length) return { name: "更新預設條目", success: false, error: `promptIndex 越界（共 ${preset.prompts.length} 條）` };
    const prompt = { ...preset.prompts[promptIdx] };
    const field = args.field as string;
    const value = args.value as string;
    if (field === "name") prompt.name = value;
    else if (field === "role") prompt.role = value as "system" | "user" | "assistant";
    else if (field === "content") prompt.content = value;
    else if (field === "identifier") prompt.identifier = value;
    else return { name: "更新預設條目", success: false, error: `不支援的欄位：${field}` };
    preset.prompts[promptIdx] = prompt;
    preset.updatedAt = Date.now();
    presets[idx] = preset;
    await savePresetsAsync(presets);
    return { name: "更新預設條目", success: true, data: `已更新 prompt[${promptIdx}] 的 ${field}` };
}

async function handleUpdatePresetInfo(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadPresets, savePresetsAsync } = await loadPresetStorage();
    const presets = loadPresets();
    const idx = presets.findIndex((p) => p.id === args.presetId);
    if (idx < 0) return { name: "更新預設資訊", success: false, error: `找不到預設 id：${args.presetId}` };
    const preset = { ...presets[idx] };
    if (args.name !== undefined) preset.name = args.name as string;
    if (args.description !== undefined) preset.description = args.description as string;
    preset.updatedAt = Date.now();
    presets[idx] = preset;
    await savePresetsAsync(presets);
    return { name: "更新預設資訊", success: true, data: `已更新預設 ${preset.name}` };
}

// ── Regex Handlers ────────────────────────────

async function handleListRegexGroups(): Promise<ToolResult> {
    const { loadRegexes } = await import("./settings-storage");
    const groups = loadRegexes();
    if (groups.length === 0) return { name: "列出正則組", success: true, data: "（沒有正則組）" };
    const lines = groups.map((g) => `· ${g.name}（${g.rules?.length || 0} 條規則）[id: ${g.id}]`);
    return { name: "列出正則組", success: true, data: `共 ${groups.length} 個正則組：\n${lines.join("\n")}` };
}

async function handleReadRegexGroup(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadRegexes } = await import("./settings-storage");
    const groups = loadRegexes();
    const group = groups.find((g) => g.name === args.name || g.name.includes(args.name as string));
    if (!group) return { name: "讀取正則組", success: false, error: `找不到正則組：${args.name}` };
    const lines: string[] = [`id: ${group.id}`, `name: ${group.name}`, `rules:`];
    (group.rules || []).forEach((r) => {
        lines.push(`  [${r.id}] ${r.disabled ? "❌" : "✅"} ${r.scriptName}`);
        lines.push(`    find: ${r.findRegex}`);
        lines.push(`    replace: ${r.replaceString}`);
        lines.push(`    tags: ${JSON.stringify(r.tags || ["chat", "text"])}`);
        lines.push(`    placement: ${JSON.stringify(r.placement)}`);
        lines.push(`    markdownOnly: ${r.markdownOnly ? "true" : "false"} / promptOnly: ${r.promptOnly ? "true" : "false"} / historyOnly: ${r.historyOnly ? "true" : "false"} / substituteRegex: ${r.substituteRegex ?? 0}`);
        lines.push(`    minDepth: ${r.minDepth != null ? r.minDepth : "不限"} / maxDepth: ${r.maxDepth != null ? r.maxDepth : "不限"}`);
    });
    return { name: "讀取正則組", success: true, data: lines.join("\n") };
}

function normalizeMascotRegexRuleTags(tags: unknown): string[] {
    const values = Array.isArray(tags)
        ? tags.map((tag) => String(tag).trim()).filter(Boolean)
        : typeof tags === "string"
            ? tags.split(/[\s,，、/]+/).map((tag) => tag.trim()).filter(Boolean)
            : [];
    const has = (value: string) => values.includes(value);

    if (has("group_chat") || has("群聊")) return ["group_chat", "text"];
    if (has("story") || has("劇情") || has("故事") || has("故事模式")) return ["story"];
    if (has("offline") || has("線下")) return ["offline"];
    return ["chat", "text"];
}

function normalizeRule(r: Record<string, unknown>): Record<string, unknown> {
    return {
        id: r.id || `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        scriptName: r.scriptName || "",
        findRegex: r.findRegex || "",
        replaceString: r.replaceString || "",
        tags: normalizeMascotRegexRuleTags(r.tags),
        disabled: r.disabled ?? false,
        placement: r.placement || [2],
        markdownOnly: r.markdownOnly ?? false,
        promptOnly: r.promptOnly ?? false,
        historyOnly: r.historyOnly ?? false,
        substituteRegex: numberOption(r.substituteRegex, 0),
        runOnEdit: r.runOnEdit ?? false,
        trimStrings: r.trimStrings || [],
        minDepth: normalizeRegexDepth(r.minDepth),
        maxDepth: normalizeRegexDepth(r.maxDepth),
    };
}

/** 把深度欄位規範化為合法值：合法數字保留，否則視為不限（undefined）。 */
function normalizeRegexDepth(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return undefined;
}

async function handleCreateRegexGroup(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadRegexes, saveRegexes, createRegexGroup } = await import("./settings-storage");
    const groups = loadRegexes();
    if (groups.find((g) => g.name === args.name)) return { name: "建立正則組", success: false, error: "已存在同名正則組" };
    const newGroup = createRegexGroup(args.name as string);
    const rules = (args.rules as Array<Record<string, unknown>>) || [];
    newGroup.rules = rules.map(normalizeRule) as typeof newGroup.rules;
    groups.push(newGroup);
    saveRegexes(groups);
    return { name: "建立正則組", success: true, data: `已建立正則組 ${newGroup.name} (${newGroup.id})，含 ${newGroup.rules.length} 條規則` };
}

async function handleAddRegexRule(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadRegexes, saveRegexes } = await import("./settings-storage");
    const groups = loadRegexes();
    const idx = groups.findIndex((g) => g.name === args.groupName);
    if (idx < 0) return { name: "新增正則規則", success: false, error: `找不到正則組：${args.groupName}` };
    const group = { ...groups[idx], rules: [...(groups[idx].rules || [])] };
    const newRule = normalizeRule(args.rule as Record<string, unknown>);
    group.rules.push(newRule as typeof group.rules[number]);
    group.updatedAt = Date.now();
    groups[idx] = group;
    saveRegexes(groups);
    return { name: "新增正則規則", success: true, data: `已向 ${args.groupName} 新增規則 ${newRule.id}` };
}

async function handleUpdateRegexRule(args: Record<string, unknown>): Promise<ToolResult> {
    const { loadRegexes, saveRegexes } = await import("./settings-storage");
    const groups = loadRegexes();
    const idx = groups.findIndex((g) => g.name === args.groupName);
    if (idx < 0) return { name: "更新正則規則", success: false, error: `找不到正則組：${args.groupName}` };
    const group = { ...groups[idx], rules: [...(groups[idx].rules || [])] };
    const ruleIdx = group.rules.findIndex((r) => r.id === args.ruleId);
    if (ruleIdx < 0) return { name: "更新正則規則", success: false, error: `找不到規則 id：${args.ruleId}` };
    const updates = { ...(args.updates as Record<string, unknown>) };
    if ("substituteRegex" in updates) updates.substituteRegex = numberOption(updates.substituteRegex, 0);
    if ("tags" in updates) updates.tags = normalizeMascotRegexRuleTags(updates.tags);
    if ("minDepth" in updates) updates.minDepth = normalizeRegexDepth(updates.minDepth);
    if ("maxDepth" in updates) updates.maxDepth = normalizeRegexDepth(updates.maxDepth);
    group.rules[ruleIdx] = { ...group.rules[ruleIdx], ...updates } as typeof group.rules[number];
    group.updatedAt = Date.now();
    groups[idx] = group;
    saveRegexes(groups);
    return { name: "更新正則規則", success: true, data: `已更新規則 ${args.ruleId}` };
}

// ── 桌面元件 Handlers ─────────────────────────

const DIY_HTML_MAX_LENGTH = 300_000;

async function widgetToolDeps() {
    const storage = await import("./widget-storage");
    const types = await import("./widget-types");
    const layoutStore = await import("./desktop-layout-storage");
    const { kvGet } = await import("./kv-db");
    const events = await import("./mascot-events");
    return { storage, types, layoutStore, kvGet, events };
}

type WidgetToolDeps = Awaited<ReturnType<typeof widgetToolDeps>>;

function readDesktopIconLayout(deps: WidgetToolDeps) {
    try {
        const raw = deps.kvGet(deps.layoutStore.ICON_LAYOUT_STORAGE_KEY);
        return deps.layoutStore.normalizeDesktopIconLayout(raw ? JSON.parse(raw) : null);
    } catch {
        return deps.layoutStore.normalizeDesktopIconLayout(null);
    }
}

function desktopPageIcons(deps: WidgetToolDeps, page: number) {
    const layout = readDesktopIconLayout(deps);
    const pageKey = deps.layoutStore.getDesktopPageKey(page);
    return layout[pageKey] ?? [];
}

/** 在指定頁為 size 找落點：給了 row/col 則校驗，否則掃第一個空位 */
function resolveWidgetSpot(
    deps: WidgetToolDeps,
    size: string,
    page: number,
    row?: number,
    col?: number,
): { ok: true; row: number; col: number } | { ok: false; error: string } {
    const { GRID_ROWS, GRID_COLS } = deps.types;
    const widgets = deps.storage.loadWidgets();
    const grid = deps.storage.buildOccupancyGrid(desktopPageIcons(deps, page), widgets, page);
    const sizeKey = size as keyof typeof deps.types.WIDGET_SIZE_CELLS;
    if (typeof row === "number" && typeof col === "number") {
        if (!deps.storage.canPlaceWidget(grid, sizeKey, row, col)) {
            return { ok: false, error: `第 ${page} 頁 行${row}列${col} 放不下 ${size}（越界或被佔用）。可用「檢視桌面佈局」找空位。` };
        }
        return { ok: true, row, col };
    }
    for (let r = 1; r <= GRID_ROWS; r++) {
        for (let c = 1; c <= GRID_COLS; c++) {
            if (deps.storage.canPlaceWidget(grid, sizeKey, r, c)) return { ok: true, row: r, col: c };
        }
    }
    return { ok: false, error: `第 ${page} 頁沒有能放下 ${size} 的空位。可換一頁，或先移除/挪動一些內容。` };
}

function diyTemplateDisplay(t: { id: string; name: string; size: string; mode: string }): string {
    return `· [DIY] ${t.name}（${t.size}，${t.mode === "code" ? "程式碼" : "圖片"}模式）[templateId: ${t.id}]`;
}

async function handleListWidgetCatalog(): Promise<ToolResult> {
    const deps = await widgetToolDeps();
    const lines: string[] = [];
    lines.push("內建元件（type → 名稱/尺寸）：");
    for (const entry of deps.types.WIDGET_CATALOG) {
        lines.push(`· ${entry.type} — ${entry.name}（${entry.size}${entry.track === "freestyle" ? "，自由藝術" : ""}）`);
    }
    const templates = deps.storage.loadDIYTemplates();
    lines.push("");
    if (templates.length === 0) {
        lines.push("DIY 元件模板：（暫無）");
    } else {
        lines.push("DIY 元件模板：");
        for (const t of templates) lines.push(diyTemplateDisplay(t));
    }
    return { name: "列出元件目錄", success: true, data: lines.join("\n") };
}

async function handleReadDesktopLayout(args: Record<string, unknown>): Promise<ToolResult> {
    const deps = await widgetToolDeps();
    const page = numberOption(args.page, 1);
    if (page < 1 || page > 9) return { name: "檢視桌面佈局", success: false, error: `頁碼不合法：${page}` };
    const widgets = deps.storage.loadWidgets();
    const grid = deps.storage.buildOccupancyGrid(desktopPageIcons(deps, page), widgets, page);
    const lines: string[] = [];
    lines.push(`第 ${page} 頁 6x4 佔用（W=元件 I=圖示 ·=空）：`);
    grid.forEach((rowCells, r) => {
        const cells = rowCells.map((cell) => (cell === null ? "·" : cell.startsWith("widget:") ? "W" : "I"));
        lines.push(`行${r + 1}  ${cells.join(" ")}`);
    });
    const pageWidgets = widgets.filter((w) => w.page === page);
    lines.push("");
    if (pageWidgets.length === 0) {
        lines.push("本頁元件例項：（無）");
    } else {
        const templates = deps.storage.loadDIYTemplates();
        lines.push("本頁元件例項：");
        for (const w of pageWidgets) {
            const diy = templates.find((t) => t.id === w.type);
            const builtin = deps.types.WIDGET_CATALOG.find((e) => e.type === w.type);
            const label = diy ? `${diy.name}（DIY）` : builtin ? builtin.name : w.type;
            lines.push(`· ${label} ${w.size} @行${w.row}列${w.col} [例項 id: ${w.id}]`);
        }
    }
    const otherPages = Array.from(new Set(widgets.map((w) => w.page))).filter((p) => p !== page).sort();
    if (otherPages.length > 0) lines.push(`（其他頁也有元件：第 ${otherPages.join("、")} 頁）`);
    return { name: "檢視桌面佈局", success: true, data: lines.join("\n") };
}

async function handleCreateDiyWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const name = typeof args.name === "string" ? args.name.trim() : "";
    const size = typeof args.size === "string" ? args.size : "";
    const htmlString = typeof args.htmlString === "string" ? args.htmlString : "";
    if (!name) return { name: "建立DIY元件", success: false, error: "name 不能為空" };
    if (!WIDGET_SIZE_ENUM.includes(size)) return { name: "建立DIY元件", success: false, error: `尺寸不合法：${size}。可用：${WIDGET_SIZE_ENUM.join("/")}` };
    if (!htmlString.trim()) return { name: "建立DIY元件", success: false, error: "htmlString 不能為空" };
    if (htmlString.length > DIY_HTML_MAX_LENGTH) return { name: "建立DIY元件", success: false, error: `htmlString 過長（${htmlString.length} 字元，上限 ${DIY_HTML_MAX_LENGTH}）` };

    const deps = await widgetToolDeps();
    const templates = deps.storage.loadDIYTemplates();
    const id = `diy-${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    templates.push({ id, name, size: size as never, mode: "code", htmlString });
    deps.storage.saveDIYTemplates(templates);

    const autoPlace = args.autoPlace !== false;
    let placement = "未上桌（autoPlace=false）。之後可用「擺放元件」擺上桌面。";
    if (autoPlace) {
        const page = numberOption(args.page, 1);
        const spot = resolveWidgetSpot(deps, size, page);
        if (spot.ok) {
            const widgets = deps.storage.placeWidget(deps.storage.loadWidgets(), {
                type: id, size: size as never, page, row: spot.row, col: spot.col,
            });
            deps.storage.saveWidgets(widgets);
            placement = `已自動擺到第 ${page} 頁 行${spot.row}列${spot.col}，桌面已重新整理。`;
        } else {
            placement = `模板已建立，但${spot.error}`;
        }
    }
    deps.events.notifyDesktopWidgetsChanged();
    return { name: "建立DIY元件", success: true, data: `DIY 元件「${name}」已建立 [templateId: ${id}]。${placement}` };
}

async function handleUpdateDiyWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const templateId = typeof args.templateId === "string" ? args.templateId : "";
    if (!templateId) return { name: "更新DIY元件", success: false, error: "缺少 templateId" };
    const deps = await widgetToolDeps();
    const templates = deps.storage.loadDIYTemplates();
    const idx = templates.findIndex((t) => t.id === templateId);
    if (idx < 0) return { name: "更新DIY元件", success: false, error: `找不到模板：${templateId}。用「列出元件目錄」確認 id。` };

    const target = { ...templates[idx] };
    const changed: string[] = [];
    if (typeof args.name === "string" && args.name.trim()) { target.name = args.name.trim(); changed.push("名稱"); }
    if (typeof args.htmlString === "string" && args.htmlString.trim()) {
        if (args.htmlString.length > DIY_HTML_MAX_LENGTH) return { name: "更新DIY元件", success: false, error: `htmlString 過長（上限 ${DIY_HTML_MAX_LENGTH}）` };
        target.htmlString = args.htmlString;
        changed.push("HTML");
    }
    const newSize = typeof args.size === "string" ? args.size : "";
    const sizeChanged = Boolean(newSize && newSize !== target.size);
    if (newSize && !WIDGET_SIZE_ENUM.includes(newSize)) return { name: "更新DIY元件", success: false, error: `尺寸不合法：${newSize}` };
    if (sizeChanged) { target.size = newSize as never; changed.push("尺寸"); }
    if (changed.length === 0) return { name: "更新DIY元件", success: false, error: "沒有可更新的欄位（name/size/htmlString 至少傳一個）" };

    templates[idx] = target;
    deps.storage.saveDIYTemplates(templates);

    let instanceNote = "";
    if (sizeChanged) {
        const widgets = deps.storage.loadWidgets();
        const kept: typeof widgets = [];
        let dropped = 0;
        for (const w of widgets) {
            if (w.type !== templateId) { kept.push(w); continue; }
            const others = widgets.filter((o) => o.id !== w.id);
            const grid = deps.storage.buildOccupancyGrid(desktopPageIcons(deps, w.page), others, w.page);
            if (deps.storage.canPlaceWidget(grid, newSize as never, w.row, w.col)) {
                kept.push({ ...w, size: newSize as never });
            } else {
                dropped += 1;
            }
        }
        deps.storage.saveWidgets(kept);
        instanceNote = dropped > 0
            ? ` 有 ${dropped} 個桌面例項原位置放不下新尺寸，已移下桌面（模板還在，可用「擺放元件」重新擺）。`
            : " 桌面例項已按新尺寸原位更新。";
    }
    deps.events.notifyDesktopWidgetsChanged();
    return { name: "更新DIY元件", success: true, data: `模板「${target.name}」已更新（${changed.join("/")}），桌面即時生效。${instanceNote}` };
}

async function handlePreviewDiyWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const templateId = typeof args.templateId === "string" ? args.templateId : "";
    if (!templateId) return { name: "預覽DIY元件", success: false, error: "缺少 templateId" };
    const deps = await widgetToolDeps();
    const template = deps.storage.loadDIYTemplates().find((t) => t.id === templateId);
    if (!template) return { name: "預覽DIY元件", success: false, error: `找不到模板：${templateId}` };
    if (template.mode !== "code" || !template.htmlString) return { name: "預覽DIY元件", success: false, error: "該模板不是程式碼模式，暫不支援彈窗預覽" };
    const handled = deps.events.requestDiyWidgetPreview({
        templateId: template.id,
        name: template.name,
        size: template.size,
        htmlString: template.htmlString,
    });
    if (!handled) return { name: "預覽DIY元件", success: false, error: "預覽彈窗當前不可用（桌寵介面未掛載）" };
    return { name: "預覽DIY元件", success: true, data: `已彈出「${template.name}」的預覽，使用者可直接檢視效果。` };
}

async function handlePlaceWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const type = typeof args.type === "string" ? args.type.trim() : "";
    if (!type) return { name: "擺放元件", success: false, error: "缺少 type" };
    const deps = await widgetToolDeps();

    let size: string | null = null;
    let label = type;
    if (type.startsWith("diy-")) {
        const template = deps.storage.loadDIYTemplates().find((t) => t.id === type);
        if (!template) return { name: "擺放元件", success: false, error: `找不到 DIY 模板：${type}` };
        size = template.size;
        label = template.name;
    } else {
        const entry = deps.types.WIDGET_CATALOG.find((e) => e.type === type);
        if (!entry) return { name: "擺放元件", success: false, error: `未知元件型別：${type}。用「列出元件目錄」檢視可用型別。` };
        size = entry.size;
        label = entry.name;
    }

    const page = numberOption(args.page, 1);
    const row = typeof args.row === "number" ? args.row : undefined;
    const col = typeof args.col === "number" ? args.col : undefined;
    const spot = resolveWidgetSpot(deps, size, page, row, col);
    if (!spot.ok) return { name: "擺放元件", success: false, error: spot.error };

    const widgets = deps.storage.placeWidget(deps.storage.loadWidgets(), {
        type, size: size as never, page, row: spot.row, col: spot.col,
    });
    deps.storage.saveWidgets(widgets);
    deps.events.notifyDesktopWidgetsChanged();
    return { name: "擺放元件", success: true, data: `「${label}」已擺到第 ${page} 頁 行${spot.row}列${spot.col}，桌面已重新整理。` };
}

async function handleRemoveDiyWidget(args: Record<string, unknown>): Promise<ToolResult> {
    const widgetId = typeof args.widgetId === "string" ? args.widgetId.trim() : "";
    const templateId = typeof args.templateId === "string" ? args.templateId.trim() : "";
    if (!widgetId && !templateId) return { name: "移除DIY元件", success: false, error: "widgetId 和 templateId 至少傳一個" };
    const deps = await widgetToolDeps();

    if (widgetId) {
        const widgets = deps.storage.loadWidgets();
        const target = widgets.find((w) => w.id === widgetId);
        if (!target) return { name: "移除DIY元件", success: false, error: `找不到元件例項：${widgetId}` };
        if (!target.type.startsWith("diy-")) return { name: "移除DIY元件", success: false, error: "只允許移除 DIY 元件例項；內建元件請讓使用者自己長按整理。" };
        deps.storage.saveWidgets(deps.storage.removeWidget(widgets, widgetId));
        deps.events.notifyDesktopWidgetsChanged();
        return { name: "移除DIY元件", success: true, data: `例項 ${widgetId} 已移下桌面（模板保留）。` };
    }

    if (!templateId.startsWith("diy-")) return { name: "移除DIY元件", success: false, error: "templateId 必須是 diy- 開頭的 DIY 模板 id" };
    const templates = deps.storage.loadDIYTemplates();
    const idx = templates.findIndex((t) => t.id === templateId);
    if (idx < 0) return { name: "移除DIY元件", success: false, error: `找不到模板：${templateId}` };
    const [removed] = templates.splice(idx, 1);
    deps.storage.saveDIYTemplates(templates);
    const widgets = deps.storage.loadWidgets();
    const remaining = widgets.filter((w) => w.type !== templateId);
    const removedInstances = widgets.length - remaining.length;
    deps.storage.saveWidgets(remaining);
    deps.events.notifyDesktopWidgetsChanged();
    return { name: "移除DIY元件", success: true, data: `模板「${removed.name}」已刪除，同時移除了 ${removedInstances} 個桌面例項。` };
}

// ── Navigation ────────────────────────────────

async function handleNavigate(args: Record<string, unknown>): Promise<ToolResult> {
    const page = args.page as string;
    const subpage = args.subpage as string | undefined;
    const { mascotNavigate } = await import("./mascot-events");
    mascotNavigate(page, subpage);
    return { name: "導航", success: true, data: `已跳轉到 ${page}${subpage ? `:${subpage}` : ""}` };
}

// ── 套件展開管理 ─────────────────────────────

const EXPANDED_STORAGE_KEY = "mascot_expanded_packages_v1";
const MAX_EXPANDED = 2;

function normalizeExpandedPackageIds(ids: unknown): string[] {
    if (!Array.isArray(ids)) return [];
    const validIds = new Set(MASCOT_TOOL_PACKAGES.map((p) => p.id));
    const normalized: string[] = [];
    for (const id of ids) {
        if (typeof id !== "string" || !validIds.has(id)) continue;
        const existing = normalized.indexOf(id);
        if (existing >= 0) normalized.splice(existing, 1);
        normalized.push(id);
    }
    return normalized.slice(-MAX_EXPANDED);
}

export function loadExpandedPackages(): string[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = window.localStorage.getItem(EXPANDED_STORAGE_KEY)
            ?? window.sessionStorage.getItem(EXPANDED_STORAGE_KEY);
        if (!raw) return [];
        const ids = normalizeExpandedPackageIds(JSON.parse(raw));
        if (ids.length > 0 && !window.localStorage.getItem(EXPANDED_STORAGE_KEY)) {
            saveExpandedPackages(ids);
        }
        return ids;
    } catch { return []; }
}

export function saveExpandedPackages(ids: string[]): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(normalizeExpandedPackageIds(ids)));
    } catch {}
}

export function clearExpandedPackages(): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.removeItem(EXPANDED_STORAGE_KEY);
        window.sessionStorage.removeItem(EXPANDED_STORAGE_KEY);
    } catch {}
}

export function touchExpandedPackage(currentIds: string[], packageId: string): string[] {
    const validIds = new Set(MASCOT_TOOL_PACKAGES.map((p) => p.id));
    if (!validIds.has(packageId)) return currentIds;
    const next = currentIds.filter((id) => id !== packageId);
    next.push(packageId);
    return next.slice(-MAX_EXPANDED);
}

/** 套件 label → packageId */
export function findPackageByLabel(label: string): MascotToolPackage | undefined {
    return MASCOT_TOOL_PACKAGES.find((p) => p.label === label);
}
