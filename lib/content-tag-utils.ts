import type { Prompt } from "./settings-types";
import { CONTENT_APP_LABELS } from "./settings-types";
import {
    CHECKPHONE_TAG_PROFILES,
    getCheckPhonePromptSecondaryTagLabel,
} from "./checkphone-config";

const EXTRA_TAG_LABELS: Record<string, string> = {
    adventure: "冒險",
    add_friend: "加好友",
    dwelling: "棲所",
    offline: "線下",
    followup: "追發",
    timed_wake: "稍後主動聯絡",
    period_care: "經期關心",
    text: "文字",
    voice: "語音",
    video: "影片",
    post: "發帖",
    generate: "生成",
    comment: "評論",
    reply: "回覆",
    npc: "NPC互動",
    npc_reply: "NPC回覆",
    layout: "佈局",
    full: "完整",
    items: "物品",
    entries: "日記生成",
    explore: "探索",
    annotate: "標註",
    discuss: "討論",
    activity: "角色瀏覽互動",
    reaction: "使用者筆記反應",
    mention: "@提及回覆",
    manifest: "清單",
    notes: "筆記",
    notewall: "便籤牆",
    notewall_reply: "便籤牆回覆",
    interview_magazine: "訪談",
    cocreate: "共創",
    action: "動作",
    tool: "工具",
    host: "主持人",
    answer: "角色回答",
    article: "成刊",
    archive: "結束章節",
    write: "正文創作",
};

export type TagProfile = {
    id: string;
    label: string;
    tags: string[];
};

export type TagMinorProfile = TagProfile;

export type TagGroupProfile = {
    id: string;
    label: string;
    tags: string[];
    minors: TagMinorProfile[];
};

const commonMinor = (majorId: string, tags: string[]): TagMinorProfile => ({
    id: `${majorId}_common`,
    label: "通用",
    tags,
});

const profile = (majorId: string, minorId: string, minorLabel: string, tags: string[]): TagMinorProfile => ({
    id: `${majorId}_${minorId}`,
    label: minorLabel,
    tags,
});

export const CONTENT_SCOPE_TAG_GROUPS: TagGroupProfile[] = [
    {
        id: "universal",
        label: "通用",
        tags: [],
        minors: [{ id: "universal_common", label: "通用", tags: [] }],
    },
    {
        id: "chat",
        label: "聊天",
        tags: ["chat"],
        minors: [
            commonMinor("chat", ["chat"]),
            profile("chat", "text", "文字", ["chat", "text"]),
            profile("chat", "voice", "語音", ["chat", "voice"]),
            profile("chat", "video", "影片", ["chat", "video"]),
            profile("chat", "offline", "線下", ["chat", "offline"]),
            profile("chat", "followup", "追發", ["chat", "followup"]),
            profile("chat", "timed_wake", "稍後主動聯絡", ["chat", "timed_wake"]),
            profile("chat", "period_care", "經期關心", ["chat", "period_care"]),
        ],
    },
    {
        id: "moments",
        label: "朋友圈",
        tags: ["moments"],
        minors: [
            commonMinor("moments", ["moments"]),
            profile("moments", "post", "發帖", ["moments", "post"]),
            profile("moments", "comment", "評論", ["moments", "comment"]),
            profile("moments", "reply", "回覆", ["moments", "reply"]),
            profile("moments", "npc", "NPC互動", ["moments", "npc"]),
            profile("moments", "npc_reply", "NPC回覆", ["moments", "npc_reply"]),
        ],
    },
    {
        id: "group_chat",
        label: "群聊",
        tags: ["group_chat"],
        minors: [
            commonMinor("group_chat", ["group_chat"]),
            profile("group_chat", "text", "文字", ["group_chat", "text"]),
            profile("group_chat", "offline", "線下", ["group_chat", "offline"]),
        ],
    },
    {
        id: "diary",
        label: "手記",
        tags: ["diary"],
        minors: [
            commonMinor("diary", ["diary"]),
            profile("diary", "entries", "日記生成", ["diary", "entries"]),
            profile("diary", "notewall", "便籤牆生成", ["diary", "notewall"]),
            profile("diary", "notewall_reply", "便籤牆回覆", ["diary", "notewall_reply"]),
        ],
    },
    {
        id: "xiaohongshu",
        label: "小紅書",
        tags: ["xiaohongshu"],
        minors: [
            commonMinor("xiaohongshu", ["xiaohongshu"]),
            profile("xiaohongshu", "activity", "角色瀏覽互動", ["xiaohongshu", "activity"]),
            profile("xiaohongshu", "reaction", "使用者筆記反應", ["xiaohongshu", "reaction"]),
            profile("xiaohongshu", "comment", "評論回覆", ["xiaohongshu", "comment"]),
            profile("xiaohongshu", "mention", "@提及回覆", ["xiaohongshu", "mention"]),
        ],
    },
    { id: "story", label: "劇情", tags: ["story"], minors: [commonMinor("story", ["story"])] },
    { id: "vn", label: "漫卷", tags: ["vn"], minors: [commonMinor("vn", ["vn"])] },
    { id: "calendar", label: "日曆", tags: ["calendar"], minors: [commonMinor("calendar", ["calendar"])] },
    { id: "adventure", label: "冒險", tags: ["adventure"], minors: [commonMinor("adventure", ["adventure"])] },
    { id: "game", label: "遊戲", tags: ["game"], minors: [commonMinor("game", ["game"])] },
    { id: "add_friend", label: "加好友", tags: ["add_friend"], minors: [commonMinor("add_friend", ["add_friend"])] },
    {
        id: "checkphone",
        label: "查手機",
        tags: ["checkphone"],
        minors: CHECKPHONE_TAG_PROFILES.map((item) => ({
            id: item.id,
            label: item.tags.length > 1 ? resolveContentTagLabel(item.tags[1]) : "通用",
            tags: item.tags,
        })),
    },
    {
        id: "dwelling",
        label: "棲所",
        tags: ["dwelling"],
        minors: [
            commonMinor("dwelling", ["dwelling"]),
            profile("dwelling", "full", "完整佈局", ["dwelling", "full"]),
            profile("dwelling", "items", "物品佈局", ["dwelling", "items"]),
            profile("dwelling", "explore", "探索", ["dwelling", "explore"]),
        ],
    },
    {
        id: "reading",
        label: "閱讀",
        tags: ["reading"],
        minors: [
            commonMinor("reading", ["reading"]),
            profile("reading", "annotate", "標註", ["reading", "annotate"]),
            profile("reading", "discuss", "討論", ["reading", "discuss"]),
        ],
    },
    {
        id: "interview_magazine",
        label: "訪談",
        tags: ["interview_magazine"],
        minors: [
            commonMinor("interview_magazine", ["interview_magazine"]),
            profile("interview_magazine", "answer", "角色回答", ["interview_magazine", "answer"]),
            profile("interview_magazine", "article", "成刊", ["interview_magazine", "article"]),
        ],
    },
    {
        id: "cocreate",
        label: "共創",
        tags: ["cocreate"],
        minors: [
            commonMinor("cocreate", ["cocreate"]),
            profile("cocreate", "write", "正文創作", ["cocreate", "write"]),
            profile("cocreate", "discuss", "討論", ["cocreate", "discuss"]),
            profile("cocreate", "action", "可執行動作", ["cocreate", "action"]),
        ],
    },
];

export const CONTENT_SCOPE_TAG_PROFILES: TagProfile[] = [
    ...CONTENT_SCOPE_TAG_GROUPS.flatMap((group) => group.minors.map((minor) => ({
        id: minor.id,
        label: minor.tags.length === 0 ? "通用（所有功能）" : `${group.label}${minor.tags.length > 1 ? ` · ${minor.label}` : ""}`,
        tags: minor.tags,
    }))),
];

const LEGACY_TAG_MIGRATIONS = new Map<string, string[]>([
    [JSON.stringify(["chat", "chat-text"]), ["chat", "text"]],
    [JSON.stringify(["chat", "chat-voice"]), ["chat", "voice"]],
    [JSON.stringify(["chat", "chat-video"]), ["chat", "video"]],
    [JSON.stringify(["moments_npc"]), ["moments", "npc"]],
    [JSON.stringify(["朋友圈", "NPC回覆"]), ["moments", "npc_reply"]],
    [JSON.stringify(["diary", "entries_generate"]), ["diary", "entries"]],
    [JSON.stringify(["diary", "notewall_generate"]), ["diary", "notewall"]],
    [JSON.stringify(["xiaohongshu", "character_activity"]), ["xiaohongshu", "activity"]],
    [JSON.stringify(["xiaohongshu", "user_post_reaction"]), ["xiaohongshu", "reaction"]],
    [JSON.stringify(["xiaohongshu", "comment_reply"]), ["xiaohongshu", "comment"]],
    [JSON.stringify(["xiaohongshu", "mention_reply"]), ["xiaohongshu", "mention"]],
    [JSON.stringify(["dwelling", "layout_full"]), ["dwelling", "full"]],
    [JSON.stringify(["dwelling", "layout_items"]), ["dwelling", "items"]],
    [JSON.stringify(["interview_magazine", "character_answer"]), ["interview_magazine", "answer"]],
]);

export function normalizePromptScopeTags(tags: unknown): string[] | undefined {
    const normalized = normalizeTags(tags);
    if (!normalized) return undefined;
    const migrated = LEGACY_TAG_MIGRATIONS.get(JSON.stringify(normalized));
    return migrated ? [...migrated] : normalized;
}

export function normalizeTags(tags: unknown): string[] | undefined {
    if (!Array.isArray(tags)) return undefined;
    const normalized = Array.from(
        new Set(
            tags
                .map((tag) => String(tag).trim())
                .filter(Boolean),
        ),
    );
    return normalized.length > 0 ? normalized : undefined;
}

export function areTagsEqual(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every((tag, index) => tag === b[index]);
}

export function resolveContentTagLabel(tag: string): string {
    return EXTRA_TAG_LABELS[tag]
        ?? getCheckPhonePromptSecondaryTagLabel(tag)
        ?? CONTENT_APP_LABELS[tag as keyof typeof CONTENT_APP_LABELS]
        ?? tag;
}

export function getPromptTags(prompt: Pick<Prompt, "tags" | "featureTag" | "followUpOnly">): string[] {
    const normalizedTags = normalizePromptScopeTags(prompt.tags);
    if (normalizedTags) return normalizedTags;
    const tags: string[] = [];
    if (prompt.featureTag) tags.push(prompt.featureTag);
    if (prompt.followUpOnly) tags.push("followup");
    return tags;
}

export function getTagProfileId(tags: string[], profiles: TagProfile[] = CONTENT_SCOPE_TAG_PROFILES): string {
    const matched = profiles.find((profile) => areTagsEqual(profile.tags, tags));
    return matched?.id ?? "__custom__";
}

export function getTagsLabel(tags: string[], profiles: TagProfile[] = CONTENT_SCOPE_TAG_PROFILES): string {
    if (tags.length === 0) return "通用";
    const matched = profiles.find((profile) => areTagsEqual(profile.tags, tags));
    if (matched) return matched.label;
    return tags.map((tag) => resolveContentTagLabel(tag)).join(" · ");
}

export function matchesActiveTags(requiredTags: string[] | null | undefined, activeTags: string[]): boolean {
    if (!requiredTags || requiredTags.length === 0) return true;
    return requiredTags.every((tag) => activeTags.includes(tag));
}

export function filterTagScopedItems<T extends { tags?: string[] }>(items: T[], activeTags: string[]): T[] {
    return items.filter((item) => matchesActiveTags(item.tags, activeTags));
}

export function getActiveAppTags(
    appId: string,
    options?: { appTags?: string[]; followUpCount?: number },
): string[] {
    if (options?.appTags) return [...options.appTags];
    return [appId, ...((options?.followUpCount ?? 0) > 0 ? ["followup"] : [])];
}
