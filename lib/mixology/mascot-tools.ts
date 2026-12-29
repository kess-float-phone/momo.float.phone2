// lib/mixology/mascot-tools.ts
// 獨家特調 · 小卷工具執行器：桌面助手直寫酒櫃與配方。
//
// 與酒櫃介面同一套儲存與規矩：官方出廠件與入櫃匯入的別人的作品不可修改，
// 匯入的角色卡正文封存（工具也只回元資訊）；刪除刻意不提供——小卷只建不拆，
// 拆東西讓使用者自己在酒櫃裡做（那裡有確認彈窗）。
// 每類材料的寫作規格通過「讀取製作說明」按需取（與人用的委託詞同源派生），
// 這裡只做欄位校驗：校驗口徑嚮導入器（transfer.ts）與編輯器看齊，報錯給到能改的粒度。

import type { ToolResult } from "../tool-executor";
import {
    MIX_KIND_LABELS,
    MIX_SECTION_TITLE_DEFAULTS,
    MIX_SLOT_ORDER,
    createMixId,
    mixPanelLayoutSummary,
    normalizeMixPanelLayout,
    normalizeMixTags,
    type MixCharacterCard,
    type MixCondition,
    type MixFilterRule,
    type MixMaterial,
    type MixMaterialKind,
    type MixSlotEntry,
    type MixTicketVar,
    normalizeMixConnectorNames,
    normalizeMixDialogueButton,
    MIX_CONNECTOR_NAME_RE,
} from "./types";
import {
    MIX_CABINET_UPDATED_EVENT,
    getMixMaterial,
    isMixBuiltinId,
    listMixBuiltins,
    loadMixCabinet,
    loadMixRecipes,
    saveMixMaterial,
    saveMixRecipe,
    findMixConnector,
    loadMixConnectors,
    saveMixConnector,
    deleteMixConnector,
} from "./storage";
import { maskMixUrlSecrets, MIX_CONNECTOR_KEY_PLACEHOLDER, MIX_CONNECTOR_PRESETS, parseMixConnectorHeaders } from "./connectors";

import { buildMixCraftSpec } from "./crafting-guides";
import { isMixCardFreeform, MIX_CARD_FIELD_KEYS, MIX_CARD_PROFILE_FIELDS, MIX_CARD_WORLD_FIELDS, normalizeMixCardProfile } from "./card-freeform";
import { normalizePartCondition } from "./hall-parts";

/** 寫庫成功後通知已開啟的特調 App 重讀列表，否則介面要等使用者自己操作才重新整理 */
function broadcastCabinetUpdated(): void {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(MIX_CABINET_UPDATED_EVENT));
}

/** 是否封存：與酒櫃介面的 isSealedMaterial（mixology-shared.tsx）同一條規矩——
 *  只有「從酒材頁拿來的別人的角色卡」藏正文。不從元件層 import，免得把 UI 拖進 lib。 */
function isSealed(material: MixMaterial): boolean {
    return Boolean(material.imported) && material.kind === "character";
}

const KIND_SET = new Set<string>(MIX_SLOT_ORDER);

function asKind(value: unknown): MixMaterialKind | null {
    return typeof value === "string" && KIND_SET.has(value) ? (value as MixMaterialKind) : null;
}

function text(value: unknown): string {
    return typeof value === "string" ? value : "";
}

/** 來源標註：官方出廠 / 入櫃匯入 / 自建 */
function originOf(material: MixMaterial): string {
    if (isMixBuiltinId(material.id)) return "官方";
    return material.imported ? "匯入（他人作品，不可修改）" : "自建";
}

// ── 列出酒櫃 ─────────────────────────────────────────

export function mixToolListCabinet(args: Record<string, unknown>): ToolResult {
    const NAME = "列出酒櫃";
    const kindArg = args.kind === undefined || args.kind === "" ? null : asKind(args.kind);
    if (args.kind !== undefined && args.kind !== "" && !kindArg) {
        return { name: NAME, success: false, error: `未知材料種類：${String(args.kind)}。可選：${MIX_SLOT_ORDER.join(" / ")}` };
    }
    const cabinet = loadMixCabinet().filter((m) => !kindArg || m.kind === kindArg);
    const builtins = (kindArg ? listMixBuiltins(kindArg) : listMixBuiltins()).slice();
    const lines: string[] = [];
    lines.push(`酒櫃共 ${cabinet.length} 件${kindArg ? `「${MIX_KIND_LABELS[kindArg]}」` : "材料"}，官方出廠件 ${builtins.length} 件。`);
    for (const m of [...cabinet].sort((a, b) => b.updatedAt - a.updatedAt)) {
        lines.push(`· [${m.id}] ${MIX_KIND_LABELS[m.kind]}「${m.name}」（${originOf(m)}）${m.hook ? ` — ${m.hook.slice(0, 40)}` : ""}`);
    }
    for (const m of builtins) {
        lines.push(`· [${m.id}] ${MIX_KIND_LABELS[m.kind]}「${m.name}」（官方）`);
    }
    const recipes = loadMixRecipes();
    if (!kindArg && recipes.length) {
        lines.push(`已有配方 ${recipes.length} 杯：${recipes.map((r) => `「${r.name}」`).join("、")}`);
    }
    return { name: NAME, success: true, data: lines.join("\n") };
}

// ── 讀取材料 ─────────────────────────────────────────

/** 按 id 或名字找材料；名字重名時列出候選讓模型帶 id 再來 */
function findMaterial(args: Record<string, unknown>): { ok?: MixMaterial; err?: string } {
    const id = text(args.id).trim();
    if (id) {
        const m = getMixMaterial(id);
        return m ? { ok: m } : { err: `沒有 id 為 ${id} 的材料。` };
    }
    const name = text(args.name).trim();
    if (!name) return { err: "請傳 id 或 name 之一。" };
    const all = [...loadMixCabinet(), ...listMixBuiltins()];
    const hits = all.filter((m) => m.name === name);
    if (hits.length === 0) return { err: `酒櫃裡沒有叫「${name}」的材料。可先用 列出酒櫃 檢視。` };
    if (hits.length > 1) return { err: `有 ${hits.length} 件材料都叫「${name}」：${hits.map((m) => `[${m.id}] ${MIX_KIND_LABELS[m.kind]}`).join("、")}。請帶 id 再呼叫。` };
    return { ok: hits[0] };
}

function describeMaterial(material: MixMaterial): string {
    const lines: string[] = [];
    lines.push(`[${material.id}] ${MIX_KIND_LABELS[material.kind]}「${material.name}」（${originOf(material)}）`);
    if (material.hook) lines.push(`一句話介紹：${material.hook}`);
    if (material.tags?.length) lines.push(`標籤：${material.tags.join("、")}`);
    const field = (label: string, value: string | undefined) => {
        if (value?.trim()) lines.push(`【${label}】\n${value}`);
    };
    switch (material.kind) {
        case "character": {
            const c = material as MixCharacterCard;
            if (c.charName?.trim() && c.charName.trim() !== c.name) lines.push(`角色名（{{char}}）：${c.charName.trim()}`);
            if (isMixCardFreeform(c)) {
                // 一框式：兩段正文原樣給出（## 小節是作者自己排的），改它要用 profileText / worldText
                lines.push("資料寫法：一框式（profileMode = freeform；改資料請傳 profileText / worldText 整段正文）");
                field("角色資料", c.profileText); field("世界與劇情", c.worldText);
            } else {
                field("基礎資訊", c.baseInfo); field("性格", c.personality); field("外貌", c.appearance);
                field("背景", c.background); field("世界觀", c.worldview); field("初始認知", c.cognition);
                field("關係與身份", c.relations); field("當前劇情", c.plot); field("附加設定", c.extra);
            }
            c.openings.forEach((o, i) => field(`開場白${i + 1}`, o));
            if (c.examples?.length) field("示例對話", c.examples.map((e) => `${e.role}：${e.text}`).join("\n"));
            field("開場畫布", c.canvas);
            break;
        }
        case "persona":
            field("你的名字", material.userName); field("使用者人設", material.content);
            break;
        case "ticket":
            field("輸出契約", material.contract); field("渲染程式碼", material.renderHtml);
            field("預覽示例資料", material.previewRaw);
            field("歷史回傳", material.historyFeed === "all" ? "all（全部輪次回傳）" : material.historyFeed === "none" ? "none（完全不回傳）" : undefined);
            if (material.vars?.length) field("記住的變數", material.vars.map((v) => `${v.name}${v.initial ? `＝${v.initial}` : ""}`).join("、"));
            break;
        case "garnish":
            field("外觀 CSS", material.css);
            break;
        case "encore":
            field("輸出契約", material.contract); field("渲染程式碼", material.renderHtml ?? material.html);
            field("預覽示例資料", material.previewRaw);
            field("歷史回傳", material.historyFeed === "all" ? "all（全部輪次回傳）" : material.historyFeed === "none" ? "none（完全不回傳）" : undefined);
            break;
        case "filter":
            field("清洗規則", material.rules.map((r, i) => `${i + 1}. /${r.find}/ → ${r.replace || "（刪除）"}（${r.mode === "display" ? "僅顯示" : "進上下文"}）`).join("\n"));
            break;
        case "mechanism":
            if (material.trusted) lines.push("執行方式：信任模式（trusted = true，程式碼直接在對局頁面裡執行，用 mix.slot / mix.on 登記坑位與鉤子）");
            field(material.trusted ? "程式碼" : "鉤子邏輯", material.script); field("介面程式碼", material.panelHtml);
            field("擺放", material.layout ? mixPanelLayoutSummary(material.layout) : undefined);
            if (material.dialogueButton?.icon) field("對白按鈕", `${material.dialogueButton.icon}${material.dialogueButton.title ? ` ${material.dialogueButton.title}` : ""}`);
            if (material.connectors?.length) {
                field("需要的聯結器", material.connectors.map((n) => `${n}${findMixConnector(n) ? "（使用者本機已配）" : "（使用者本機未配，需到酒櫃「聯結器」裡建立）"}`).join("\n"));
            }
            break;
        default:
            field(`${MIX_KIND_LABELS[material.kind]}內容`, (material as { content?: string }).content);
    }
    return lines.join("\n");
}

export function mixToolReadMaterial(args: Record<string, unknown>): ToolResult {
    const NAME = "讀取材料";
    const r = findMaterial(args);
    if (!r.ok) return { name: NAME, success: false, error: r.err };
    if (isSealed(r.ok)) {
        return {
            name: NAME, success: true,
            data: `[${r.ok.id}] 角色卡「${r.ok.name}」是從酒材頁入櫃的他人作品，正文封存（與酒櫃介面同規矩），不可讀取或修改。${r.ok.hook ? `\n一句話介紹：${r.ok.hook}` : ""}`,
        };
    }
    return { name: NAME, success: true, data: describeMaterial(r.ok) };
}

// ── 讀取製作說明 ─────────────────────────────────────

export function mixToolReadCraftSpec(args: Record<string, unknown>): ToolResult {
    const NAME = "讀取製作說明";
    const kind = asKind(args.kind);
    if (!kind) return { name: NAME, success: false, error: `請傳材料種類 kind。可選：${MIX_SLOT_ORDER.join(" / ")}` };
    return { name: NAME, success: true, data: buildMixCraftSpec(kind) };
}

// ── 建立 / 更新材料 ──────────────────────────────────

type FieldSpec = { key: string; kinds: MixMaterialKind[] };
/** 各 kind 允許寫入的正文欄位（元資訊 name/hook/tags 全類通用，單獨處理） */
const CONTENT_FIELDS: FieldSpec[] = [
    { key: "content", kinds: ["persona", "preface", "base", "flavor", "glass", "strength", "checklist"] },
    // 序言可整套覆寫各分段標題（物件 {base:"…",character:"…",…}，留空鍵用預設）
    { key: "sectionTitles", kinds: ["preface"] },
    { key: "userName", kinds: ["persona"] },
    { key: "baseInfo", kinds: ["character"] },
    { key: "personality", kinds: ["character"] },
    { key: "appearance", kinds: ["character"] },
    { key: "background", kinds: ["character"] },
    { key: "worldview", kinds: ["character"] },
    { key: "cognition", kinds: ["character"] },
    { key: "relations", kinds: ["character"] },
    { key: "plot", kinds: ["character"] },
    { key: "extra", kinds: ["character"] },
    // 一框式資料：profileMode="freeform" 時兩段正文各一個欄位，上面九個分框欄位不再使用
    { key: "profileMode", kinds: ["character"] },
    { key: "profileText", kinds: ["character"] },
    { key: "worldText", kinds: ["character"] },
    { key: "canvas", kinds: ["character"] },
    { key: "openings", kinds: ["character"] },
    { key: "examples", kinds: ["character"] },
    { key: "contract", kinds: ["ticket", "encore"] },
    { key: "renderHtml", kinds: ["ticket", "encore"] },
    { key: "previewRaw", kinds: ["ticket", "encore"] },
    { key: "historyFeed", kinds: ["ticket", "encore"] },
    { key: "vars", kinds: ["ticket"] },
    { key: "css", kinds: ["garnish"] },
    { key: "rules", kinds: ["filter"] },
    { key: "script", kinds: ["mechanism"] },
    { key: "panelHtml", kinds: ["mechanism"] },
    { key: "layout", kinds: ["mechanism"] },
    // 介面要用的聯結器名字（字串陣列）；mix.call 只放行宣告過的
    { key: "connectors", kinds: ["mechanism"] },
    // 對白按鈕（舊寫法，仍認）：{icon, title}。新寫法是介面程式碼裡 window.mix.dialogueButton({icon,title}) 登記
    { key: "dialogueButton", kinds: ["mechanism"] },
    // 信任模式：程式碼直接在頁面裡跑（不進沙盒）
    { key: "trusted", kinds: ["mechanism"] },
];

function normalizeOpenings(value: unknown): string[] | { err: string } {
    if (!Array.isArray(value)) return { err: "openings 必須是字串陣列，每個元素一條開場白。" };
    const list = value.filter((o): o is string => typeof o === "string" && Boolean(o.trim())).map((o) => o.trim());
    return list;
}

function normalizeExamples(value: unknown): { role: "user" | "char"; text: string }[] | { err: string } {
    if (!Array.isArray(value)) return { err: 'examples 必須是陣列，元素形如 {"role":"user"|"char","text":"…"}。' };
    const out: { role: "user" | "char"; text: string }[] = [];
    for (const item of value) {
        const role = (item as Record<string, unknown>)?.role;
        const t = (item as Record<string, unknown>)?.text;
        if ((role !== "user" && role !== "char") || typeof t !== "string" || !t.trim()) {
            return { err: 'examples 裡有不合法的元素：role 只能是 "user" 或 "char"，text 不能為空。' };
        }
        out.push({ role, text: t.trim() });
    }
    return out;
}

function normalizeVars(value: unknown): MixTicketVar[] | { err: string } {
    if (!Array.isArray(value)) return { err: 'vars 必須是陣列，元素形如 {"name":"好感度","initial":"50"}。' };
    const out: MixTicketVar[] = [];
    for (const item of value) {
        const name = text((item as Record<string, unknown>)?.name).trim();
        if (!name) return { err: "vars 裡有缺 name 的元素。" };
        const rawInitial = (item as Record<string, unknown>)?.initial;
        const initial = (typeof rawInitial === "number" ? String(rawInitial) : text(rawInitial)).trim();
        out.push(initial ? { name, initial } : { name });
    }
    return out;
}

function normalizeRules(value: unknown): MixFilterRule[] | { err: string } {
    if (!Array.isArray(value) || value.length === 0) return { err: 'rules 必須是非空陣列，元素形如 {"find":"…","replace":"…","mode":"display"|"context"}。' };
    const out: MixFilterRule[] = [];
    for (const [i, item] of value.entries()) {
        const record = item as Record<string, unknown>;
        const find = text(record?.find);
        const mode = record?.mode;
        if (!find.trim()) return { err: `第 ${i + 1} 條規則缺 find。` };
        if (mode !== "display" && mode !== "context") return { err: `第 ${i + 1} 條規則的 mode 必須是 "display"（僅顯示）或 "context"（進上下文）。` };
        try {
            new RegExp(find, "g");
        } catch {
            return { err: `第 ${i + 1} 條規則的正則編譯失敗：${find}（不要帶斜槓定界符或反引號）。` };
        }
        out.push({ find, replace: text(record?.replace), mode });
    }
    return out;
}

/** 用歸一後的資料欄位整組換掉 target 上的（歸一時清掉的欄位不能留在原物件上） */
function replaceCardProfile(target: Record<string, unknown>, source: Record<string, unknown>): void {
    const next = normalizeMixCardProfile(source as unknown as MixCharacterCard) as unknown as Record<string, unknown>;
    for (const key of [...MIX_CARD_FIELD_KEYS, "profileMode", "profileText", "worldText"] as const) {
        if (next[key] === undefined) delete target[key];
        else target[key] = next[key];
    }
}

/** 把工具引數裡的正文欄位並進材料物件；返回錯誤資訊或 null */
function applyContentFields(target: Record<string, unknown>, kind: MixMaterialKind, args: Record<string, unknown>): string | null {
    // 一框式切回分框：先把既有正文換算成分框，再套這次要改的欄位，沒改到的段落才不會不見
    if (kind === "character" && args.profileMode === "form" && target.profileMode === "freeform") {
        replaceCardProfile(target, { ...target, profileMode: "form" });
    }
    for (const spec of CONTENT_FIELDS) {
        if (args[spec.key] === undefined) continue;
        if (!spec.kinds.includes(kind)) {
            return `欄位 ${spec.key} 不屬於${MIX_KIND_LABELS[kind]}（它屬於：${spec.kinds.map((k) => MIX_KIND_LABELS[k]).join("/")}）。`;
        }
        switch (spec.key) {
            case "openings": {
                const r = normalizeOpenings(args[spec.key]);
                if (!Array.isArray(r)) return r.err;
                target.openings = r;
                break;
            }
            case "examples": {
                const r = normalizeExamples(args[spec.key]);
                if (!Array.isArray(r)) return r.err;
                target.examples = r;
                break;
            }
            case "vars": {
                const r = normalizeVars(args[spec.key]);
                if (!Array.isArray(r)) return r.err;
                target.vars = r;
                break;
            }
            case "rules": {
                const r = normalizeRules(args[spec.key]);
                if (!Array.isArray(r)) return r.err;
                target.rules = r;
                break;
            }
            case "layout": {
                const normalized = normalizeMixPanelLayout(args[spec.key]);
                if (!normalized) return 'layout 必須是擺放物件，如 {"slot":"inputbar-left","icon":"🎲","autoHeight":true}。';
                target.layout = normalized;
                break;
            }
            case "trusted": {
                const v = args[spec.key];
                if (v !== true && v !== false) return "trusted 只能是 true（信任模式：程式碼直接在頁面裡執行）或 false（沙盒）。";
                if (v) target.trusted = true; else delete target.trusted;
                break;
            }
            case "dialogueButton": {
                const raw = args[spec.key];
                if (raw === null || raw === "" || raw === false) { delete target.dialogueButton; break; }
                const button = normalizeMixDialogueButton(raw);
                if (!button) return 'dialogueButton 必須是 {"icon":"🔊","title":"朗讀這句"}（icon 必填，一兩個 emoji 或單字）；傳 null 取消。';
                target.dialogueButton = button;
                break;
            }
            case "connectors": {
                const raw = args[spec.key];
                const names = normalizeMixConnectorNames(raw);
                // 只有空陣列、空字串、null 是「清掉」；給了東西卻認不出任何名字就原樣保留
                const clearing = raw === null || (Array.isArray(raw) ? !raw.length : typeof raw === "string" && !raw.trim());
                if (!clearing && !names.length) {
                    return "connectors 必須是名字陣列，名字只能用小寫字母、數字、-、_（如 [\"tts\"]）。";
                }
                if (names.length) target.connectors = names;
                else delete target.connectors;
                break;
            }
            case "sectionTitles": {
                const raw = args[spec.key];
                const keys = Object.keys(MIX_SECTION_TITLE_DEFAULTS);
                const usage = `sectionTitles 必須是物件，如 {"base":"扮演總綱"}；可用的鍵：${keys.join(" / ")}。`;
                if (!raw || typeof raw !== "object" || Array.isArray(raw)) return usage;
                const entries = Object.entries(raw as Record<string, unknown>);
                if (entries.some(([key, value]) => !keys.includes(key) || typeof value !== "string")) return usage;
                if (entries.length) target.sectionTitles = Object.fromEntries(entries);
                else delete target.sectionTitles;
                break;
            }
            case "historyFeed": {
                const v = args[spec.key];
                if (v !== "latest" && v !== "all" && v !== "none") return 'historyFeed 只能是 "latest"（只回傳最近一輪，預設）、"all"（全部輪次回傳）或 "none"（完全不回傳）。';
                if (v === "latest") delete target.historyFeed;
                else target.historyFeed = v;
                break;
            }
            case "profileMode": {
                const v = args[spec.key];
                if (v !== "form" && v !== "freeform") return 'profileMode 只能是 "form"（分框填寫，預設）或 "freeform"（一框式：角色資料 / 世界與劇情各一段正文）。';
                target.profileMode = v;
                break;
            }
            default: {
                const value = args[spec.key];
                if (typeof value !== "string") return `欄位 ${spec.key} 必須是字串。`;
                target[spec.key] = value;
            }
        }
    }
    if (kind === "character") {
        // 資料模式歸一：傳了整段正文而沒說模式，就視為改用一框式；
        // 一框式的卡再傳分框欄位會被靜默忽略，所以直接拒絕並指路。
        const gaveText = args.profileText !== undefined || args.worldText !== undefined;
        // 分框的卡：那一段已經有分框內容時，整段正文會被丟掉（還沒有的話歸一時會拆進分框）
        const ignored = (key: string, fields: { key: string }[]) =>
            Boolean(text(args[key]).trim()) && fields.some((f) => text(target[f.key]).trim());
        if (args.profileMode === "form" && (ignored("profileText", MIX_CARD_PROFILE_FIELDS) || ignored("worldText", MIX_CARD_WORLD_FIELDS))) {
            return `profileText / worldText 只在一框式生效。分框的卡請傳 ${MIX_CARD_FIELD_KEYS.join("/")}，或改傳 profileMode:"freeform"。`;
        }
        if (gaveText && args.profileMode === undefined && target.profileMode !== "freeform") target.profileMode = "freeform";
        const gaveFields = MIX_CARD_FIELD_KEYS.filter((key) => args[key] !== undefined);
        if (target.profileMode === "freeform" && gaveFields.length) {
            return `這張卡的資料是一框式的，${gaveFields.join("/")} 這些分框欄位不會生效。請改傳 profileText（角色資料整段）/ worldText（世界與劇情整段），或先傳 profileMode:"form" 切回分框再改。`;
        }
        replaceCardProfile(target, target);
    }
    return null;
}

/** 封面來源校驗：圖床/遠端 URL 或 dataURL，別的（本地路徑、編造的短串）拒收 */
function normalizeCover(value: unknown): string | { err: string } {
    const cover = text(value).trim();
    if (/^https?:\/\//.test(cover) || cover.startsWith("data:image/")) return cover;
    return { err: "cover 必須是 http(s) 圖片地址（可用影像處理套件上傳圖床取得）或 data:image/ 開頭的 dataURL。" };
}

/**
 * 質量提示：不攔儲存，但把偏薄的地方點出來寫進成功返回——
 * 使用指南要求小卷看到質量提示必須跟進補足，這是防偷懶的軟引導側。
 */
function qualityHints(material: Record<string, unknown>, kind: MixMaterialKind): string {
    if (kind === "ticket") {
        const contract = typeof material.contract === "string" ? material.contract.trim().length : 0;
        if (contract > 0 && contract < 300)
            return `\n質量提示（建議用 更新材料 補足）：\n- 輸出契約只有 ${contract} 字，撐不起有血肉的狀態列——整卡通常 6~10 項、描述項要求帶細節的完整句、配一兩個長文小節（見製作說明的資訊量要求）`;
        return "";
    }
    if (kind === "encore") {
        const contract = typeof material.contract === "string" ? material.contract.trim().length : 0;
        if (contract > 0 && contract < 300)
            return `\n質量提示（建議用 更新材料 補足）：\n- 輸出契約只有 ${contract} 字——小劇場是玩家等生成時讀的加餐，契約要把每輪的內容量逼到微型作品級（成篇的社交帖樓層/完整一幕短劇，十來行兩三百字起步，見製作說明），三五行的加演等於沒演`;
        return "";
    }
    if (kind !== "character") return "";
    const hints: string[] = [];
    const len = (key: string) => (typeof material[key] === "string" ? (material[key] as string).trim().length : 0);
    const openings = Array.isArray(material.openings) ? material.openings.length : 0;
    if (openings < 2) hints.push("開場白只有一條，按規格寫 2~3 條不同切入供玩家挑選");
    if (Array.isArray(material.openings)) {
        const thin = (material.openings as unknown[]).filter((o) => typeof o === "string" && o.trim().length > 0 && o.trim().length < 300).length;
        if (thin > 0) hints.push(`有 ${thin} 條開場白不足 300 字——每條四五百字起步，場景、動作、對白、內心鋪成完整一幕，並用正文標記（「」對白、*…*心聲、【】場景行）書寫`);
    }
    const examples = Array.isArray(material.examples) ? material.examples.length : 0;
    if (examples < 6) hints.push(`示例對話只有 ${Math.floor(examples / 2)} 輪，建議補到 3~5 輪錨定文風`);
    const canvas = len("canvas");
    if (!canvas) hints.push("沒有開場畫布——按「畫布製作規格」補一份完整門面頁");
    else if (canvas < 6000) hints.push(`開場畫布只有 ${canvas} 字元，體量不夠——畫布是一整頁好幾屏長的門面長頁（通常 4~5 個模組，模組內可用摺疊/點選互動收納內容），把每個模組做深做厚，別縮水成一張資訊卡`);
    if (material.profileMode === "freeform") {
        // 一框式看整段：兩段各自的體量約等於分框時四五個框的總和
        for (const [key, label] of [["profileText", "角色資料"], ["worldText", "世界與劇情"]] as const) {
            if (len(key) === 0) hints.push(`${label}還空著`);
            else if (len(key) < 240) hints.push(`${label}偏薄（${len(key)} 字），用 ## 小節分開寫性格/背景/世界觀/關係等，各自用具體細節撐起來`);
        }
    } else {
        for (const [key, label] of [["personality", "性格"], ["background", "背景"], ["worldview", "世界觀"], ["relations", "關係與身份"]] as const) {
            if (len(key) === 0) hints.push(`${label}還空著`);
            else if (len(key) < 60) hints.push(`${label}偏薄（${len(key)} 字），用具體行為細節撐起來`);
        }
    }
    return hints.length ? `\n質量提示（建議用 更新材料 補足）：\n- ${hints.join("\n- ")}` : "";
}

/** 成品校驗：與匯入器/編輯器同口徑，缺什麼說什麼 */
function validateMaterial(material: Record<string, unknown>, kind: MixMaterialKind): string | null {
    const has = (key: string) => typeof material[key] === "string" && (material[key] as string).trim().length > 0;
    switch (kind) {
        case "character":
            if (!Array.isArray(material.openings) || material.openings.length === 0) return "角色卡至少要有一條開場白（openings），否則開不了局。";
            return null;
        case "persona": case "preface": case "base": case "flavor": case "glass": case "strength": case "checklist":
            if (!has("content")) return `${MIX_KIND_LABELS[kind]}缺正文（content）。`;
            return null;
        case "ticket":
            if (!has("contract")) return "小票缺輸出契約（contract）。";
            if (!has("renderHtml")) return "小票缺渲染程式碼（renderHtml）。";
            return null;
        case "garnish":
            if (!has("css")) return "外觀缺 CSS（css）。";
            return null;
        case "encore":
            if (!has("renderHtml")) return "尾調缺渲染程式碼（renderHtml）。";
            return null;
        case "filter":
            if (!Array.isArray(material.rules) || material.rules.length === 0) return "濾網至少要有一條規則（rules）。";
            return null;
        case "mechanism":
            if (material.trusted === true && !has("script")) return "信任模式的機括必須有 script（程式碼在頁面裡執行，用 mix.slot / mix.on 登記坑位與鉤子）。";
            if (!has("script") && !has("panelHtml")) return "機括的鉤子邏輯（script）與介面程式碼（panelHtml）至少要寫一樣。";
            return null;
    }
}

export function mixToolCreateMaterial(args: Record<string, unknown>): ToolResult {
    const NAME = "建立材料";
    const kind = asKind(args.kind);
    if (!kind) return { name: NAME, success: false, error: `請傳材料種類 kind。可選：${MIX_SLOT_ORDER.join(" / ")}` };
    const name = text(args.name).trim();
    if (!name) return { name: NAME, success: false, error: "請傳材料名 name。" };

    const now = Date.now();
    const material: Record<string, unknown> = { id: createMixId("mixmat"), kind, name, createdAt: now, updatedAt: now };
    if (kind === "character") {
        material.charName = text(args.charName).trim() || name;
        material.openings = [];
    }
    const hook = text(args.hook).trim();
    if (hook) material.hook = hook;
    const tags = normalizeMixTags(args.tags);
    if (tags.length) material.tags = tags;
    if (args.cover !== undefined) {
        // 封面只有角色卡收：其餘種類的列表封面由渲染效果自動生成，不落庫、也不上傳
        if (kind !== "character") return { name: NAME, success: false, error: "只有角色卡需要 cover——小票/裝飾/尾調的列表封面由渲染效果自動生成，不接受封面圖。" };
        const cover = normalizeCover(args.cover);
        if (typeof cover !== "string") return { name: NAME, success: false, error: cover.err };
        material.cover = cover;
    }

    const fieldErr = applyContentFields(material, kind, args);
    if (fieldErr) return { name: NAME, success: false, error: fieldErr };
    const invalid = validateMaterial(material, kind);
    if (invalid) return { name: NAME, success: false, error: invalid };

    saveMixMaterial(material as unknown as MixMaterial);
    broadcastCabinetUpdated();
    return {
        name: NAME, success: true,
        data: `已把${MIX_KIND_LABELS[kind]}「${name}」放進酒櫃（id: ${material.id}）。使用者可在獨家特調 App 的酒櫃裡檢視詳情與效果預覽，然後去吧檯配成特調開局。${qualityHints(material, kind)}`,
    };
}

export function mixToolUpdateMaterial(args: Record<string, unknown>): ToolResult {
    const NAME = "更新材料";
    const r = findMaterial(args);
    if (!r.ok) return { name: NAME, success: false, error: r.err };
    const existing = r.ok;
    if (isMixBuiltinId(existing.id)) return { name: NAME, success: false, error: "官方出廠件不可修改。可以參考它另建一件新材料。" };
    if (existing.imported) return { name: NAME, success: false, error: "入櫃匯入的他人作品不可修改（與酒櫃介面同規矩）。可以另建一件自己的材料。" };
    if (args.kind !== undefined && asKind(args.kind) !== existing.kind) {
        return { name: NAME, success: false, error: `材料種類不能改（這件是${MIX_KIND_LABELS[existing.kind]}）。要換類請另建。` };
    }

    const next: Record<string, unknown> = { ...existing };
    const changed: string[] = [];
    const newName = text(args.name).trim();
    if (newName && newName !== existing.name) {
        next.name = newName;
        if (existing.kind === "character") {
            // 角色名原本跟卡名不同的（另取過本名），改卡名不動它
            const current = (existing as MixCharacterCard).charName?.trim();
            next.charName = text(args.charName).trim() || (current && current !== existing.name ? current : newName);
        }
        changed.push("name");
    } else if (existing.kind === "character" && text(args.charName).trim()) {
        next.charName = text(args.charName).trim();
        changed.push("charName");
    }
    if (args.hook !== undefined) { next.hook = text(args.hook).trim(); changed.push("hook"); }
    if (args.tags !== undefined) { next.tags = normalizeMixTags(args.tags); changed.push("tags"); }
    if (args.cover !== undefined) {
        if (existing.kind !== "character") return { name: NAME, success: false, error: "只有角色卡需要 cover——小票/裝飾/尾調的列表封面由渲染效果自動生成，不接受封面圖。" };
        const cover = normalizeCover(args.cover);
        if (typeof cover !== "string") return { name: NAME, success: false, error: cover.err };
        next.cover = cover;
        changed.push("cover");
    }

    const before = JSON.stringify(next);
    const fieldErr = applyContentFields(next, existing.kind, args);
    if (fieldErr) return { name: NAME, success: false, error: fieldErr };
    for (const spec of CONTENT_FIELDS) {
        if (args[spec.key] !== undefined && spec.kinds.includes(existing.kind)) changed.push(spec.key);
    }
    if (!changed.length && before === JSON.stringify(next)) {
        return { name: NAME, success: false, error: "沒有傳任何要修改的欄位。" };
    }
    const invalid = validateMaterial(next, existing.kind);
    if (invalid) return { name: NAME, success: false, error: invalid };

    saveMixMaterial(next as unknown as MixMaterial);
    broadcastCabinetUpdated();
    return { name: NAME, success: true, data: `已更新${MIX_KIND_LABELS[existing.kind]}「${next.name}」的：${[...new Set(changed)].join("、")}。${qualityHints(next, existing.kind)}` };
}

// ── 儲存配方 ─────────────────────────────────────────

const SINGLE_KINDS: MixMaterialKind[] = ["character", "persona", "preface"];

export function mixToolSaveRecipe(args: Record<string, unknown>): ToolResult {
    const NAME = "儲存配方";
    const name = text(args.name).trim();
    if (!name) return { name: NAME, success: false, error: "請給這杯特調起個名（name）。" };
    const slotsArg = args.slots;
    if (!Array.isArray(slotsArg) || slotsArg.length === 0) {
        return { name: NAME, success: false, error: 'slots 必須是非空陣列，元素形如 {"kind":"character","material":"材料名或id","when":{…可選生效條件}}。' };
    }

    const slots: Partial<Record<MixMaterialKind, MixSlotEntry[]>> = {};
    const picked: string[] = [];
    for (const [i, item] of slotsArg.entries()) {
        const record = item as Record<string, unknown>;
        const kind = asKind(record?.kind);
        if (!kind) return { name: NAME, success: false, error: `第 ${i + 1} 個槽位的 kind 不合法。可選：${MIX_SLOT_ORDER.join(" / ")}` };
        const ref = text(record?.material).trim();
        if (!ref) return { name: NAME, success: false, error: `第 ${i + 1} 個槽位缺 material（材料名或 id）。` };
        const found = findMaterial({ id: ref, name: ref });
        // 不是編號就當名字找；重名時回報的是按名字找到的候選
        const resolved = found.ok ? found : findMaterial({ name: ref });
        const material = resolved.ok;
        if (!material) return { name: NAME, success: false, error: `第 ${i + 1} 個槽位：${resolved.err ?? `找不到「${ref}」`}` };
        if (material.kind !== kind) {
            return { name: NAME, success: false, error: `第 ${i + 1} 個槽位：「${material.name}」是${MIX_KIND_LABELS[material.kind]}，不是${MIX_KIND_LABELS[kind]}。` };
        }
        const entries = slots[kind] ?? (slots[kind] = []);
        if (SINGLE_KINDS.includes(kind) && entries.length >= 1) {
            return { name: NAME, success: false, error: `${MIX_KIND_LABELS[kind]}槽位只放 1 件。` };
        }
        const entry: MixSlotEntry = { materialId: material.id };
        if (record?.when !== undefined && !SINGLE_KINDS.includes(kind)) {
            const when = normalizePartCondition(record.when);
            if (!when) {
                return { name: NAME, success: false, error: `第 ${i + 1} 個槽位的生效條件不合法。支援：{"type":"turn","after":N} / {"type":"var","name":"…","op":">=","value":"…"} / {"type":"keyword","words":["…"],"within":N} / {"type":"chance","percent":N}。` };
            }
            entry.when = when as MixCondition;
        }
        entries.push(entry);
        picked.push(`${MIX_KIND_LABELS[kind]}「${material.name}」`);
    }
    if (!slots.character?.length) return { name: NAME, success: false, error: "配方必須有一張角色卡，否則開不了局。" };

    const sameName = loadMixRecipes().filter((r) => r.name === name && !r.imported);
    if (sameName.length > 1) {
        return { name: NAME, success: false, error: `吧檯裡有 ${sameName.length} 杯自建特調都叫「${name}」，分不出要改哪一杯，沒有儲存。請使用者先到獨家特調刪掉多的那杯，或換一個名字另存。` };
    }
    const existing = sameName[0];
    const now = Date.now();
    saveMixRecipe({
        ...(existing ?? { id: createMixId("mixrec"), createdAt: now, updatedAt: now }),
        name,
        slots,
        imported: undefined,
    });
    broadcastCabinetUpdated();
    return {
        name: NAME, success: true,
        data: `${existing ? "已更新" : "已調好"}特調「${name}」：${picked.join(" + ")}。使用者在獨家特調 App 的吧檯就能選它開局。`,
    };
}

// ── 聯結器 ──────────────────────────────────────────
// 聯結器是使用者自己的外部介面配置（機括介面用 mix.call 請宿主代調）。
// 小卷可以替使用者把聯結器建好（預設一鍵、或自己寫地址與模板），但金鑰留佔位——
// 金鑰不該經過對話與模型，使用者到酒櫃「聯結器」裡粘上即可。

/** 請求頭裡的金鑰打碼：只告訴模型有沒有、是不是還留著佔位，不回真實值 */
function describeConnectorHeaders(headers: Record<string, string>): string {
    return Object.entries(headers)
        .map(([key, value]) => {
            const secret = /authorization|cookie|key|token|secret/i.test(key);
            if (!secret) return `${key}: ${value}`;
            return `${key}: ${value.includes(MIX_CONNECTOR_KEY_PLACEHOLDER) ? "（金鑰還是佔位，待使用者填寫）" : "（已填，不顯示）"}`;
        })
        .join("；");
}

export function mixToolListConnectors(): ToolResult {
    const NAME = "列出聯結器";
    const list = loadMixConnectors();
    const lines: string[] = [];
    lines.push(`本機聯結器 ${list.length} 個。`);
    for (const c of list) {
        lines.push(`· ${c.name}${c.note ? `（${c.note}）` : ""} — ${c.method} ${maskMixUrlSecrets(c.url)}，響應 ${c.response}${c.preset ? `，預設 ${c.preset}` : ""}`);
        if (Object.keys(c.headers).length) lines.push(`　請求頭：${describeConnectorHeaders(c.headers)}`);
    }
    lines.push(`可用預設：${MIX_CONNECTOR_PRESETS.map((p) => `${p.id}（${p.label}）`).join("、")}。`);
    lines.push("官方機括「朗讀」需要一個叫 tts 的聯結器：裝上它，對局裡每句對白後面就有一顆喇叭，點一下念這句。");
    return { name: NAME, success: true, data: lines.join("\n") };
}

type HeadersArg = { headers: Record<string, string> } | { err: string };
function normalizeHeadersArg(value: unknown): HeadersArg {
    if (value === undefined) return { headers: {} };
    if (typeof value === "string") return { headers: parseMixConnectorHeaders(value) };
    if (!value || typeof value !== "object" || Array.isArray(value)) return { err: 'headers 必須是物件 {"名字":"值"} 或一行一條「名字: 值」的文本。' };
    const out: Record<string, string> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        const name = key.trim();
        if (!name) continue;
        if (typeof raw !== "string") return { err: `請求頭 ${name} 的值必須是字串。` };
        out[name] = raw;
    }
    return { headers: out };
}

export function mixToolSaveConnector(args: Record<string, unknown>): ToolResult {
    const NAME = "建立聯結器";
    const presetId = text(args.preset).trim();
    const preset = presetId ? MIX_CONNECTOR_PRESETS.find((p) => p.id === presetId) : null;
    if (presetId && !preset) {
        return { name: NAME, success: false, error: `沒有叫 ${presetId} 的預設。可選：${MIX_CONNECTOR_PRESETS.map((p) => p.id).join(" / ")}` };
    }
    const built = preset?.build();
    const name = (text(args.name).trim() || built?.name || "").toLowerCase();
    if (!MIX_CONNECTOR_NAME_RE.test(name)) {
        return { name: NAME, success: false, error: "name 只能用小寫字母、數字、-、_，以字母或數字開頭，最長 32 位（如 tts）。" };
    }
    const url = text(args.url).trim() || built?.url || "";
    try {
        const parsed = new URL(url.replace(/\{\{[^}]*\}\}/g, "x"));
        if (!/^https?:$/.test(parsed.protocol)) throw new Error("bad");
    } catch {
        return { name: NAME, success: false, error: "url 要是完整的 http(s) 地址（用預設可不傳）。" };
    }
    const headersArg = normalizeHeadersArg(args.headers);
    if ("err" in headersArg) return { name: NAME, success: false, error: headersArg.err };
    const headers = Object.keys(headersArg.headers).length ? headersArg.headers : built?.headers ?? {};
    const method = args.method === "GET" ? "GET" : args.method === "POST" || args.method === undefined ? (built?.method ?? "POST") : null;
    if (!method) return { name: NAME, success: false, error: 'method 只能是 "POST" 或 "GET"。' };
    const response = args.response === undefined ? (built?.response ?? "json") : args.response;
    if (response !== "json" && response !== "text" && response !== "blob") {
        return { name: NAME, success: false, error: 'response 只能是 "json"（解析成物件）、"text" 或 "blob"（二進位制轉 data: URL）。' };
    }
    const body = args.body === undefined ? (built?.body ?? "") : text(args.body);
    if (method === "POST" && !body.trim() && !preset) {
        return { name: NAME, success: false, error: "POST 聯結器需要 body 請求體模板（{{參數名}} 佔位，可寫 {{參數名|預設值}}）。" };
    }

    const existing = findMixConnector(name);
    if (existing && args.overwrite !== true) {
        return { name: NAME, success: false, error: `已經有叫「${name}」的聯結器了。要覆蓋請再傳 overwrite: true；要保留就換個名字。` };
    }
    const note = text(args.note).trim() || built?.note;
    saveMixConnector({
        id: existing?.id ?? createMixId("mixconn"),
        name,
        note: note || undefined,
        url,
        method,
        headers,
        body,
        response,
        preset: preset?.id ?? existing?.preset,
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
    });
    const placeholder = Object.values(headers).some((v) => v.includes(MIX_CONNECTOR_KEY_PLACEHOLDER));
    return {
        name: NAME, success: true,
        data: `聯結器「${name}」已${existing ? "更新" : "建立"}（${method} ${maskMixUrlSecrets(url)}）。`
            + (placeholder
                ? "\n金鑰還是佔位：請提醒使用者到 獨家特調 → 酒櫃 → 右上角「聯結器」→ 點開這一條，把請求頭裡的「你的金鑰」換成自己的 API Key 並儲存（可點「發一次試試」驗證）。不要向用戶索要金鑰，金鑰不經過對話。"
                : "\n使用者可到 獨家特調 → 酒櫃 → 「聯結器」裡檢視或試呼叫。"),
    };
}

export function mixToolDeleteConnector(args: Record<string, unknown>): ToolResult {
    const NAME = "刪除聯結器";
    const name = text(args.name).trim().toLowerCase();
    const existing = name ? findMixConnector(name) : null;
    if (!existing) return { name: NAME, success: false, error: `本機沒有叫「${name || "（空）"}」的聯結器。可先用 列出聯結器 檢視。` };
    deleteMixConnector(existing.id);
    return { name: NAME, success: true, data: `聯結器「${name}」已刪除。用到它的機括呼叫時會提示使用者重新建立。` };
}
