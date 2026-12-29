"use client";

// 獨家特調 · 聯結器管理（酒櫃頁頭部開啟的底部彈層）。
// 聯結器是玩家自己的外部介面配置：名字、地址、請求頭（金鑰在這）、請求體模板。
// 機括材料只宣告名字，介面裡 mix.call(名字, 引數) 由宿主代調（見 lib/mixology/connectors）。
// 不是材料：不進酒櫃列表、不匯出、不上大廳，永遠只留在本機。

import { useEffect, useRef, useState } from "react";
import { Plug, Trash2, X } from "lucide-react";
import type { MixConnector, MixConnectorResponse } from "@/lib/mixology/types";
import { createMixId, MIX_CONNECTOR_NAME_RE } from "@/lib/mixology/types";
import { deleteMixConnector, loadMixConnectors, MIX_CONNECTORS_UPDATED_EVENT, saveMixConnector } from "@/lib/mixology/storage";
import {
    findBadMixConnectorHeaderLine,
    formatMixConnectorHeaders,
    maskMixUrlSecrets,
    MIX_CONNECTOR_PRESETS,
    normalizeMixConnectorParams,
    parseMixConnectorHeaders,
    runMixConnector,
} from "@/lib/mixology/connectors";
import { MixConfirm } from "./mixology-shared";
import { clipText } from "@/lib/clip-text";

type Draft = {
    id: string;
    name: string;
    note: string;
    url: string;
    method: "POST" | "GET";
    headersText: string;
    body: string;
    response: MixConnectorResponse;
    preset?: string;
    createdAt: number;
};

function draftOf(connector?: MixConnector): Draft {
    return {
        id: connector?.id ?? createMixId("mixconn"),
        name: connector?.name ?? "",
        note: connector?.note ?? "",
        url: connector?.url ?? "",
        method: connector?.method ?? "POST",
        headersText: formatMixConnectorHeaders(connector?.headers),
        body: connector?.body ?? "",
        response: connector?.response ?? "json",
        preset: connector?.preset,
        createdAt: connector?.createdAt ?? Date.now(),
    };
}

const DEFAULT_TEST_PARAMS = '{ "text": "你好，這是一次聯結器測試。" }';

/** 請求頭裡像金鑰的值打碼顯示：列表頁別把金鑰亮出來 */
function maskSecrets(headers: Record<string, string>): string {
    return Object.entries(headers)
        .filter(([key]) => /authorization|key|token|secret/i.test(key))
        .map(([key, value]) => `${key}: ${value.length > 10 ? `${value.slice(0, 6)}…${value.slice(-3)}` : "•••"}`)
        .join(" · ");
}

export function MixConnectorSheet({ onClose, onToast }: { onClose: () => void; onToast: (message: string) => void }) {
    const [list, setList] = useState<MixConnector[]>(() => loadMixConnectors());
    const [draft, setDraft] = useState<Draft | null>(null);
    const [error, setError] = useState("");
    const [removing, setRemoving] = useState<MixConnector | null>(null);
    // 試呼叫：引數 JSON + 結果摘要
    const [testParams, setTestParams] = useState(DEFAULT_TEST_PARAMS);
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState("");
    // 換了正在編輯的內容後，之前那次試呼叫晚到的結果不能再顯示
    const testSeq = useRef(0);
    const testOwner = useRef("");
    // 同名要覆蓋掉別件時，先停下來問
    const [overwriting, setOverwriting] = useState<MixConnector | null>(null);

    useEffect(() => {
        const refresh = () => setList(loadMixConnectors());
        window.addEventListener(MIX_CONNECTORS_UPDATED_EVENT, refresh);
        return () => window.removeEventListener(MIX_CONNECTORS_UPDATED_EVENT, refresh);
    }, []);

    const clearTest = () => {
        testSeq.current += 1;
        setTesting(false);
        setTestResult("");
    };

    const openEditor = (connector?: MixConnector) => {
        setDraft(draftOf(connector));
        setError("");
        clearTest();
        // 試呼叫的參數不帶到別件聯結器上；重開同一件保留
        const owner = connector?.id ?? "";
        if (testOwner.current !== owner) setTestParams(DEFAULT_TEST_PARAMS);
        testOwner.current = owner;
    };

    const applyPreset = (presetId: string) => {
        const preset = MIX_CONNECTOR_PRESETS.find((p) => p.id === presetId);
        if (!preset || !draft) return;
        const built = preset.build();
        setDraft({
            ...draft,
            name: draft.name || built.name,
            note: built.note ?? "",
            url: built.url,
            method: built.method,
            headersText: formatMixConnectorHeaders(built.headers),
            body: built.body,
            response: built.response,
            preset: preset.id,
        });
        setError("");
        clearTest();
    };

    const toConnector = (): MixConnector | { err: string } => {
        if (!draft) return { err: "沒有正在編輯的聯結器。" };
        const name = draft.name.trim().toLowerCase();
        if (!MIX_CONNECTOR_NAME_RE.test(name)) return { err: "名字只能用小寫字母、數字、- 和 _，以字母或數字開頭，最長 32 位。" };
        const url = draft.url.trim();
        try {
            const parsed = new URL(url.replace(/\{\{[^}]*\}\}/g, "x"));
            if (!/^https?:$/.test(parsed.protocol)) throw new Error("bad");
        } catch {
            return { err: "地址要是完整的 http(s) 連結。" };
        }
        const badLine = findBadMixConnectorHeaderLine(draft.headersText);
        if (badLine) return { err: `請求標頭第 ${badLine} 行格式不對，要寫成「名字: 值」。` };
        return {
            id: draft.id,
            name,
            note: draft.note.trim() || undefined,
            url,
            method: draft.method,
            headers: parseMixConnectorHeaders(draft.headersText),
            body: draft.body,
            response: draft.response,
            preset: draft.preset,
            createdAt: draft.createdAt,
            updatedAt: Date.now(),
        };
    };

    const handleSave = () => {
        const connector = toConnector();
        if ("err" in connector) { setError(connector.err); return; }
        const clash = list.find((c) => c.name === connector.name && c.id !== connector.id);
        if (clash) { setOverwriting(connector); return; }
        commit(connector);
    };

    const commit = (connector: MixConnector) => {
        const clash = list.find((c) => c.name === connector.name && c.id !== connector.id);
        saveMixConnector(connector);
        setList(loadMixConnectors());
        setDraft(null);
        onToast(clash ? `「${connector.name}」已儲存，頂掉了原來同名的那件。` : `聯結器「${connector.name}」已儲存。`);
    };

    const handleTest = async () => {
        const connector = toConnector();
        if ("err" in connector) { setError(connector.err); return; }
        let params: unknown;
        try {
            params = JSON.parse(testParams.trim() || "{}");
        } catch {
            setError("試呼叫的參數不是合法 JSON。");
            return;
        }
        const normalized = normalizeMixConnectorParams(params);
        if ("err" in normalized) { setError(normalized.err); return; }
        setError("");
        setTesting(true);
        setTestResult("請求中…");
        const seq = ++testSeq.current;
        try {
            const result = await runMixConnector(connector, normalized.params);
            if (seq !== testSeq.current) return;
            if (!result.ok) { setTestResult(`失敗：${result.error}`); return; }
            const full = typeof result.data === "string" ? result.data : JSON.stringify(result.data) ?? "";
            setTestResult(`HTTP ${result.status} · ${clipText(full, 300)}${full.length > 300 ? "…" : ""}`);
        } finally {
            if (seq === testSeq.current) setTesting(false);
        }
    };

    return (
        <div className="mix-sheet-mask" onClick={onClose}>
            <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="mix-sheet-head">
                    <div className="mix-sheet-title">{draft ? (list.some((c) => c.id === draft.id) ? "編輯聯結器" : "新建聯結器") : "聯結器"}</div>
                    <button type="button" className="mix-icon-btn" onClick={draft ? () => setDraft(null) : onClose} aria-label={draft ? "返回" : "關閉"}><X size={18} /></button>
                </div>
                <div className="mix-sheet-body">
                    {!draft ? (
                        <>
                            <div className="mix-struct-note" style={{ marginTop: 4 }}>
                                聯結器是你自己的外部介面（地址、金鑰、請求內容範本都只存在本機）。機括材料只宣告要用的名字，
                                介面點選時由應用代為發請求，材料自己碰不到金鑰，資料也只會發往你填的地址。
                            </div>
                            {list.length ? (
                                <div className="mix-conn-list">
                                    {list.map((connector) => (
                                        <button type="button" className="mix-conn-row" key={connector.id} onClick={() => openEditor(connector)}>
                                            <span className="mix-conn-icon"><Plug size={15} /></span>
                                            <span className="mix-conn-main">
                                                <span className="mix-conn-name">{connector.name}</span>
                                                <span className="mix-conn-sub">{connector.note || maskMixUrlSecrets(connector.url)}</span>
                                                {maskSecrets(connector.headers) ? <span className="mix-conn-sub">{maskSecrets(connector.headers)}</span> : null}
                                            </span>
                                            <span
                                                role="button"
                                                tabIndex={0}
                                                className="mix-icon-btn"
                                                aria-label={`刪除聯結器 ${connector.name}`}
                                                onClick={(e) => { e.stopPropagation(); setRemoving(connector); }}
                                                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); setRemoving(connector); } }}
                                            >
                                                <Trash2 size={15} />
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            ) : (
                                <div className="mix-empty" style={{ padding: "26px 0" }}>還沒有聯結器。官方機括「朗讀」需要一個叫 tts 的，用下面的預設一鍵建好。</div>
                            )}
                            <div className="mix-conn-actions">
                                <button type="button" className="mix-pill-btn" onClick={() => openEditor()}>自己寫一個</button>
                                {MIX_CONNECTOR_PRESETS.map((preset) => (
                                    <button
                                        type="button"
                                        className="mix-pill-btn"
                                        data-tone="gold"
                                        key={preset.id}
                                        onClick={() => {
                                            const built = preset.build();
                                            openEditor();
                                            setDraft({ ...draftOf(), name: built.name, note: built.note ?? "", url: built.url, method: built.method, headersText: formatMixConnectorHeaders(built.headers), body: built.body, response: built.response, preset: preset.id });
                                        }}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="mix-conn-actions" style={{ marginTop: 4 }}>
                                {MIX_CONNECTOR_PRESETS.map((preset) => (
                                    <button type="button" className="mix-pill-btn" data-tone={draft.preset === preset.id ? "gold" : "ghost"} key={preset.id} onClick={() => applyPreset(preset.id)}>
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                            {draft.preset ? (
                                <div className="mix-form-note">{MIX_CONNECTOR_PRESETS.find((p) => p.id === draft.preset)?.note}</div>
                            ) : null}
                            <label className="mix-form-label">名字 · <b>機括按它找</b></label>
                            <input className="mix-input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="例：tts（小寫字母、數字、-、_）" spellCheck={false} autoCapitalize="none" />
                            <label className="mix-form-label">備註</label>
                            <input className="mix-input" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="給自己看的說明，選填" />
                            <label className="mix-form-label">地址 · <b>必填</b></label>
                            <input className="mix-input" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="https://…" spellCheck={false} autoCapitalize="none" />
                            <div className="mix-conn-two">
                                <label className="mix-conn-field">
                                    <span className="mix-form-label">方法</span>
                                    <select className="mix-input" value={draft.method} onChange={(e) => setDraft({ ...draft, method: e.target.value === "GET" ? "GET" : "POST" })}>
                                        <option value="POST">POST</option>
                                        <option value="GET">GET</option>
                                    </select>
                                </label>
                                <label className="mix-conn-field">
                                    <span className="mix-form-label">回應交給機括的形式</span>
                                    <select className="mix-input" value={draft.response} onChange={(e) => setDraft({ ...draft, response: (e.target.value as MixConnectorResponse) })}>
                                        <option value="json">JSON（解析成物件）</option>
                                        <option value="text">文字</option>
                                        <option value="blob">二進位制（聲音／圖片，轉成 data: URL）</option>
                                    </select>
                                </label>
                            </div>
                            <label className="mix-form-label">請求標頭 · <b>金鑰寫在這</b></label>
                            <textarea
                                className="mix-textarea"
                                data-code="true"
                                style={{ minHeight: 80 }}
                                value={draft.headersText}
                                onChange={(e) => setDraft({ ...draft, headersText: e.target.value })}
                                placeholder={"一行一條「名字: 值」，例：\nContent-Type: application/json\nAuthorization: Bearer sk-…"}
                                spellCheck={false}
                                autoCapitalize="none"
                            />
                            {draft.method === "POST" ? (
                                <>
                                    <label className="mix-form-label">請求內容範本</label>
                                    <textarea
                                        className="mix-textarea"
                                        data-code="true"
                                        style={{ minHeight: 150 }}
                                        value={draft.body}
                                        onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                                        placeholder={'{{參數名}} 會換成機括 mix.call 傳來的參數，{{參數名|預設值}} 可給預設值。範本是 JSON 時，替進去的字串會自動轉義。\n例：{ "text": "{{text}}", "voice": "{{voice|default}}" }'}
                                        spellCheck={false}
                                        autoCapitalize="none"
                                    />
                                </>
                            ) : (
                                <div className="mix-form-note">GET 沒有請求內容；參數寫進地址，例：https://api.example.com/say?text{"={{text}}"}</div>
                            )}
                            <label className="mix-form-label">試呼叫 · <b>參數 JSON</b></label>
                            <textarea
                                className="mix-textarea"
                                data-code="true"
                                style={{ minHeight: 56 }}
                                value={testParams}
                                onChange={(e) => setTestParams(e.target.value)}
                                spellCheck={false}
                                autoCapitalize="none"
                            />
                            <div className="mix-conn-actions">
                                <button type="button" className="mix-pill-btn" data-tone="ghost" onClick={() => void handleTest()} disabled={testing}>{testing ? "請求中…" : "發一次試試"}</button>
                                <button type="button" className="mix-pill-btn" onClick={handleSave}>儲存</button>
                            </div>
                            {testResult ? <div className="mix-form-note" style={{ wordBreak: "break-all" }}>{testResult}</div> : null}
                            {error ? <div className="mix-form-error">{error}</div> : null}
                            <div className="mix-struct-note" style={{ marginTop: 10 }}>
                                介面需要允許瀏覽器跨網域存取（CORS），否則請求發不出去。金鑰只存本機，不隨材料匯出，也不會上大廳。
                            </div>
                        </>
                    )}
                </div>
            </div>
            {overwriting ? (
                <MixConfirm
                    title={`已經有叫「${overwriting.name}」的聯結器`}
                    body="儲存後原來那一件會被換掉，裡面填的地址和金鑰也一起不見。"
                    confirmText="覆蓋"
                    tone="danger"
                    onConfirm={() => { setOverwriting(null); commit(overwriting); }}
                    onCancel={() => setOverwriting(null)}
                />
            ) : null}
            {removing ? (
                <MixConfirm
                    title={`刪除聯結器「${removing.name}」？`}
                    body="用到它的機括會在呼叫時報「本機沒有這個聯結器」。"
                    confirmText="刪除"
                    tone="danger"
                    onConfirm={() => { deleteMixConnector(removing.id); setList(loadMixConnectors()); setRemoving(null); }}
                    onCancel={() => setRemoving(null)}
                />
            ) : null}
        </div>
    );
}
