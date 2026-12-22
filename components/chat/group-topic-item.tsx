"use client";

// 群聊設定：公共話題盒（整個群共用的話題摘要，只在這個群裡想起）。
// 常駐 DOM、私聊用 display 收起（同組有指令碼動態插行，條件掛載會讓順序跑掉）。
import { useEffect, useState, type CSSProperties } from "react";
import { ChevronRight, MessagesSquare, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import type { ChatSession } from "@/lib/chat-storage";
import { GROUP_TOPICS_EVENT, deleteGroupTopicBox, loadGroupTopics, type TopicBox } from "@/lib/group-topic-boxes";

function day(iso: string): string {
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? `${d.getMonth() + 1}/${d.getDate()}` : "";
}

export function GroupTopicItem({ session }: { session: ChatSession }) {
    const isGroup = Boolean(session.isGroup);
    const [boxes, setBoxes] = useState<TopicBox[]>(() => (isGroup ? loadGroupTopics(session.id).boxes : []));
    const [open, setOpen] = useState(false);
    const [running, setRunning] = useState(false);
    const [removing, setRemoving] = useState<TopicBox | null>(null);
    const [status, setStatus] = useState("");

    useEffect(() => {
        if (!isGroup) return;
        setBoxes(loadGroupTopics(session.id).boxes);
        const on = () => setBoxes(loadGroupTopics(session.id).boxes);
        window.addEventListener(GROUP_TOPICS_EVENT, on);
        return () => window.removeEventListener(GROUP_TOPICS_EVENT, on);
    }, [isGroup, session.id]);

    const runNow = async () => {
        setRunning(true);
        setStatus("");
        try {
            const { runGroupTopicBoxes } = await import("@/lib/group-chat-engine");
            const result = await runGroupTopicBoxes(session, undefined, { manual: true });
            if (result.running) setStatus("正在整理中，請稍候");
            else if (result.error) setStatus(`整理失敗：${result.error}`);
            else setStatus(result.added ? `新增 ${result.added} 盒` : "還沒有可以整理的舊訊息");
        } finally {
            setRunning(false);
        }
    };

    const sorted = [...boxes].sort((a, b) => b.to.localeCompare(a.to));

    return (
        <>
            <button
                type="button"
                className="menu-item chat-group-topics"
                style={isGroup ? undefined : { display: "none" }}
                onClick={() => setOpen(true)}
            >
                <span className="chat-info-icon" style={{ "--icon-color": "var(--c-icon-teal)" } as CSSProperties}>
                    <MessagesSquare size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">公共話題盒</span>
                    <span className="menu-desc">群裡聊過的話題，大家都記得</span>
                </div>
                <div className="menu-right">
                    <span className="menu-desc mr-1">{boxes.length ? `${boxes.length} 盒` : "還沒有"}</span>
                    <ChevronRight size={16} />
                </div>
            </button>

            {open ? (
                <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setOpen(false)}>
                    <div className="modal-sheet group-topic-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setOpen(false)}><X size={18} /></button>
                            <h3 className="modal-title">公共話題盒</h3>
                            <span style={{ width: 44 }} />
                        </div>
                        <div className="modal-body modal-body-tight" data-ui="modal-body">
                            <p className="ts-12 text-secondary group-topic-note">最近 40 則保留原文，更早的累積 100 則自動整理一次。</p>
                            <button className="ui-btn ui-btn-outline w-full group-topic-run" disabled={running} onClick={() => void runNow()}>
                                {running ? "整理中..." : "現在整理"}
                            </button>
                            {status ? <p className="ts-12 text-secondary group-topic-status" role="status">{status}</p> : null}
                            {sorted.length === 0 ? <p className="ts-12 text-secondary group-topic-empty">還沒有話題盒</p> : null}
                            {sorted.map(box => (
                                <div key={box.id} className="g-card memory-report-card group-topic-card">
                                    <div className="mem-report-head">
                                        <span className="ts-12" style={{ fontWeight: 700 }}>{box.title}</span>
                                        <div className="mem-report-actions">
                                            <span className="ts-11 text-secondary">{day(box.from)}–{day(box.to)}・{box.count} 則</span>
                                            <button className="group-topic-delete" aria-label="刪除這盒" onClick={() => setRemoving(box)}>
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    </div>
                                    <p className="ts-12 leading-[1.7]">{box.summary}</p>
                                    {box.tags.length ? <p className="ts-11 text-secondary">{box.tags.map(tag => `#${tag}`).join(" ")}</p> : null}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            ) : null}

            {removing ? (
                <ConfirmDialog
                    title="刪除這個話題盒？"
                    message={`「${removing.title}」會從這個群的話題裡移除，聊天紀錄不受影響。`}
                    icon={Trash2}
                    variant="danger"
                    confirmLabel="刪除"
                    onConfirm={() => {
                        deleteGroupTopicBox(session.id, removing.id);
                        setRemoving(null);
                    }}
                    onCancel={() => setRemoving(null)}
                />
            ) : null}
        </>
    );
}
