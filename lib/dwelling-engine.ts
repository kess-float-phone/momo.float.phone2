import { chatApiConfigs } from "./chat-api-configs";
import type { DwellingFurniture, DwellingLayout, DwellingMarker, DwellingPosition } from "./dwelling-storage";
import { clipText } from "./clip-text";
import { buildRoomsRewriteNote } from "./rewrite-note";
import { recordAppRecall } from "./memory-usage-log";
import { loadDwellingLayout, readItemHtmlCache } from "./dwelling-storage";
import { fillLayoutIds, mergeDwellingItems, realRooms } from "./dwelling-regenerate";
import { hasOpenBlock, readableItemPage } from "./dwelling-item-page";
import { isTruncationFinishReason } from "./api-helpers";
import { noticeLlmCut } from "./llm-cut";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { loadCharacters } from "./character-storage";
import {
    loadBindingConfig,
    loadApiConfigs,
    loadPresets,
    loadRegexes,
    loadWorldBooks,
    resolveBinding,
    resolveUserIdentity,
} from "./settings-storage";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { previewMessagesForApi, sendLLMRequest } from "./chat-engine";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { recallForPreview } from "./prompt-preview-recall";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { buildCalendarScheduleMarker } from "./calendar-storage";
import { characterWeekStart } from "./char-routine";
import { formatPromptTimestamp, getPromptTimestampOptionsForTimeContext, type PromptTimestampOptions } from "./prompt-time";
import { buildCharacterTimeContext } from "./character-time";

// ── Resolve configs (same pattern as story-engine) ──

function resolveDwellingConfigs(characterId: string) {
    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, characterId, "dwelling");

    const apiConfigs = loadApiConfigs();
    const apiConfig = apiConfigs.find(c => c.id === slot.apiConfigId) ?? chatApiConfigs(apiConfigs, bindings)[0];

    const presets = loadPresets();
    let preset = slot.presetId ? presets.find(p => p.id === slot.presetId) ?? null : null;
    if (!preset) preset = presets.find(p => p.builtIn) ?? null;

    const allWbs = loadWorldBooks();
    const worldBooks = (slot.worldBookIds || []).map(id => allWbs.find(w => w.id === id)).filter(Boolean) as WorldBookConfig[];

    const allRegexes = loadRegexes();
    const regexes = (slot.regexIds || []).map(id => allRegexes.find(r => r.id === id)).filter(Boolean) as RegexConfig[];

    return { apiConfig, preset, worldBooks, regexes };
}

// ── Build prompt messages via preset assembler ──

async function buildDwellingMessages(
    characterId: string,
    preset: PresetConfig | null,
    worldBooks: WorldBookConfig[],
    regexes: RegexConfig[],
    appTags: string[],
    dwellingContext?: string,
    macros?: { dwellingRoom?: string; dwellingFurniture?: string; dwellingItem?: string; dwellingItemPreview?: string },
    /** 真的要生成才算「被想起」；預覽提示詞不算 */
    countRecall = false,
    /** 提示詞檢視用不連線的那份 */ recall = retrieveMemoriesForPrompt,
): Promise<LLMMessage[]> {
    if (!loadCharacters().some(c => c.id === characterId)) throw new Error("角色不存在");

    const memConfig = loadMemoryConfig();
    const shortTerm = () => prepareShortTermContext(characterId, "dwelling", {
        userName: resolveUserIdentity(characterId, "dwelling")?.name ?? "使用者",
        history: [],
    });
    const { wbActivationContext, recallEvents } = shortTerm();

    const [memories, coreMemories] = await Promise.all([
        recall(characterId, wbActivationContext, memConfig, { events: recallEvents }).catch(() => null),
        retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null),
    ]);
    // 查記憶要一會兒：最近的對話用現在的，這中間收回的、關掉的來源不送
    const latest = shortTerm();
    const userIdentity = resolveUserIdentity(characterId, "dwelling");
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character || isCharacterGone(characterId)) throw new Error(CHARACTER_GONE_MESSAGE);
    if (countRecall) recordAppRecall(characterId, memories);

    return upgradeDwellingItemsPrompt(assemblePromptPayload({
        character,
        history: [],
        preset,
        worldBooks,
        regexes,
        userIdentity,
        appId: "dwelling",
        appTags,
        scheduleSummary: buildCalendarScheduleMarker("character", characterId, characterWeekStart(characterId)),
        coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
        longTermMemories: memories ? formatLongTermMemories(memories) : "",
        worldBookActivationContext: latest.wbActivationContext,
        recentBlocks: latest.recentBlocks,
        unifiedRecentItems: latest.unifiedRecentItems,
        dwellingContext,
        dwellingRoom: macros?.dwellingRoom,
        dwellingFurniture: macros?.dwellingFurniture,
        dwellingItem: macros?.dwellingItem,
        dwellingItemPreview: macros?.dwellingItemPreview,
    }));
}

// ── Valid positions for dedup ─────────────────

const ALL_POSITIONS: DwellingPosition[] = [
    "top-left", "top-center", "top-right",
    "center-left", "center", "center-right",
    "bottom-left", "bottom-center", "bottom-right",
];

function deduplicatePositions(rooms: DwellingLayout["rooms"]): void {
    for (const room of rooms) {
        const used = new Set<string>();
        for (const f of room.furniture) {
            if (!ALL_POSITIONS.includes(f.position)) f.position = "center";
            if (used.has(f.position)) {
                const free = ALL_POSITIONS.find(p => !used.has(p));
                if (free) f.position = free;
            }
            used.add(f.position);
        }
    }
}

// ── Marker sanitize + position fallback ───────

/** 標註點安全範圍：避開頂部玻璃欄區和底部引言區 */
const MARKER_X_MIN = 0.08, MARKER_X_MAX = 0.92;
const MARKER_Y_MIN = 0.24, MARKER_Y_MAX = 0.82;

const POSITION_MARKERS: Record<DwellingPosition, DwellingMarker> = {
    "top-left": { x: 0.26, y: 0.3 }, "top-center": { x: 0.5, y: 0.26 }, "top-right": { x: 0.74, y: 0.3 },
    "center-left": { x: 0.24, y: 0.5 }, "center": { x: 0.5, y: 0.48 }, "center-right": { x: 0.76, y: 0.5 },
    "bottom-left": { x: 0.27, y: 0.7 }, "bottom-center": { x: 0.5, y: 0.72 }, "bottom-right": { x: 0.73, y: 0.7 },
};

function clampMarker(m: DwellingMarker): DwellingMarker {
    return {
        x: Math.min(MARKER_X_MAX, Math.max(MARKER_X_MIN, m.x)),
        y: Math.min(MARKER_Y_MAX, Math.max(MARKER_Y_MIN, m.y)),
    };
}

/** 取傢俱標註點：優先 LLM 輸出的 marker，舊資料/缺失時按九宮格 position 兜底 */
export function resolveFurnitureMarker(f: DwellingFurniture): DwellingMarker {
    const m = f.marker;
    if (m && Number.isFinite(m.x) && Number.isFinite(m.y)) return clampMarker(m);
    return POSITION_MARKERS[f.position] ?? POSITION_MARKERS.center;
}

function sanitizeLayoutExtras(rooms: DwellingLayout["rooms"]): void {
    for (const room of rooms) {
        if (typeof room.en === "string") room.en = clipText(room.en.trim().toUpperCase(), 24) || undefined;
        else room.en = undefined;
        if (typeof room.imagePrompt === "string") room.imagePrompt = room.imagePrompt.trim() || undefined;
        else room.imagePrompt = undefined;
        for (const f of room.furniture) {
            if (typeof f.en === "string") f.en = clipText(f.en.trim().toUpperCase(), 24) || undefined;
            else f.en = undefined;
            const m = f.marker as unknown;
            if (m && typeof m === "object"
                && Number.isFinite((m as DwellingMarker).x) && Number.isFinite((m as DwellingMarker).y)) {
                f.marker = clampMarker(m as DwellingMarker);
            } else {
                f.marker = undefined;
            }
        }
    }
}

// ── Strip markdown fences + parse JSON ────────

function extractJSON(text: string, cut = false): unknown | null {
    let s = text.trim();

    // Strip thinking / reasoning tags
    s = s.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    s = s.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "").trim();
    s = s.replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "").trim();
    // 還在想就停在長度上限：後面都是草稿，不是答案
    if (cut) s = s.replace(/<(?:think|thinking|reasoning)>[\s\S]*$/i, "").trim();

    // Try markdown fence first
    const fenceMatch = s.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenceMatch) {
        try { return JSON.parse(fenceMatch[1].trim()); } catch { /* fall through */ }
    }

    // Try parsing as-is
    try { return JSON.parse(s); } catch { /* fall through */ }

    // Try to find the outermost { ... } or [ ... ]
    const braceStart = s.indexOf("{");
    const bracketStart = s.indexOf("[");
    const start = braceStart >= 0 && (bracketStart < 0 || braceStart < bracketStart) ? braceStart : bracketStart;
    if (start >= 0) {
        const openChar = s[start];
        const closeChar = openChar === "{" ? "}" : "]";
        // Find matching close from the end
        const end = s.lastIndexOf(closeChar);
        if (end > start) {
            try { return JSON.parse(s.slice(start, end + 1)); } catch { /* fall through */ }
        }
    }

    console.warn("[Dwelling] Failed to extract JSON from LLM output:", s.slice(0, 500));
    return null;
}

// ── Format existing layout as compact context text ──

export function formatDwellingContext(
    layout: DwellingLayout,
    updatedAt: string,
    options?: { withIds?: boolean; timestampOptions?: PromptTimestampOptions },
): string {
    // withIds 只給棲所自己重新生成用：提示詞要求保留房間、家具、物品 ID，必須讓模型看得到。
    // 其他 App 引用棲所時不帶 ID。
    const withIds = options?.withIds === true;
    // 跟短期記憶「你的棲所有了更新」那行同一種時間，同一次更新不會變成兩天
    const ts = formatPromptTimestamp(updatedAt, options?.timestampOptions).replace(/^\(|\)$/g, "") || updatedAt.slice(0, 16).replace("T", " ");
    const lines = [`[房屋佈局 ${ts} 更新]`];
    for (const room of layout.rooms) {
        const parts: string[] = [];
        for (const f of room.furniture) {
            const items = f.items.map(i => {
                const detail = i.preview ? `${i.name}(${i.preview})` : i.name;
                return withIds ? `${detail}[id:${i.id}]` : detail;
            }).join("、");
            parts.push(withIds ? `${f.label}[id:${f.id}]：${items}` : `${f.label}：${items}`);
        }
        lines.push(withIds
            ? `◆ ${room.name}[id:${room.id}]\n  ${parts.join("\n  ")}`
            : `◆ ${room.name}\n  ${parts.join("\n  ")}`);
    }
    return lines.join("\n");
}

/** 重新生成時附上的現有房子：更新時間照她設的時區，跟同一則提示詞裡其他時間一致 */
function currentHouseContext(characterId: string, cached: { layout: DwellingLayout; updatedAt: string }): string {
    const timeZone = loadCharacters().find(c => c.id === characterId)?.timeZone;
    return formatDwellingContext(cached.layout, cached.updatedAt, { withIds: true, timestampOptions: getPromptTimestampOptionsForTimeContext(buildCharacterTimeContext(timeZone)) });
}

/** 送給模型的佈局沒有描述、圖示、位置的原值，不能要求照抄；這些本來就沿用原佈局，只收物品就好。 */
export const DWELLING_ITEMS_OUTPUT_LINE = '輸出 JSON：{"rooms":[{"id":"原房間 id","furniture":[{"id":"原傢俱 id","items":[{"id":"物品 id","name":"物品名","preview":"一句話描述"}]}]}]}。每個房間和每件傢俱都要列出，items 寫更新後的全部物品（含沒變的）。禁止輸出房間和傢俱的其他欄位，那些會沿用原本的。';
const OLD_ITEMS_OUTPUT_LINE = "輸出完整 JSON（和原佈局相同格式），保持所有房間和傢俱的 id/name/description/icon/label/position 不變，只更新 items。";

/** 存著的內建預設還是舊句子時，送出前換掉；自己改過的不動 */
export function upgradeDwellingItemsPrompt(messages: LLMMessage[]): LLMMessage[] {
    return messages.map(message => typeof message.content === "string" && message.content.includes(OLD_ITEMS_OUTPUT_LINE)
        ? { ...message, content: message.content.replace(OLD_ITEMS_OUTPUT_LINE, () => DWELLING_ITEMS_OUTPUT_LINE) }
        : message);
}

// ── Generate room layout ──────────────────────

export type DwellingRefreshMode = "full" | "items";

export async function generateDwellingLayout(
    characterId: string,
    mode: DwellingRefreshMode = "full",
    /** 重新整理時她寫的「哪裡不對」：只用這一次 */
    reason = "",
): Promise<{ layout: DwellingLayout | null; error?: string }> {
    const { apiConfig, preset, worldBooks, regexes } = resolveDwellingConfigs(characterId);
    if (!apiConfig) return { layout: null, error: "未找到可用的 API 設定" };

    // Load existing layout for context injection
    const oldCached = await loadDwellingLayout(characterId);
    const dwellingContext = oldCached ? currentHouseContext(characterId, oldCached) : undefined;

    // items mode requires existing layout
    if (mode === "items" && !oldCached) mode = "full";

    const appTags = ["dwelling", mode === "items" ? "items" : "full"];

    try {
        const llmMessages = await buildDwellingMessages(characterId, preset, worldBooks, regexes, appTags, dwellingContext, undefined, true);
        const rewriteNote = oldCached ? buildRoomsRewriteNote({ reason, user: resolveUserIdentity(characterId, "dwelling")?.name ?? "使用者", items: mode === "items" }) : "";
        if (rewriteNote) llmMessages.push({ role: "system", content: rewriteNote });

        let cut = false;
        const rawOutput = await sendLLMRequest(apiConfig, preset, llmMessages, regexes, {
            characterName: loadCharacters().find(c => c.id === characterId)?.name,
        }, {
            appId: "dwelling",
            appTags,
            onFinishReason: reason => { cut = isTruncationFinishReason(reason); noticeLlmCut(reason, "dwelling"); },
        });

        if (isCharacterGone(characterId)) return { layout: null, error: CHARACTER_GONE_MESSAGE };
        if (!rawOutput) return { layout: null, error: "LLM 返回為空" };

        const parsed = extractJSON(rawOutput, cut);
        if (!parsed || typeof parsed !== "object") {
            return { layout: null, error: "無法解析 LLM 返回的 JSON" };
        }

        const obj = parsed as Record<string, unknown>;
        if (!Array.isArray(obj.rooms) || obj.rooms.length === 0) {
            return { layout: null, error: "LLM 返回格式不正確（缺少 rooms）" };
        }

        let layout = obj as DwellingLayout;
        if (mode === "items" && oldCached) {
            // Items mode: merge new items into old layout structure
            layout = mergeDwellingItems(oldCached.layout, layout, (roomId, itemId) => readItemHtmlCache(characterId, roomId, itemId) !== null);
            if (layout === oldCached.layout) return { layout: null, error: "這次回來的物品都對不上，房間照舊，可以再試一次" };
        } else {
            const rooms = realRooms(obj.rooms);
            if (!rooms) return { layout: null, error: "LLM 返回格式不正確（缺少 rooms）" };
            fillLayoutIds(rooms);
            layout = { ...layout, rooms };
        }

        deduplicatePositions(layout.rooms);
        sanitizeLayoutExtras(layout.rooms);

        return { layout };
    } catch (e) {
        const msg = e instanceof Error ? e.message : "生成失敗";
        return { layout: null, error: msg };
    }
}

// ── Generate HTML for a single item ──

export async function generateItemHtml(
    characterId: string,
    roomName: string,
    furnitureLabel: string,
    itemName: string,
    itemPreview: string,
): Promise<{ html: string | null; error?: string }> {
    const { apiConfig, preset, worldBooks, regexes } = resolveDwellingConfigs(characterId);
    if (!apiConfig) return { html: null, error: "未找到可用的 API 設定" };
    const appTags = ["dwelling", "explore"];

    try {
        const llmMessages = await buildDwellingMessages(
            characterId, preset, worldBooks, regexes,
            appTags,
            undefined,
            { dwellingRoom: roomName, dwellingFurniture: furnitureLabel, dwellingItem: itemName, dwellingItemPreview: itemPreview }, true,
        );
        let cut = false;
        const rawOutput = await sendLLMRequest(apiConfig, preset, llmMessages, regexes, {
            characterName: loadCharacters().find(c => c.id === characterId)?.name,
        }, {
            appId: "dwelling",
            appTags,
            onFinishReason: reason => { cut = isTruncationFinishReason(reason); },
        });

        if (isCharacterGone(characterId)) return { html: null, error: CHARACTER_GONE_MESSAGE };
        const html = readableItemPage(rawOutput);
        // 頁面收完整就算停在上限也能看；只有文字時看不出有沒有寫完，停在上限就不收
        if (!html || (cut && (!html.startsWith("```html") || hasOpenBlock(html)))) return { html: null, error: "這次沒收完整，先不算探索過，可以再探索一次。" };
        return { html };
    } catch (e) {
        const msg = e instanceof Error ? e.message : "生成失敗";
        return { html: null, error: msg };
    }
}

export async function previewDwellingPromptPayload(
    characterId: string,
    mode: DwellingRefreshMode | "explore" = "full",
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
    const { apiConfig, preset, worldBooks, regexes } = resolveDwellingConfigs(characterId);
    if (!apiConfig) throw new Error("未找到可用的 API 設定");
    const character = loadCharacters().find(c => c.id === characterId);
    const cached = await loadDwellingLayout(characterId);
    const dwellingContext = cached ? currentHouseContext(characterId, cached) : undefined;
    const appTags = mode === "explore"
        ? ["dwelling", "explore"]
        : ["dwelling", mode === "items" ? "items" : "full"];
    const llmMessages = mode === "explore"
        ? await buildDwellingMessages(
            characterId,
            preset,
            worldBooks,
            regexes,
            appTags,
            undefined,
            {
                dwellingRoom: cached?.layout.rooms[0]?.name ?? "房間",
                dwellingFurniture: cached?.layout.rooms[0]?.furniture[0]?.label ?? "傢俱",
                dwellingItem: cached?.layout.rooms[0]?.furniture[0]?.items[0]?.name ?? "物品",
                dwellingItemPreview: cached?.layout.rooms[0]?.furniture[0]?.items[0]?.preview ?? "物品外觀與細節",
            },
            false,
            recallForPreview,
        )
        : await buildDwellingMessages(characterId, preset, worldBooks, regexes, appTags, dwellingContext, undefined, false, recallForPreview);

    return {
        messages: previewMessagesForApi(apiConfig, preset, llmMessages),
        characterName: `棲所:${character?.name ?? characterId}`,
        model: apiConfig.defaultModel,
        presetName: preset?.name ?? "內建預設",
    };
}
