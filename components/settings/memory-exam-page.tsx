"use client";

// 設定 › 記憶測驗：用假角色、假聊天把正式的記憶整理跑一遍再問三題。怎麼跑、怎麼清都在 lib/memory-exam/。
import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { SettingRow } from "@/components/ui/setting-row";
import { MAX_CALLS, examState, lastExam, ownPrompts, onExam, startExam, stopExam } from "@/lib/memory-exam/host";
import { VERDICT_SAY, countVerdicts } from "@/lib/memory-exam/text";

export function MemoryExamPage() {
    const state = useSyncExternalStore(onExam, examState, examState);
    const [copied, setCopied] = useState(""), [own] = useState(ownPrompts), [mine, setMine] = useState(true);
    const last = state.running ? null : lastExam(), total = last ? countVerdicts(last.report) : null;
    const copy = async () => {
        try { await navigator.clipboard.writeText(last!.text); setCopied("已複製"); } catch { setCopied("沒有複製成功，再按一次"); }
    };
    return (
        <div className="memory-exam">
            <section className="settings-section">
                <h3 className="settings-menu-section-title">考一次記憶</h3>
                <p className="menu-desc">用假的角色和聊天，照平常的方式整理記憶，再問三題舊事。最多用 {MAX_CALLS} 次 API，重試也算，到了就停。</p>
                <p className="menu-desc">你的角色、聊天、記憶和世界書都不會用到。測驗時讓 Float 開著，關掉或切到別的 App 可能會中斷。</p>
                {own && !state.running && <SettingRow label="用我自己的提示詞考" desc="你改過整理記憶的提示詞。關掉就考內建的那份" checked={mine} onChange={setMine} />}
                <div className="memory-exam-actions">
                    {state.running
                        ? <Button variant="outline" disabled={state.stopping} onClick={stopExam}>{state.stopping ? "停止中" : "停止"}</Button>
                        : <Button variant="primary" onClick={() => { setCopied(""); void startExam({ builtin: !mine }); }}>開始測驗</Button>}
                </div>
                <div role="status">
                    {state.running && <p className="menu-desc">第 {Math.min(state.done + 1, state.total)} 步，共 {state.total} 步：{state.name}。已用 {state.calls} 次 API。</p>}
                    {!state.running && state.notice && <p className="menu-desc">{state.notice}</p>}
                </div>
            </section>
            {last && total && (
                <section className="settings-section">
                    <h3 className="settings-menu-section-title">上次的結果</h3>
                    <p className="menu-desc">{last.report.at}，通過 {total.pass}、沒過 {total.fail}、要人看 {total.look}，用了 {last.report.calls.length} 次 API。</p>
                    {last.report.prompts && <p className="menu-desc">長期記憶的提示詞：平常用{last.report.prompts.summary.usual}，這次送出{last.report.prompts.summary.sent}。核心記憶的：平常用{last.report.prompts.core.usual}，這次送出{last.report.prompts.core.sent}。</p>}
                    <ul className="memory-exam-list">
                        {last.report.questions.map(item => (
                            <li key={item.id} data-verdict={item.verdict}>
                                <span className="memory-exam-name"><span className="menu-label">{item.title}</span><span className="menu-desc">{item.why}</span></span>
                                <span className="memory-exam-verdict">{VERDICT_SAY[item.verdict]}</span>
                            </li>
                        ))}
                    </ul>
                    <h3 className="settings-menu-section-title">每次送出</h3>
                    <ul className="memory-exam-list">
                        {last.report.calls.map(call => (
                            <li key={call.n}>
                                <span className="memory-exam-name"><span className="menu-label">{call.step}</span><span className="menu-desc">送 {call.sent} 字，回 {call.got} 字，{call.cut ? "被截斷" : "沒有截斷"}{call.error ? `，${call.error}` : ""}</span></span>
                                <span className="memory-exam-verdict">第 {call.n} 次</span>
                            </li>
                        ))}
                    </ul>
                    <p className="menu-desc">{last.report.compare?.length ? "感想分開跑和合併跑的對照，還有" : ""}沒過的那幾題，聊天原文、模型回覆和存了什麼都在複製的文字裡。</p>
                    <div className="memory-exam-actions">
                        <Button variant="outline" onClick={() => void copy()}>複製結果</Button>
                    </div>
                    <div role="status">{copied && <p className="menu-desc">{copied}</p>}</div>
                </section>
            )}
        </div>
    );
}
