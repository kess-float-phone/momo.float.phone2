// lib/memory-types.ts

import type { ContentAppId } from "./settings-types";

export type MemoryEntry = {
    id: string;
    characterId: string;
    sourceApp: ContentAppId;
    type: "long_term" | "core";
    content: string;
    embedding?: number[];
    importance: number;         // 0-1
    createdAt: string;
    updatedAt: string;
    sourceMessageIds?: string[];
    metadata?: Record<string, unknown>;
};

export type MemoryConfig = {
    autoSummarizeEnabled: boolean;          // whether auto-summarization runs after N events
    autoBuildCoreEnabled: boolean;          // whether core memories rebuild after long-term summarization
    vectorRecallEnabled: boolean;           // whether vector embedding recall is used for memory retrieval
    maxLongTermEntries: number;
    summarizationEventInterval: number;     // trigger summarization every N events
    coreSummarizationInterval: number;      // trigger core-memory rebuild every N new long-term memories
    shortTermTokenBudget: number;           // token limit for short-term event log
    coreMemoryTokenBudget: number;          // token limit for injected core memories
    longTermTokenBudget: number;            // token limit for injected long-term memories
    summarizationPrompt: string;            // user-editable prompt template for memory summarization
    coreMemoryPrompt: string;               // user-editable prompt template for core-memory extraction
    vnSummaryPrompt: string;                // user-editable prompt for VN chapter summarization
    shortTermAllowedSources?: {
        chat?: boolean;
        group_chat?: boolean;
        moments?: boolean;
        checkphone?: boolean;
        diary?: boolean;
        xiaohongshu?: boolean;
        interview_magazine?: boolean;
        cocreate?: boolean;
        game?: boolean;
        story?: boolean;
        vn?: boolean;
        adventure?: boolean;
        custom_app?: boolean;
    };
};

export type MemorySearchResult = {
    entry: MemoryEntry;
    score: number;
};

/**
 * Default summarization prompt template.
 * Placeholders: {{char}}, {{earliest}}, {{latest}}, {{events}}
 */
export const DEFAULT_SUMMARIZATION_PROMPT = `你是一個記憶整理助手。根據以下事件記錄，建立一段簡潔的事實性總結。

角色：{{char}}
時間跨度：{{earliest}} 至 {{latest}}

事件記錄：
{{events}}

要求：
- 用第三人稱描述{{char}}和使用者之間的互動
- 保留關鍵事實：提到的名字、做出的承諾、情感變化、關係里程碑
- 保留使用者分享的具體資訊（生日、偏好、習慣）
- 保留朋友圈等非聊天事件中的關鍵資訊
- 100-200字
- 不要包含格式標記

總結：`;

/**
 * Default core-memory summarization prompt template.
 * Placeholders: {{char}}, {{earliest}}, {{latest}}, {{events}}
 */
export const DEFAULT_CORE_MEMORY_PROMPT = `你是一個核心記憶整理助手。請根據以下長期記憶記錄，為{{char}}整理一段“核心記憶”總結。

角色：{{char}}
時間跨度：{{earliest}} 至 {{latest}}

長期記憶記錄：
{{events}}

要求：
- 突出最關鍵、最穩定、最影響關係判斷的事實
- 確認在一起 / 確認分手 / 複合
- 訂婚 / 結婚 / 離婚
- 戀愛週年、結婚紀念日、在一起多久
- 明確的長期關係身份（如戀人、前任、配偶）
- 共同生活的重要里程碑（如同居、見家長、共同養寵物）
- 普通日常聊天
- 一般情緒波動
- 暫時性的矛盾或曖昧
- 普通偏好資訊
- 任何不確定、推測性的內容
- 用第三人稱，事實性描述
- 80-180字
- 不要使用 JSON、列表符號、標題或格式標記

核心記憶總結：`;

export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
    autoSummarizeEnabled: true,
    autoBuildCoreEnabled: true,
    vectorRecallEnabled: true,
    maxLongTermEntries: 500,
    summarizationEventInterval: 80,
    coreSummarizationInterval: 5,
    shortTermTokenBudget: 100000,
    coreMemoryTokenBudget: 100000,
    longTermTokenBudget: 100000,
    summarizationPrompt: DEFAULT_SUMMARIZATION_PROMPT,
    coreMemoryPrompt: DEFAULT_CORE_MEMORY_PROMPT,
    vnSummaryPrompt: "",
    shortTermAllowedSources: {
        chat: true,
        group_chat: true,
        moments: true,
        checkphone: true,
        diary: true,
        xiaohongshu: true,
        interview_magazine: true,
        cocreate: true,
        game: true,
        story: true,
        vn: true,
        adventure: true,
        custom_app: true,
    },
};
