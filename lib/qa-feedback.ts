import { kvGet, kvSet, registerKvMigration } from "./kv-db";

// ── 工坊反饋單本地儲存（P5）─────────────────────────
// 使用者提的、工坊改不了的核心需求，整理成結構化反饋單本地留存。
// 連了 GitHub 會同時開 issue；沒連就靠本地 + 複製。

const QA_FEEDBACK_KEY = "ai_phone_qa_feedback_v1";
registerKvMigration(QA_FEEDBACK_KEY);

export type QaFeedbackTicket = {
    id: string;
    ts: number;
    kind: "feature" | "bug" | "other";
    title: string;
    detail: string;
    /** 自動附帶的環境資訊 */
    environment: string;
    /** 若已開 issue */
    issueUrl?: string;
};

const MAX_TICKETS = 100;

export function loadQaFeedback(): QaFeedbackTicket[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(QA_FEEDBACK_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as QaFeedbackTicket[];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveQaFeedbackTicket(ticket: QaFeedbackTicket): void {
    if (typeof window === "undefined") return;
    const all = [ticket, ...loadQaFeedback()].slice(0, MAX_TICKETS);
    kvSet(QA_FEEDBACK_KEY, JSON.stringify(all));
}

export function updateQaFeedbackTicket(id: string, patch: Partial<QaFeedbackTicket>): void {
    if (typeof window === "undefined") return;
    const all = loadQaFeedback().map((t) => (t.id === id ? { ...t, ...patch } : t));
    kvSet(QA_FEEDBACK_KEY, JSON.stringify(all));
}

export function captureQaEnvironment(): string {
    if (typeof window === "undefined") return "";
    const parts = [
        `視口 ${window.innerWidth}×${window.innerHeight}@${window.devicePixelRatio}x`,
        navigator.language,
        navigator.userAgent.slice(0, 120),
    ];
    return parts.join(" | ");
}

export function formatQaFeedbackMarkdown(ticket: QaFeedbackTicket): string {
    const kindLabel = ticket.kind === "feature" ? "功能建議" : ticket.kind === "bug" ? "問題反饋" : "其它";
    return [
        `## ${ticket.title}`,
        "",
        `**型別**：${kindLabel}`,
        `**時間**：${new Date(ticket.ts).toLocaleString("zh-CN")}`,
        "",
        "### 描述",
        ticket.detail,
        "",
        "### 環境",
        ticket.environment,
        "",
        "---",
        "_由工坊自動整理提交_",
    ].join("\n");
}
