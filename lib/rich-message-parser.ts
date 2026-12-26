/**
 * Shared rich-media message parser.
 *
 * Parse order:
 *   1. parseStateValues() → extract [好感度:72] etc.
 *   2. Extract [狀態列]...[/狀態列] display-only status panel
 *   3. Extract [內心]...[/內心] inner monologue
 *   4. split(/\n\n+/) → split by double newlines
 *   5. Parse each segment for rich-media markers (direct matching, no placeholders)
 */

import type { ChatMessage } from "./chat-storage";
import type { StateValue } from "./chat-storage";
import { parseStateValues, mergeStateValues } from "./state-value-parser";
import { stripActionShells } from "./action-parser";
import { stripTextToolDirectives } from "./text-tool-protocol";
import { splitChatLines, splitParagraphs } from "./chat-bubble-split";
import {
    formatCustomAppDirectiveSummary,
    getCustomAppDirectiveSyntaxHead,
    loadCustomAppChatDirectives,
    splitCustomAppDirectiveArgs,
    type RegisteredCustomAppChatDirective,
} from "./custom-app-chat-directives";

// ── Types ──────────────────────────────────────────────

export interface ParsedMessagePart {
    content: string;
    mediaType?: ChatMessage["mediaType"];
    mediaData?: ChatMessage["mediaData"];
}

export interface ParsedAIResponse {
    parts: ParsedMessagePart[];
    /** 與歷史合併後的完整狀態快照（用於狀態鏈傳遞與下一輪提示詞） */
    stateValues: StateValue[];
    /** 本輪回覆實際輸出的狀態值（未合併歷史；漏輸出時為空，內心卡片按此渲染） */
    freshStateValues: StateValue[];
    statusPanel: string;
    innerMonologue: string;
    /** 角色在回覆中主動設定的“TA 給使用者的備註”；控制標記本身不展示。 */
    characterRemarkForUser?: string;
}

// ── Rich-media patterns (non-global, for single match with index) ──

// 零寬空格/BOM 等不可見字元不屬於 \s，trim() 刪不掉；模型輸出在媒體標記後夾帶
// 這類字元時，會被切成一個"非空但渲染不可見"的段落，最終顯示成一個空氣泡。
// 不能直接從內容裡刪除這些字元——U+200D 是組合 emoji 的連線符，U+200C 在部分
// 文字裡有語義——所以只在"判空"時把它們視同空白。
const INVISIBLE_OR_WHITESPACE_ONLY_RE = new RegExp(
    "^[\\s\\u00AD\\u034F\\u180E\\u200B-\\u200F\\u2060-\\u2064\\uFEFF]*$",
);

/** 內容是否沒有任何可見字元（空串、空白、零寬字元/BOM 等的任意組合） */
export function isInvisibleOrWhitespaceOnly(text: string): boolean {
    return INVISIBLE_OR_WHITESPACE_ONLY_RE.test(text);
}

const C = "\\s*[：:]\\s*"; // half-width or full-width colon, allowing surrounding spaces

function parseMuteMinutes(num?: string, unit?: string): number {
    const n = parseInt(num || "", 10);
    if (!Number.isFinite(n) || n <= 0) return 10;
    if (unit === "天") return n * 1440;
    if (unit === "小時") return n * 60;
    return n;
}

const RICH_PATTERNS: {
    regex: RegExp;
    build: (m: RegExpMatchArray) => ParsedMessagePart;
}[] = [
    {
        // 3段格式：[紅包:金額:個數:留言]
        regex: new RegExp(`\\[(?:紅包|红包)${C}(\\d+(?:\\.\\d+)?)${C}(\\d+)${C}([^\\]]*)\\]`),
        build: (m) => ({
            content: "",
            mediaType: "red_packet",
            mediaData: { amount: parseFloat(m[1]), count: parseInt(m[2], 10), label: m[3] || "恭喜發財", status: "pending" },
        }),
    },
    {
        // 2段格式（向後相容）：[紅包:金額:留言]
        regex: new RegExp(`\\[(?:紅包|红包)${C}(\\d+(?:\\.\\d+)?)${C}([^\\]]*)\\]`),
        build: (m) => ({
            content: "",
            mediaType: "red_packet",
            mediaData: { amount: parseFloat(m[1]), count: 1, label: m[2] || "恭喜發財", status: "pending" },
        }),
    },
    {
        // 相容兩種格式：[轉賬:金額:留言] (1:1) 和 [轉賬:金額:留言:轉賬人:收款人] (群聊)
        regex: /\[(?:轉賬|轉帳|转账)[：:](\d+(?:\.\d+)?)[：:]([^\]：:]*?)(?:[：:]([^\]：:]*?)[：:]([^\]]*?))?\]/,
        build: (m) => ({
            content: "",
            mediaType: "transfer",
            mediaData: {
                amount: parseFloat(m[1]),
                label: m[2]?.trim() || "轉賬",
                status: "pending" as const,
                senderName: m[3]?.trim() || "",
                recipientName: m[4]?.trim() || "",
            },
        }),
    },
    {
        // [代付請求:總金額:商品名/詳情/價格/數量; 商品名/詳情/價格/數量]
        regex: /\[(?:代付請求|代付请求)[：:](\d+(?:\.\d+)?)[：:]([^\]]+)\]/,
        build: (m) => ({
            content: "",
            mediaType: "payment_request" as const,
            mediaData: {
                amount: parseFloat(m[1]),
                paymentRequestAmountLabel: m[1],
                paymentRequestItemsText: m[2].trim(),
                label: "代付請求",
                status: "pending" as const,
                paymentRequestedAt: new Date().toISOString(),
            },
        }),
    },
    {
        // 群聊贈禮：[禮物:商品名:收禮人]，相容舊格式：[禮物:商品名:送給收禮人]
        regex: new RegExp(`\\[(?:禮物|礼物)${C}([^\\]：:]+)${C}(?:送給|送给)?([^\\]]+)\\]`),
        build: (m) => {
            const giftName = m[1].trim();
            return {
                content: "",
                mediaType: "gift" as const,
                mediaData: {
                    giftName,
                    label: giftName,
                    recipientName: m[2].trim(),
                    giftMerchantLabel: "角色贈禮",
                    giftPriceLabel: "心意禮物",
                    giftSentAt: new Date().toISOString(),
                },
            };
        },
    },
    {
        // 私聊贈禮：[禮物:商品名]
        regex: new RegExp(`\\[(?:禮物|礼物)${C}([^\\]]+)\\]`),
        build: (m) => {
            const giftName = m[1].trim();
            return {
                content: "",
                mediaType: "gift" as const,
                mediaData: {
                    giftName,
                    label: giftName,
                    giftMerchantLabel: "角色贈禮",
                    giftPriceLabel: "心意禮物",
                    giftSentAt: new Date().toISOString(),
                },
            };
        },
    },
    {
        // 推薦聯絡人名片：[名片:角色名]。名字在渲染時按推薦人同世界即時解析，
        // 查無此人也放行成卡——點選後可現場生成該角色檔案（幻覺轉建檔）。
        regex: new RegExp(`\\[名片${C}([^\\]]+)\\]`),
        build: (m) => ({
            content: "",
            mediaType: "contact_card" as const,
            mediaData: { contactCardName: m[1].trim(), label: m[1].trim() },
        }),
    },
    {
        regex: new RegExp(`\\[照片${C}(使用參考圖|使用参考图|不使用參考圖|不使用参考图)${C}([^\\]]+)\\]`),
        build: (m) => ({
            content: "",
            mediaType: "image",
            mediaData: { label: m[2].trim(), useReferenceImage: m[1] === "使用參考圖" || m[1] === "使用参考图" },
        }),
    },
    {
        regex: new RegExp(`\\[照片${C}([^\\]]+)\\]`),
        build: (m) => {
            const label = m[1].trim();
            return {
                content: "",
                mediaType: "image",
                mediaData: {
                    label,
                    useReferenceImage: /(?:自拍|對鏡拍|对镜拍|selfie)/i.test(label),
                },
            };
        },
    },
    {
        regex: new RegExp(`\\[位置${C}([^\\]]+)\\]`),
        build: (m) => ({
            content: "",
            mediaType: "location",
            mediaData: { label: m[1] },
        }),
    },
    {
        regex: /\[([^\]]+)拍了拍([^\]]+)\]/,
        build: (m) => ({
            content: "",
            mediaType: "poke" as const,
            mediaData: { pokeSender: m[1]?.trim() || "", pokeTarget: m[2]?.trim() || "" },
        }),
    },
    {
        regex: new RegExp(`\\[表情包${C}([^\\]]+)\\]`),
        build: (m) => {
            const name = m[1].trim();
            return {
                content: "",
                mediaType: "sticker" as const,
                mediaData: { label: name },
            };
        },
    },
    {
        regex: new RegExp(`\\[引用${C}([^\\]]+)\\](.+)`),
        build: (m) => ({
            content: m[2].trim(),
            mediaType: "quote" as const,
            mediaData: { quotePreview: m[1].trim() },
        }),
    },
    {
        // [音樂:歌名-歌手] or [音樂:歌名]
        regex: new RegExp(`\\[(?:音樂|音乐)${C}([^\\]]+)\\]`),
        build: (m) => {
            const raw = m[1].trim();
            const sep = raw.indexOf("-");
            const title = sep > 0 ? raw.slice(0, sep).trim() : raw;
            const artist = sep > 0 ? raw.slice(sep + 1).trim() : "";
            return {
                content: "",
                mediaType: "music" as const,
                mediaData: { musicTitle: title, musicArtist: artist, label: raw },
            };
        },
    },
    {
        // [音樂分享:歌名] — AI shares a song as a card
        regex: new RegExp(`\\[(?:音樂分享|音乐分享)${C}([^\\]]+)\\]`),
        build: (m) => {
            const title = m[1].trim();
            return {
                content: "",
                mediaType: "music_share" as const,
                mediaData: { musicTitle: title, label: title },
            };
        },
    },
    {
        // [語音條:文字內容] — voice message
        // 全形括號 ［］也接受（模型偶爾用全形括號寫標籤）；混合寫法 語音条
        // 也接受（縱深防禦：萬一某條路徑只做了半套正規化，標籤仍能解析）。
        regex: new RegExp(`[\\[［](?:語音條|语音条|語音条)${C}([^\\]］]+)[\\]］]`),
        build: (m) => ({
            content: "",
            mediaType: "audio" as const,
            mediaData: { label: m[1].trim() },
        }),
    },
    {
        regex: /\[我向[^\]]+(?:發起了|发起了)(?:語音|语音)(?:通話|通话)\]/,
        build: () => ({ content: "", mediaType: "voice_call" as const }),
    },
    {
        regex: /\[我向[^\]]+(?:發起了|发起了)(?:視訊|视频|影片)(?:通話|通话)\]/,
        build: () => ({ content: "", mediaType: "video_call" as const }),
    },
    {
        // 私聊角色主動發起線下見面邀請。固定標記不展示，轉為可互動卡片。
        regex: /\[(?:線下見面邀請|线下见面邀请|邀請線下見面|邀请线下见面|邀請見面|邀请见面)\]/,
        build: () => ({
            content: "他想邀請你見面，是否同意？",
            mediaType: "meeting_invite" as const,
            mediaData: { meetingInviteStatus: "pending" as const },
        }),
    },
    // 群聊帶主語賓語的格式（優先匹配）
    {
        regex: /\[([^\]]+)(?:領取|领取)了([^\]]+)的(?:紅包|红包)\]/,
        build: (m) => ({ content: "", mediaType: "accept_red_packet" as const, mediaData: { claimer: m[1]?.trim(), owner: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+)退回了([^\]]+)的(?:紅包|红包)\]/,
        build: (m) => ({ content: "", mediaType: "decline_red_packet" as const, mediaData: { claimer: m[1]?.trim(), owner: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+)(?:接受|領取|领取)了([^\]]+)的(?:轉賬|轉帳|转账)\]/,
        build: (m) => ({ content: "", mediaType: "accept_transfer" as const, mediaData: { claimer: m[1]?.trim(), owner: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+)(?:拒收|退回)了([^\]]+)的(?:轉賬|轉帳|转账)\]/,
        build: (m) => ({ content: "", mediaType: "decline_transfer" as const, mediaData: { claimer: m[1]?.trim(), owner: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+)(?:接受|同意|支付|代付)了([^\]]+)的代付\]/,
        build: (m) => ({ content: "", mediaType: "accept_payment_request" as const, mediaData: { claimer: m[1]?.trim(), owner: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+)(?:拒絕|拒绝|拒收|退回)了([^\]]+)的代付\]/,
        build: (m) => ({ content: "", mediaType: "decline_payment_request" as const, mediaData: { claimer: m[1]?.trim(), owner: m[2]?.trim() } }),
    },
    // 群管理操作（許可權在 processGroupParts 校驗，無許可權的標籤直接丟棄）
    {
        regex: /\[([^\]]+?)(?:將|将)群主(?:轉讓|转让)給了?([^\]]+?)\]/,
        build: (m) => ({ content: "", mediaType: "group_admin_notice" as const, mediaData: { adminAction: "transfer_owner" as const, adminActorName: m[1]?.trim(), adminTargetName: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+?)(?:將|将)([^\]]+?)(?:設為|设为)了?(?:管理員|管理员)\]/,
        build: (m) => ({ content: "", mediaType: "group_admin_notice" as const, mediaData: { adminAction: "set_admin" as const, adminActorName: m[1]?.trim(), adminTargetName: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+?)取消了([^\]]+?)的(?:管理員|管理员)\]/,
        build: (m) => ({ content: "", mediaType: "group_admin_notice" as const, mediaData: { adminAction: "unset_admin" as const, adminActorName: m[1]?.trim(), adminTargetName: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+?)(?:將|将)([^\]]+?)移出了?群聊\]/,
        build: (m) => ({ content: "", mediaType: "group_admin_notice" as const, mediaData: { adminAction: "kick" as const, adminActorName: m[1]?.trim(), adminTargetName: m[2]?.trim() } }),
    },
    {
        regex: /\[([^\]]+?)(?:邀請|邀请)([^\]]+?)加入了?群聊\]/,
        build: (m) => ({ content: "", mediaType: "group_admin_notice" as const, mediaData: { adminAction: "invite" as const, adminActorName: m[1]?.trim(), adminTargetName: m[2]?.trim() } }),
    },
    {
        // [A將B禁言30分鐘]（必須先於下面的寬鬆模式，否則 "A將B禁言了1天" 會被錯誤拆分）
        regex: /\[([^\]：:]+?)(?:將|将)([^\]：:]+?)禁言(?:了)?\s*(\d+)?\s*(分鐘|分钟|小時|小时|天)?\]/,
        build: (m) => ({
            content: "",
            mediaType: "group_admin_notice" as const,
            mediaData: {
                adminAction: "mute" as const,
                adminActorName: m[1]?.trim(),
                adminTargetName: m[2]?.trim(),
                adminMuteMinutes: parseMuteMinutes(m[3], m[4]),
            },
        }),
    },
    {
        // [A禁言了B:30分鐘] / [A禁言了B]（預設10分鐘）
        regex: /\[([^\]：:]+?)禁言了([^\]：:]+?)(?:[：:]\s*(\d+)\s*(分鐘|分钟|小時|小时|天))?\]/,
        build: (m) => ({
            content: "",
            mediaType: "group_admin_notice" as const,
            mediaData: {
                adminAction: "mute" as const,
                adminActorName: m[1]?.trim(),
                adminTargetName: m[2]?.trim(),
                adminMuteMinutes: parseMuteMinutes(m[3], m[4]),
            },
        }),
    },
    {
        regex: /\[([^\]]+?)解除了([^\]]+?)的禁言\]/,
        build: (m) => ({ content: "", mediaType: "group_admin_notice" as const, mediaData: { adminAction: "unmute" as const, adminActorName: m[1]?.trim(), adminTargetName: m[2]?.trim() } }),
    },
    // 1:1 簡單格式（相容）
    {
        regex: /\[(?:領取紅包|领取红包)\]/,
        build: () => ({ content: "", mediaType: "accept_red_packet" as const }),
    },
    {
        regex: /\[(?:拒收紅包|拒收红包)\]/,
        build: () => ({ content: "", mediaType: "decline_red_packet" as const }),
    },
    {
        regex: /\[(?:接受|領取|领取)(?:轉賬|轉帳|转账)\]/,
        build: () => ({ content: "", mediaType: "accept_transfer" as const }),
    },
    {
        regex: /\[(?:拒收轉賬|拒收轉帳|拒收转账)\]/,
        build: () => ({ content: "", mediaType: "decline_transfer" as const }),
    },
    {
        regex: /\[接受代付\]/,
        build: () => ({ content: "", mediaType: "accept_payment_request" as const }),
    },
    {
        regex: /\[(?:拒絕代付|拒绝代付)\]/,
        build: () => ({ content: "", mediaType: "decline_payment_request" as const }),
    },
];

type RichPatternCandidate = {
    index: number;
    matchText: string;
    build: () => ParsedMessagePart;
};

function syntaxArgLabels(syntax: string | undefined): string[] {
    const text = String(syntax ?? "").trim();
    const body = text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1) : text;
    const parts = body.split(/[：:]/).map(item => item.trim()).filter(Boolean);
    return parts.slice(1).map((item, index) => (
        item
            .replace(/[<>{}\[\]【】]/g, "")
            .replace(/^(引數|參數|內容)$/, `參數${index + 1}`)
            .slice(0, 24)
            || `參數${index + 1}`
    ));
}

type DirectiveCardInterpolationContext = {
    args: string[];
    argLabels: string[];
    raw: string;
    summary: string;
    directive: RegisteredCustomAppChatDirective;
};

function buildDirectiveCardTokenMap(ctx: DirectiveCardInterpolationContext): Map<string, string> {
    const tokens = new Map<string, string>();
    tokens.set("raw", ctx.raw);
    tokens.set("summary", ctx.summary);
    tokens.set("directive", ctx.directive.label);
    tokens.set("label", ctx.directive.label);
    tokens.set("app", ctx.directive.appName);
    tokens.set("appName", ctx.directive.appName);
    ctx.args.forEach((arg, index) => {
        const oneBased = String(index + 1);
        tokens.set(`arg${oneBased}`, arg);
        tokens.set(`參數${oneBased}`, arg);
        tokens.set(`引數${oneBased}`, arg); // 舊名，已存的卡片模板可能還在用
        tokens.set(oneBased, arg);
        const label = ctx.argLabels[index];
        if (label) tokens.set(label, arg);
    });
    return tokens;
}

function interpolateDirectiveCardValue(value: unknown, tokens: Map<string, string>): unknown {
    if (typeof value === "string") {
        return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (match, token: string) => {
            const key = token.trim();
            return tokens.has(key) ? tokens.get(key)! : match;
        });
    }
    if (Array.isArray(value)) {
        return value.map(item => interpolateDirectiveCardValue(item, tokens));
    }
    if (value && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
            result[key] = interpolateDirectiveCardValue(item, tokens);
        }
        return result;
    }
    return value;
}

function interpolateDirectiveCardLayout(
    card: unknown,
    ctx: DirectiveCardInterpolationContext,
): Record<string, unknown> | null {
    if (!card || typeof card !== "object" || Array.isArray(card)) return null;
    return interpolateDirectiveCardValue(card, buildDirectiveCardTokenMap(ctx)) as Record<string, unknown>;
}

function buildCustomAppDirectivePart(
    directive: RegisteredCustomAppChatDirective,
    args: string[],
    raw: string,
): ParsedMessagePart {
    const summary = formatCustomAppDirectiveSummary(directive, args);
    const title = directive.title || directive.label;
    const argLabels = syntaxArgLabels(directive.syntax);
    const defaultLayout = {
        appLabel: directive.appLabel || directive.appName,
        title,
        subtitle: "",
        body: "",
        status: directive.status || "待確認",
        accentColor: directive.accentColor || "",
        sections: args.length > 0 ? [{
            rows: args.map((arg, index) => ({
                label: argLabels[index] || `參數${index + 1}`,
                value: arg,
            })),
        }] : [],
        actions: directive.actions && directive.actions.length > 0
            ? directive.actions
            : [{ label: "檢視", style: "default" }],
    };
    const customLayout = interpolateDirectiveCardLayout(directive.card, {
        args,
        argLabels,
        raw,
        summary,
        directive,
    });
    return {
        content: summary,
        mediaType: "app_card",
        mediaData: {
            appId: directive.appId,
            appName: directive.appName,
            appCardTitle: title,
            appCardBody: "",
            appCardSummary: summary,
            appCardTone: directive.tone,
            appDirectiveId: directive.id,
            appDirectiveLabel: directive.label,
            appDirectiveArgs: args,
            appDirectiveRaw: raw,
            appSceneId: directive.sceneId,
            appSceneTag: directive.sceneTag,
            appTags: directive.tags,
            appHistoryText: summary,
            appCardLayout: customLayout
                ? { ...defaultLayout, ...customLayout }
                : defaultLayout,
        },
    };
}

function findBuiltInRichCandidate(segment: string): RichPatternCandidate | null {
    let best: { index: number; m: RegExpMatchArray; build: (m: RegExpMatchArray) => ParsedMessagePart } | null = null;
    for (const { regex, build } of RICH_PATTERNS) {
        const m = segment.match(regex);
        if (m && m.index !== undefined && (best === null || m.index < best.index)) {
            best = { index: m.index, m, build };
        }
    }
    if (!best) return null;
    const candidate = best;
    return {
        index: best.index,
        matchText: best.m[0],
        build: () => candidate.build(candidate.m),
    };
}

function findCustomAppRichCandidate(segment: string): RichPatternCandidate | null {
    const directives = loadCustomAppChatDirectives();
    if (directives.length === 0) return null;
    const bySyntaxHead = new Map(directives.map(item => [getCustomAppDirectiveSyntaxHead(item.syntax), item]));
    const bracketPattern = /\[([^\]\n：:]{1,24})([：:][^\]\n]*)?\]/g;
    let match: RegExpExecArray | null;
    while ((match = bracketPattern.exec(segment)) !== null) {
        const directive = bySyntaxHead.get(match[1].trim());
        if (!directive) continue;
        const args = splitCustomAppDirectiveArgs(match[2] || "");
        const raw = match[0];
        return {
            index: match.index,
            matchText: raw,
            build: () => buildCustomAppDirectivePart(directive, args, raw),
        };
    }
    return null;
}

// ── Structured hidden block extraction ───────────────────

function extractBracketBlock(text: string, tag: string): { cleaned: string; content: string } {
    let content = "";
    let cleaned = text;
    const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`\\[${escapedTag}\\]([\\s\\S]*?)\\[\\/${escapedTag}\\]`, "g");

    let match;
    while ((match = rx.exec(cleaned)) !== null) {
        const block = match[1].trim();
        if (!block) continue;
        if (content) content += "\n\n";
        content += block;
    }
    cleaned = cleaned.replace(rx, "").trim();

    return { cleaned, content };
}

type MeetingInviteExtraction = {
    cleaned: string;
    raw: string;
    fields: Record<string, string>;
};

function parseMeetingInviteFields(raw: string): Record<string, string> {
    const fields: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
        const match = line.match(/^\s*([^=：:]{1,30})\s*[=：:]\s*(.*?)\s*$/);
        if (!match) continue;
        const key = match[1].trim();
        const value = match[2].trim();
        if (key && value) fields[key] = value;
    }
    return fields;
}

/**
 * 邀請卡片與自定義狀態列一樣儲存“原始欄位 → HTML 渲染”。
 * 自定義欄位使用不可見的 [邀請見面] 包裹穩定識別；預設五欄位格式也允許裸輸出，
 * 相容使用者直接給模型看的示例，不要求把控制標籤展示在聊天中。
 */
function extractMeetingInvite(text: string): MeetingInviteExtraction {
    let raw = "";
    let cleaned = text;
    const wrapped = /\[(?:邀請見面|邀请见面|線下見面邀請|线下见面邀请)\]([\s\S]*?)\[\/(?:邀請見面|邀请见面|線下見面邀請|线下见面邀请)\]/i.exec(cleaned);
    if (wrapped) {
        raw = wrapped[1].trim();
        cleaned = `${cleaned.slice(0, wrapped.index)}${cleaned.slice(wrapped.index + wrapped[0].length)}`.trim();
        return { cleaned, raw, fields: parseMeetingInviteFields(raw) };
    }

    const lines = cleaned.split(/\r?\n/);
    const start = lines.findIndex(line => /^\s*邀請人\s*[=：:]/.test(line));
    if (start < 0) return { cleaned, raw: "", fields: {} };

    let end = start;
    const block: string[] = [];
    for (let index = start; index < lines.length; index += 1) {
        const line = lines[index];
        if (!line.trim()) {
            if (block.length > 0) block.push(line);
            end = index + 1;
            continue;
        }
        if (!/^\s*[^=：:\n]{1,30}\s*[=：:]\s*/.test(line)) break;
        block.push(line);
        end = index + 1;
    }
    raw = block.join("\n").trim();
    const fields = parseMeetingInviteFields(raw);
    // 裸格式必須滿足預設核心欄位，避免把普通聊天裡的“邀請人=”誤判為卡片。
    if (!fields["標題"] || !fields["說明"] || !fields["同意反應"] || !fields["拒絕反應"]) {
        return { cleaned, raw: "", fields: {} };
    }
    lines.splice(start, end - start);
    cleaned = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    return { cleaned, raw, fields };
}

// ── Segment parser ──────────────────────────────────────

/**
 * Parse a segment for rich-media markers.
 * If found, splits into before-text + media + recurse(after-text).
 * If not found, pushes as plain text.
 */
function parseSegment(segment: string, parts: ParsedMessagePart[]) {
    // Pick the rich marker that appears EARLIEST in the text, not the first
    // pattern that happens to match. Otherwise, when an earlier-in-text marker
    // (e.g. [表情包:x]) belongs to a pattern listed after a later-in-text marker
    // (e.g. [...拍了拍...]), the earlier marker lands in the un-parsed `before`
    // chunk and leaks as literal text. Ties keep list order (priority).
    const builtIn = findBuiltInRichCandidate(segment);
    const customApp = findCustomAppRichCandidate(segment);
    const best = customApp && (!builtIn || customApp.index < builtIn.index) ? customApp : builtIn;

    if (best) {
        const before = segment.slice(0, best.index).trim();
        const after = segment.slice(best.index + best.matchText.length).trim();

        // `before` is guaranteed marker-free (we chose the earliest marker).
        if (before) parts.push({ content: before });
        parts.push(best.build());
        if (after) parseSegment(after, parts);
        return;
    }

    // No rich media — plain text
    parts.push({ content: segment });
}

// ── Main parser ──────────────────────────────────────────

/** splitLines：線上聊天用，純文字的單換行也拆成下一個氣泡（規則見 chat-bubble-split.ts）。 */
export function parseAIResponse(rawText: string, previousState: StateValue[], options?: { splitLines?: boolean }): ParsedAIResponse {
    const acceptedAvatarRecommendation = /[\[【]\s*接受頭像推薦\s*[\]】]/.test(rawText);
    const declinedAvatarRecommendation = /[\[【]\s*拒絕頭像推薦\s*[\]】]/.test(rawText);
    const characterRemarkMatch = rawText.match(/[\[【]\s*(?:給使用者備註|給你備註|使用者備註)\s*[：:]\s*([^\]】\n]{1,40})\s*[\]】]/);
    const characterRemarkForUser = characterRemarkMatch?.[1]?.trim();
    // 0. FIRST: extract ```html blocks and <style>+HTML before any processing
    const htmlBlockPlaceholders: { placeholder: string; original: string }[] = [];
    let protected_ = rawText;
    // Protect ```html...``` blocks
    protected_ = protected_.replace(/```html\s*\n[\s\S]*?```/g, (match) => {
        const placeholder = `\x00HTML_BLOCK_${htmlBlockPlaceholders.length}\x00`;
        htmlBlockPlaceholders.push({ placeholder, original: match });
        return placeholder;
    });
    // Protect <style>...</style> and following HTML until next double-newline + non-HTML,
    // 或者撞上 [/狀態列]、[/內心] 的閉合標籤。
    // 閉合標籤這一支不能省：AI 按契約在 [狀態列] 裡直出 HTML 時，HTML 和閉合標籤之間
    // 通常只有單換行、沒有空行可停，保護段就會一路吞到 $——把 [/狀態列] 連同它後面的
    // 聊天正文一起捲進佔位符。閉合標籤在下面 extractBracketBlock 跑之前就沒了，狀態列
    // 提取不到，整塊連標籤帶 HTML 全洩進氣泡。（"要空一行才正常"就是撞的這裡。）
    protected_ = protected_.replace(/<style[\s\S]*?<\/style>[\s\S]*?(?=\n\n[^<\x00]|\s*\[\/(?:狀態列|状态列|內心|内心)\]|$)/gi, (match) => {
        const placeholder = `\x00HTML_BLOCK_${htmlBlockPlaceholders.length}\x00`;
        htmlBlockPlaceholders.push({ placeholder, original: match });
        return placeholder;
    });

    // Helper to restore placeholders
    const restore = (text: string) => {
        let r = text;
        for (const { placeholder, original } of htmlBlockPlaceholders) {
            r = r.split(placeholder).join(original);
        }
        return r;
    };

    // 1. Parse state values
    const parsedSV = parseStateValues(protected_);
    const stateValues = mergeStateValues(previousState, parsedSV.stateValues);

    const meetingInvite = extractMeetingInvite(parsedSV.cleanText);

    // 1.5. Strip AI hallucination XML/bracket action shells
    let actionCleaned = stripActionShells(meetingInvite.cleaned)
        .replace(/[\[【]\s*(?:接受|拒絕)頭像推薦\s*[\]】]/g, "")
        .replace(/[\[【]\s*(?:給使用者備註|給你備註|使用者備註)\s*[：:]\s*[^\]】\n]{1,40}\s*[\]】]/g, "")
        .trim();
    // 模型只返回控制標記時也保留一條自然可見的答覆；否則沒有訊息落庫，
    // 共享訊息層便無法執行這次頭像選擇。
    if (!actionCleaned && acceptedAvatarRecommendation) actionCleaned = "我換上了你推薦的頭像。";
    if (!actionCleaned && declinedAvatarRecommendation) actionCleaned = "我想繼續使用現在的頭像。";
    if (!actionCleaned && characterRemarkForUser) actionCleaned = `以後我給你的備註就是“${characterRemarkForUser}”。`;

    // 簡體標籤先正規化為繁體，否則 [状态列]/[内心] 抽不到（batch 2b）
    actionCleaned = actionCleaned
        .replace(/\[状态列\]/g, "[狀態列]")
        .replace(/\[\/状态列\]/g, "[/狀態列]")
        .replace(/\[内心\]/g, "[內心]")
        .replace(/\[\/内心\]/g, "[/內心]");

    // 2. Extract display-only status panel, then inner monologue
    const status = extractBracketBlock(actionCleaned, "狀態列");
    const mono = extractBracketBlock(status.cleaned, "內心");

    // 2.1. Collapse residual blank lines left by tag extraction
    const postCleaned = mono.cleaned.replace(/\n{3,}/g, "\n\n").trim();

    // 2.5. Merge [引用:...] with following reply text even if separated by newlines
    const mergedText = postCleaned.replace(/(\[引用[：:][^\]]+\])\s*\n+\s*/g, "$1");

    // 2.6. Collapse blank lines around [表情包:...] so stickers stay in the same segment as adjacent text
    const stickerMerged = mergedText
        .replace(/\n\n+(?=\[表情包[：:][^\]]+\])/g, "\n")
        .replace(/(\[表情包[：:][^\]]+\])\n\n+/g, "$1\n");

    // 3. Split by double newlines (placeholders still in place)
    const segments = splitParagraphs(stickerMerged);

    // 4. Parse each segment
    const parts: ParsedMessagePart[] = [];
    for (const seg of segments) {
        parseSegment(seg, parts);
    }
    if (meetingInvite.raw) {
        parts.push({
            content: meetingInvite.fields["標題"] || "線下見面邀請",
            mediaType: "meeting_invite",
            mediaData: {
                meetingInviteStatus: "pending",
                meetingInviteRaw: meetingInvite.raw,
                meetingInviteCharacterName: meetingInvite.fields["邀請人"],
                meetingInviteTitle: meetingInvite.fields["標題"],
                meetingInviteDescription: meetingInvite.fields["說明"],
                meetingInviteAcceptResponse: meetingInvite.fields["同意反應"],
                meetingInviteDeclineResponse: meetingInvite.fields["拒絕反應"],
            },
        });
    }

    // 5. Restore HTML block placeholders and keep unknown bracket protocols as plain text.
    //    Strip tool directives (獲取指令/執行動作) from display content too: a
    //    directive-only segment would otherwise survive as a non-empty part, render
    //    as an empty bubble after the display layer strips it, and capture the inner
    //    monologue (which then has nowhere to attach). Stripping here makes such a
    //    part empty → filtered out → inner monologue lands on the first real reply.
    const bubbles = options?.splitLines
        ? parts.flatMap(p => p.mediaType ? [p] : splitChatLines(stripTextToolDirectives(p.content)).map(content => ({ ...p, content })))
        : parts;
    const cleaned = bubbles.map(p => {
        if (p.mediaType) return p;
        const display = stripTextToolDirectives(restore(p.content));
        return { ...p, content: display };
    }).filter(p => p.mediaType || !isInvisibleOrWhitespaceOnly(p.content));

    return {
        parts: cleaned,
        stateValues,
        freshStateValues: parsedSV.stateValues,
        statusPanel: restore(status.content),
        innerMonologue: restore(mono.content),
        characterRemarkForUser,
    };
}
