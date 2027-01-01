"use client";

// 設定 › 更新 Float：看新版改了什麼、按一下同步自己的 fork。查什麼、說哪句話都在 lib/float-update.ts。
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/modal";
import { KEY_LIST_URL, SAY, checkDeploy, clearUpdateKey, currentVersion, hasUpdateKey, isUpdating, keyNeedsWorkflows, loadUpdateState, newKeyUrl, noteWorkflowsOpened, pendingDeploy, runUpdate, saveUpdateKey, saveUpdateRepo, updateRepo, type DeployProgress, type UpdateProblem, type UpdateResult } from "@/lib/float-update";

const ASK_EVERY = 20_000;
const DEPLOY_SAY: Record<DeployProgress, string> = {
    waiting: "已經同步到你的倉庫，等網站換成新版，通常要幾分鐘。",
    ready: "新版好了，重新整理就會換過去。",
    late: "等很久了還沒換好。到你架網站的地方（Vercel 或 Netlify）看看有沒有失敗。",
    unknown: "已經同步到你的倉庫。這裡看不出網站換好了沒，過幾分鐘重新整理看看。",
};

export function UpdatePage({ onOpenBackup }: { onOpenBackup: () => void }) {
    const [, redraw] = useState(0);
    const refresh = useCallback(() => redraw(count => count + 1), []);
    const [busy, setBusy] = useState(isUpdating);
    const [asking, setAsking] = useState(false);
    const [problem, setProblem] = useState<UpdateProblem | null>(null);
    const [already, setAlready] = useState(false);
    const [waiting, setWaiting] = useState(pendingDeploy);
    const [deploy, setDeploy] = useState<DeployProgress>(() => waiting?.from === "" ? "unknown" : "waiting");
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

    const follow = useCallback((run: Promise<UpdateResult>) => {
        setBusy(true);
        setProblem(null);
        void run.then(result => {
            if (!alive.current) return;
            setBusy(false);
            if (result.ok) { setAlready(result.already); setWaiting(pendingDeploy()); } else setProblem(result.problem);
        });
    }, []);
    // 更新到一半離開再回來：接著等同一次
    useEffect(() => { if (isUpdating()) follow(runUpdate()); }, [follow]);

    useEffect(() => {
        if (!waiting) return;
        let timer: ReturnType<typeof setTimeout> | undefined, gone = false;
        const ask = async () => {
            const next = document.visibilityState === "hidden" ? "waiting" : await checkDeploy(waiting);
            if (gone) return;
            setDeploy(next);
            if (next === "waiting") timer = setTimeout(() => void ask(), ASK_EVERY);
        };
        void ask();
        return () => { gone = true; clearTimeout(timer); };
    }, [waiting]);

    const state = loadUpdateState(), repo = updateRepo(), hasKey = hasUpdateKey();
    const behind = (state.behind ?? 0) > 0;
    const news = state.news ?? [];
    const line = busy ? "正在同步到你的倉庫，先不要關掉。"
        : waiting ? (already && deploy !== "ready" ? "你的倉庫已經是最新的。畫面還是舊的話，過幾分鐘重新整理。" : DEPLOY_SAY[deploy])
        : behind ? hasKey ? "" : "照下面設定好鑰匙，就能更新。"
        : !repo ? "先填你的倉庫，才能查有沒有新版。"
        : state.behind === undefined ? "還沒查到有沒有新版，明天會再查。" : "已經是最新的。";

    return (
        <div className="float-update">
            <section className="settings-section">
                <div className="float-update-head">
                    <h3 className="settings-menu-section-title">目前是 {currentVersion()} 版</h3>
                    {waiting ? deploy !== "waiting" && <button type="button" className="settings-pill is-primary" onClick={() => window.location.reload()}>重新整理</button>
                        : behind && hasKey && <button type="button" className="settings-pill is-primary" disabled={busy} onClick={() => setAsking(true)}>{busy ? "更新中" : "更新"}</button>}
                </div>
                {!waiting && behind && (news.length ? news.map(entry => (
                    <div key={entry.version} className="float-update-news">
                        <p className="menu-label">新版 {entry.version}</p>
                        <ul>{entry.lines.map(text => <li key={text}>{text}</li>)}</ul>
                    </div>
                )) : <Say>有新版，這次沒有另外寫說明。</Say>)}
                <div role="status">{line && <Say>{line}</Say>}</div>
                {problem && (
                    <div role="alert">
                        <Say bad>{SAY[problem]}</Say>
                        {problem === "conflict" && <Say>先別按 GitHub 上的 Discard commits，你的改動會不見。</Say>}
                    </div>
                )}
            </section>
            {repo ? <KeySection hasKey={hasKey} repo={repo} busy={busy} needsWorkflows={problem === "workflow" || keyNeedsWorkflows()} onChange={() => { setProblem(null); refresh(); }} /> : <RepoForm onDone={refresh} />}
            {asking && (
                <ConfirmDialog
                    title="先備份再更新"
                    message="聊天都在這支手機裡，先留一份。"
                    confirmLabel="開始更新"
                    extraAction={{ label: "去備份", onClick: () => { setAsking(false); onOpenBackup(); } }}
                    onConfirm={() => { setAsking(false); follow(runUpdate()); }}
                    onCancel={() => setAsking(false)}
                />
            )}
        </div>
    );
}

/** 一句說明：只在標點後面換行，不把詞拆成兩半 */
function Say({ bad, children }: { bad?: boolean; children: string }) {
    return <p className={`${bad ? "mem-api-note" : "menu-desc"} float-update-say`}>{children.split(/(?<=[，。])/).map((part, index) => <span key={index}>{part}</span>)}</p>;
}

/** 一格輸入加右邊的小按鈕；secret 的會遮住 */
function OneField({ label, placeholder, action, secret, save, onDone }: { label: string; placeholder: string; action: string; secret?: boolean; save: (value: string) => Promise<string | null>; onDone: () => void }) {
    const [value, setValue] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const submit = async () => {
        if (busy) return;
        setBusy(true);
        const said = await save(value);
        setBusy(false);
        setError(said);
        if (!said) { setValue(""); onDone(); }
    };
    return (
        <div>
            <div className="float-update-field">
                <input className="ui-input" type={secret ? "password" : "text"} aria-label={label} placeholder={placeholder} value={value} onChange={event => setValue(event.target.value)} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                <button type="button" className="settings-pill" disabled={busy || !value.trim()} onClick={() => void submit()}>{busy ? "確認中" : action}</button>
            </div>
            {error && <div role="alert"><Say bad>{error}</Say></div>}
        </div>
    );
}

function RepoForm({ onDone }: { onDone: () => void }) {
    return (
        <section className="settings-section">
            <h3 className="settings-menu-section-title">你的倉庫</h3>
            <Say>你在 GitHub 上 fork 出來的那一份。</Say>
            <OneField label="你的倉庫" placeholder="帳號/倉庫名稱" action="確認" save={saveUpdateRepo} onDone={onDone} />
        </section>
    );
}

function KeySection({ hasKey, repo, busy, needsWorkflows, onChange }: { hasKey: boolean; repo: string; busy: boolean; needsWorkflows: boolean; onChange: () => void }) {
    const [changing, setChanging] = useState(false);
    const [removing, setRemoving] = useState(false);
    if (hasKey && !changing) return (
        <section className="settings-section">
            <div className="float-update-head">
                <h3 className="settings-menu-section-title">GitHub 鑰匙</h3>
                <span className="float-update-actions">
                    <button type="button" className="settings-pill" disabled={busy} onClick={() => setChanging(true)}>換一把</button>
                    <button type="button" className="settings-pill is-danger" disabled={busy} onClick={() => setRemoving(true)}>刪掉</button>
                </span>
            </div>
            <Say>已經存好，只留在這支手機。</Say>
            {needsWorkflows && (
                <>
                    <div className="float-update-head">
                        <Say>這把還要加開 Workflows，才收得到所有新版。</Say>
                        <a className="settings-pill" href={KEY_LIST_URL} target="_blank" rel="noreferrer" onClick={noteWorkflowsOpened}>去加開權限</a>
                    </div>
                    <Say>在 GitHub 點 Float update，按 Edit，把 Workflows 開成 Read and write，再存起來。鑰匙不用換。</Say>
                </>
            )}
            {removing && (
                <ConfirmDialog
                    title="刪掉這把鑰匙？"
                    message="下次更新前要重新建一把。GitHub 上那把不會跟著刪。"
                    variant="danger"
                    confirmLabel="刪掉"
                    onConfirm={() => { setRemoving(false); clearUpdateKey(); onChange(); }}
                    onCancel={() => setRemoving(false)}
                />
            )}
        </section>
    );
    return (
        <section className="settings-section">
            <div className="float-update-head">
                <h3 className="settings-menu-section-title">{hasKey ? "換一把鑰匙" : "第一次設定"}</h3>
                {hasKey && <button type="button" className="settings-pill" onClick={() => setChanging(false)}>先不換</button>}
            </div>
            <ol className="float-update-steps">
                <li>
                    <span>登入 GitHub，打開建鑰匙的頁面</span>
                    <a className="settings-pill" href={newKeyUrl()} target="_blank" rel="noreferrer">打開</a>
                </li>
                <li><span>Repository access 選 <b>Only select repositories</b>，只選 <b>{repo.split("/")[1]}</b></span></li>
                <li><span>Permissions 裡 <b>Contents</b> 和 <b>Workflows</b> 都要是 <b>Read and write</b>，其他不用開</span></li>
                <li><span>按 <b>Generate token</b>，把那一整串複製貼到下面</span></li>
            </ol>
            <OneField secret label="GitHub 鑰匙" placeholder="github_pat_ 開頭" action="存起來" save={saveUpdateKey} onDone={() => { setChanging(false); onChange(); }} />
            <Say>鑰匙只存在這支手機，不進備份，也不會給角色看。</Say>
        </section>
    );
}
