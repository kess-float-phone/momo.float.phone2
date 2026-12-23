import type { MemoryEntry } from "./memory-types";
import { DEFAULT_CORE_MEMORY_PROMPT } from "./memory-types";
import {
    loadMemoryConfig,
    loadMemoryEntries,
    saveMemoryEntry,
    deleteMemoryEntries,
    getCoreMemoryCounter,
    resetCoreMemoryCounter,
    getLastCoreSummarizedTimestamp,
    setLastCoreSummarizedTimestamp,
} from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { coreVersionsToPrune, nextCoreVersion, previousCoreText } from "./core-memory-versions";
import { rewriteCognition } from "./memory-cognition";
import { selectForCoreRun } from "./memory-import";

const coreBuildingSet = new Set<string>();

type CoreTimelineItem = {
    id: string;
    timestamp: string;
    content: string;
    sourceApp: MemoryEntry["sourceApp"];
    sourceSessionIds: string[];
};

function formatCoreTimelineForSummarization(
    entries: CoreTimelineItem[],
): { eventsText: string; earliest: string; latest: string; count: number } | null {
    if (entries.length === 0) return null;
    return {
        eventsText: entries.map(entry => `- ${entry.content}`).join("\n"),
        earliest: entries[0].timestamp,
        latest: entries[entries.length - 1].timestamp,
        count: entries.length,
    };
}

export async function runCoreMemoryPipeline(
    characterId: string,
    characterName: string,
    options?: { force?: boolean },
): Promise<{ success: boolean; error?: string; rebuiltCount?: number }> {
    // 自動和手動同時提煉同一個角色會各寫一版：同一時間只跑一個
    if (coreBuildingSet.has(characterId)) {
        return { success: false, error: "正在提煉這個角色的核心記憶，請稍後再試" };
    }
    coreBuildingSet.add(characterId);
    try {
        return await runCoreMemoryPipelineInner(characterId, characterName, options);
    } finally {
        coreBuildingSet.delete(characterId);
    }
}

async function runCoreMemoryPipelineInner(
    characterId: string,
    characterName: string,
    options?: { force?: boolean },
): Promise<{ success: boolean; error?: string; rebuiltCount?: number }> {
    const config = loadMemoryConfig();
    const allEntries = await loadMemoryEntries(characterId);
    // 事件盒是盒裡記憶的整合，不重複算
    const allLongTermEntries = allEntries.filter(entry => entry.type === "long_term" && entry.metadata?.origin !== "box");
    const coreEntries = allEntries.filter(entry => entry.type === "core");

    if (allLongTermEntries.length === 0) {
        return { success: false, error: "沒有可用於總結核心記憶的長期記憶" };
    }

    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        return { success: false, error: "未配置記憶總結 API（請在繫結配置 → 輔助API繫結中設定）" };
    }

    const afterTimestamp = options?.force ? undefined : (getLastCoreSummarizedTimestamp(characterId) ?? undefined);
    // 搬來的舊記憶只取一部分、整體有字數上限，免得一次塞爆提示詞
    const entries = selectForCoreRun(allLongTermEntries.filter(entry => !afterTimestamp || entry.createdAt > afterTimestamp))
        .map(entry => ({
            id: entry.id,
            timestamp: entry.createdAt,
            content: entry.content,
            sourceApp: entry.sourceApp,
            sourceSessionIds: Array.isArray(entry.metadata?.sourceSessionIds)
                ? entry.metadata.sourceSessionIds.map(String)
                : [],
        }))
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    if (entries.length === 0) {
        if (!options?.force) resetCoreMemoryCounter(characterId);
        return { success: false, error: "沒有新的長期記憶需要總結" };
    }

    const formatted = formatCoreTimelineForSummarization(entries);
    if (!formatted) return { success: false, error: "格式化核心記憶資料失敗" };

    const { eventsText, earliest, latest } = formatted;
    const previousCore = previousCoreText(coreEntries) || "（尚無）";
    const promptTemplate = config.coreMemoryPrompt?.trim() || DEFAULT_CORE_MEMORY_PROMPT;
    // 自訂提示詞沒有 {{previousCore}} 時，把目前的核心記憶放在新增記憶前面一起給模型，新版本才能取代舊版。
    const eventsForPrompt = /\{\{previousCore\}\}/i.test(promptTemplate)
        ? eventsText
        : `【目前的核心記憶】\n${previousCore}\n\n【新增的長期記憶】\n${eventsText}`;
    const prompt = promptTemplate
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{earliest\}\}/gi, earliest)
        .replace(/\{\{latest\}\}/gi, latest)
        .replace(/\{\{previousCore\}\}/gi, previousCore)
        .replace(/\{\{events\}\}/gi, eventsForPrompt)
        .replace(/\{\{longTermMemories\}\}/gi, eventsForPrompt);

    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: prompt }],
        { temperature: 0.3, label: `核心記憶·${characterName}` },
    );

    if (!result.content) {
        return { success: false, error: result.error || "核心記憶總結失敗" };
    }
    if (result.wasTruncated) {
        return { success: false, error: "核心記憶總結結果疑似被截斷，已取消入庫，請稍後重試" };
    }

    const summary = result.content.trim();
    if (!summary) {
        return { success: false, error: "核心記憶總結結果為空" };
    }

    const now = new Date().toISOString();
    const sourceCounts = new Map<string, number>();
    for (const entry of entries) {
        sourceCounts.set(entry.sourceApp, (sourceCounts.get(entry.sourceApp) || 0) + 1);
    }
    let dominantSource: MemoryEntry["sourceApp"] = "chat";
    let maxCount = 0;
    for (const [src, count] of sourceCounts) {
        if (count > maxCount) {
            dominantSource = src as MemoryEntry["sourceApp"];
            maxCount = count;
        }
    }
    const sourceSessionIds = Array.from(new Set(entries.flatMap(entry => entry.sourceSessionIds)));

    const coreEntry: MemoryEntry = {
        id: `mem_core_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        characterId,
        sourceApp: dominantSource,
        type: "core",
        content: summary,
        importance: 0.95,
        createdAt: now,
        updatedAt: now,
        metadata: {
            summarizedLongTermEntries: entries.length,
            timeSpan: `${earliest} ~ ${latest}`,
            sourceSessionIds,
            coreVersion: nextCoreVersion(coreEntries),
        },
    };
    await saveMemoryEntry(coreEntry);
    // 新版本取代舊版：只留最近幾版可回看；手動、改過的與舊資料不動。
    await deleteMemoryEntries(coreVersionsToPrune([...coreEntries, coreEntry]));

    // 上次整理之後又被提到（總結時合併成重複）的舊記憶：算進常駐認知的印證次數
    const reconfirmedText = allLongTermEntries
        .filter(entry => afterTimestamp && entry.createdAt <= afterTimestamp
            && typeof entry.metadata?.confirmedAt === "string" && entry.metadata.confirmedAt > afterTimestamp)
        .map(entry => `- ${entry.content}`)
        .join("\n");
    const cognition = await rewriteCognition(characterId, characterName, eventsText, reconfirmedText);
    if (!cognition.success) console.warn("[CoreMemory] Cognition rewrite skipped:", cognition.error);

    setLastCoreSummarizedTimestamp(characterId, latest);
    if (!options?.force) {
        resetCoreMemoryCounter(characterId);
    }

    return { success: true, rebuiltCount: 1 };
}

export async function maybeRunCoreMemoryPipeline(
    characterId: string,
    characterName: string,
): Promise<void> {
    const config = loadMemoryConfig();
    if (!config.autoBuildCoreEnabled) return;

    const counter = getCoreMemoryCounter(characterId);
    if (counter < config.coreSummarizationInterval) return;

    if (coreBuildingSet.has(characterId)) return;
    const result = await runCoreMemoryPipeline(characterId, characterName);
    if (!result.success) {
        console.warn("[CoreMemory] Auto summary failed:", result.error);
    }
}
