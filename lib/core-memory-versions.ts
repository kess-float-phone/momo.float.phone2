// lib/core-memory-versions.ts
// Rules for versioned core memories. Pure functions: no storage access.
//
// 自動整理出的核心記憶每次產生新版本取代舊版（metadata.coreVersion 遞增），只注入最新一版，
// 最近幾版留在記憶庫可回看。手動新增、使用者改過、自訂 App 或 AI 工具寫入的核心記憶不算自動版本，
// 永遠保留並注入。還沒有任何版本號的舊自動核心記憶照舊全部注入，直到第一次整理出新版本。
// 使用者改過某一版時，那一版仍算版本（下次整理會以它為底），但不會被清掉。

import type { MemoryEntry } from "./memory-types";

/** 自動整理的核心記憶保留幾版可回看（含目前這版）。 */
export const CORE_VERSIONS_TO_KEEP = 3;

export function isAutoCoreEntry(entry: MemoryEntry): boolean {
    return entry.type === "core"
        && !entry.metadata?.origin
        && entry.id.startsWith("mem_core_")
        && !entry.id.includes("_manual_");
}

export function coreVersionOf(entry: MemoryEntry): number | null {
    const value = Number(entry.metadata?.coreVersion);
    return Number.isInteger(value) && value > 0 ? value : null;
}

function byVersionDesc(a: MemoryEntry, b: MemoryEntry): number {
    return (coreVersionOf(b) ?? 0) - (coreVersionOf(a) ?? 0) || b.createdAt.localeCompare(a.createdAt);
}

/** 有版本號的核心記憶（含使用者改過的版本），由新到舊。 */
export function versionedAutoCores(cores: MemoryEntry[]): MemoryEntry[] {
    return cores.filter(entry => entry.type === "core" && coreVersionOf(entry) !== null).sort(byVersionDesc);
}

/** 還沒有版本號的舊自動核心記憶，由舊到新。 */
export function legacyAutoCores(cores: MemoryEntry[]): MemoryEntry[] {
    return cores
        .filter(entry => isAutoCoreEntry(entry) && coreVersionOf(entry) === null)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** 要注入的核心記憶：非自動的全部，加上最新一版自動核心（沒有版本時退回舊的全部）。 */
export function selectActiveCoreEntries(cores: MemoryEntry[]): MemoryEntry[] {
    const pinned = cores.filter(entry => entry.type === "core" && !isAutoCoreEntry(entry) && coreVersionOf(entry) === null);
    const versioned = versionedAutoCores(cores);
    const auto = versioned.length > 0 ? [versioned[0]] : legacyAutoCores(cores);
    return [...pinned, ...auto];
}

/**
 * 記憶庫畫面的順序（只用來顯示，送給模型的照 selectActiveCoreEntries）。
 * active：使用中的，自動版本（沒有版本號時是舊自動核心，新到舊）在前、手動加的新到舊。
 * previous：收起來的舊版本，有版本號的新到舊，再來是沒有版本號的舊自動核心新到舊。
 */
export function splitCoreEntries(cores: MemoryEntry[]): { active: MemoryEntry[]; previous: MemoryEntry[] } {
    const inUse = new Set(selectActiveCoreEntries(cores));
    const newest = (a: MemoryEntry, b: MemoryEntry) => b.createdAt.localeCompare(a.createdAt);
    const isAuto = (entry: MemoryEntry) => isAutoCoreEntry(entry) || coreVersionOf(entry) !== null;
    const active = cores.filter(entry => inUse.has(entry))
        .sort((a, b) => Number(isAuto(b)) - Number(isAuto(a)) || newest(a, b));
    const previous = [...versionedAutoCores(cores), ...legacyAutoCores(cores).reverse()].filter(entry => !inUse.has(entry));
    return { active, previous };
}

/** 整理新版本時當作「目前核心記憶」的文字。 */
export function previousCoreText(cores: MemoryEntry[]): string {
    const versioned = versionedAutoCores(cores);
    const source = versioned.length > 0 ? [versioned[0]] : legacyAutoCores(cores);
    return source.map(entry => entry.content.trim()).filter(Boolean).join("\n");
}

export function nextCoreVersion(cores: MemoryEntry[]): number {
    const latest = versionedAutoCores(cores)[0];
    return (latest ? coreVersionOf(latest) ?? 0 : 0) + 1;
}

/** 超出保留數量的舊版本 id（只刪沒被改過的自動版本；舊資料、手動與使用者改過的都不動）。 */
export function coreVersionsToPrune(cores: MemoryEntry[], keep = CORE_VERSIONS_TO_KEEP): string[] {
    return versionedAutoCores(cores).slice(keep).filter(isAutoCoreEntry).map(entry => entry.id);
}
