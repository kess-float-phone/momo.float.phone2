"use client";

// 匯入其他平台的對話：貼上或選 .txt（名字：內容，一行一則）→ 指定誰是「我」、誰是角色 → 預覽 → 匯入。
// 未對應的說話者會略過。

import { useRef, useState } from "react";
import type { ChatSession } from "@/lib/chat-storage";
import {
    importChatTextLines,
    parseChatText,
    type ChatTextParseResult,
    type ChatTextRole,
} from "@/lib/chat-text-import";

const MAX_SPEAKERS_SHOWN = 12;

export function ChatTextImportDialog({
    session,
    characterName,
    userName,
    onClose,
}: {
    session: ChatSession;
    characterName: string;
    userName: string;
    onClose: () => void;
}) {
    const fileRef = useRef<HTMLInputElement | null>(null);
    const [text, setText] = useState("");
    const [parsed, setParsed] = useState<ChatTextParseResult | null>(null);
    const [roles, setRoles] = useState<Record<string, ChatTextRole>>({});
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState("");
    const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);

    const analyze = async (source: string) => {
        if (busy) return;
        setBusy(true);
        setResult(null);
        setProgress("解析中…");
        try {
            const next = await parseChatText(source, (done, total) => setProgress(`解析中 ${done} / ${total} 行`));
            const defaults: Record<string, ChatTextRole> = {};
            for (const s of next.speakers) {
                defaults[s.name] = s.name === characterName ? "character" : s.name === userName ? "me" : "skip";
            }
            setParsed(next);
            setRoles(defaults);
            if (next.lines.length === 0) setResult({ success: false, message: "找不到「名字：內容」格式的行" });
        } finally {
            setBusy(false);
            setProgress("");
        }
    };

    const keptCount = parsed
        ? parsed.lines.filter(l => roles[l.speaker] === "me" || roles[l.speaker] === "character").length
        : 0;

    const runImport = async () => {
        if (!parsed || busy) return;
        setBusy(true);
        setResult(null);
        try {
            const r = await importChatTextLines(parsed.lines, roles, session, (done, total) => setProgress(`整理中 ${done} / ${total} 則`));
            setProgress("");
            setResult({ success: true, message: `匯入 ${r.inserted} 則，略過 ${r.skipped} 行` });
            setParsed(null);
            setText("");
        } catch (error) {
            setResult({ success: false, message: error instanceof Error ? error.message : "匯入失敗" });
        } finally {
            setBusy(false);
            setProgress("");
        }
    };

    const preview = parsed
        ? parsed.lines.filter(l => roles[l.speaker] === "me" || roles[l.speaker] === "character").slice(0, 5)
        : [];

    return (
        <div className="modal-overlay" data-ui="modal" onClick={busy ? undefined : onClose}>
            <div className="modal-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header">
                    <h3 className="modal-title">匯入其他平台的對話</h3>
                </div>
                <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
                    {!parsed ? (
                        <>
                            <p className="menu-desc mb-2">每行一則，格式為「名字：內容」，沒有名字的行接在上一則後面。</p>
                            <textarea
                                className="ui-input w-full"
                                rows={6}
                                placeholder={"小明：早安\n小華：早，今天要去哪？"}
                                value={text}
                                onChange={e => setText(e.target.value)}
                                disabled={busy}
                            />
                            <input
                                ref={fileRef}
                                type="file"
                                accept=".txt,text/plain"
                                className="hidden"
                                onChange={async e => {
                                    const file = e.target.files?.[0];
                                    if (fileRef.current) fileRef.current.value = "";
                                    if (file) void analyze(await file.text());
                                }}
                            />
                        </>
                    ) : (
                        <>
                            <p className="menu-desc mb-2">選出誰是你、誰是 {characterName}，其餘略過。</p>
                            {parsed.speakers.slice(0, MAX_SPEAKERS_SHOWN).map(s => (
                                <div key={s.name} className="flex items-center justify-between gap-2 py-1">
                                    <span className="menu-label">{s.name}（{s.count}）</span>
                                    <select
                                        className="ui-input"
                                        value={roles[s.name] || "skip"}
                                        onChange={e => setRoles(prev => ({ ...prev, [s.name]: e.target.value as ChatTextRole }))}
                                        disabled={busy}
                                    >
                                        <option value="skip">略過</option>
                                        <option value="me">我</option>
                                        <option value="character">{characterName}</option>
                                    </select>
                                </div>
                            ))}
                            <p className="menu-desc mt-2">共 {keptCount} 則，預覽前 5 則：</p>
                            {preview.map((l, i) => (
                                <div key={i} className="menu-desc truncate">
                                    {roles[l.speaker] === "me" ? "我" : characterName}：{l.content}
                                </div>
                            ))}
                        </>
                    )}
                    {progress && <p className="menu-desc mt-2">{progress}</p>}
                    {result && (
                        <p className={`mt-2 text-sm ${result.success ? "text-emerald-700" : "text-red-600"}`}>{result.message}</p>
                    )}
                </div>
                <div className="modal-footer" data-ui="modal-footer">
                    <button className="ui-btn ui-btn-outline" onClick={onClose} disabled={busy}>{result?.success ? "完成" : "取消"}</button>
                    {!parsed ? (
                        <>
                            <button className="ui-btn ui-btn-outline" onClick={() => fileRef.current?.click()} disabled={busy}>選擇 .txt</button>
                            <button className="ui-btn ui-btn-primary" onClick={() => void analyze(text)} disabled={busy || !text.trim()}>解析</button>
                        </>
                    ) : (
                        <button
                            className="ui-btn ui-btn-primary"
                            onClick={() => void runImport()}
                            disabled={busy || keptCount === 0}
                        >
                            匯入
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
