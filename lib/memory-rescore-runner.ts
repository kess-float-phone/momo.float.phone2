// lib/memory-rescore-runner.ts
// 重新評分舊記憶的實際讀寫（規則見 memory-rescore.ts）：用記憶總結 API，角色正在整理記憶時不動。

import { loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { isMemoryBusy, markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { loadRecallStats } from "./memory-dynamics";
import { loadRescoreRuns, planRescoreUndo, runRescore, writeRescoreRuns, type RescoreResult } from "./memory-rescore";

export type RescoreOutcome = (RescoreResult & { status: "done" }) | { status: "busy" | "no_api" };

export async function rescoreOldMemories(characterId: string, characterName: string): Promise<RescoreOutcome> {
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { status: "no_api" };
    if (isMemoryBusy(characterId)) return { status: "busy" };
    markMemoryBusy(characterId);
    try {
        const result = await runRescore(characterName, {
            load: () => loadMemoryEntriesByType(characterId, "long_term"),
            call: prompt => simpleLLMCall(apiConfig, [{ role: "user", content: prompt }], { temperature: 0.2, label: `重新評分·${characterName}` }),
            save: saveMemoryEntry,
            runs: () => loadRescoreRuns(characterId),
            writeRuns: runs => writeRescoreRuns(characterId, runs),
            recall: loadRecallStats(characterId),
        });
        return { status: "done", ...result };
    } finally {
        unmarkMemoryBusy(characterId);
    }
}

/** 復原上次重新評分：還在的記憶放回原本的重要度與房間，刪掉的略過。 */
export async function undoLastRescore(characterId: string): Promise<{ status: "done"; restored: number } | { status: "busy" | "none" }> {
    const runs = loadRescoreRuns(characterId);
    const run = runs.at(-1);
    if (!run) return { status: "none" };
    if (isMemoryBusy(characterId)) return { status: "busy" };
    markMemoryBusy(characterId);
    try {
        const restored = planRescoreUndo(run, await loadMemoryEntriesByType(characterId, "long_term"));
        for (const entry of restored) await saveMemoryEntry(entry);
        await writeRescoreRuns(characterId, runs.slice(0, -1));
        return { status: "done", restored: restored.length };
    } finally {
        unmarkMemoryBusy(characterId);
    }
}
