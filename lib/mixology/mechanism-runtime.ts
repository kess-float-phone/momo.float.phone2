"use client";

// lib/mixology/mechanism-runtime.ts
// 獨家特調 · 機括鉤子的沙盒宿主。
//
// 隔離靠三層，缺一不可：
// ① sandbox="allow-scripts" 且不給 allow-same-origin —— 沙盒拿到的是不透明源，
//    碰不到宿主頁面的 DOM、localStorage、IndexedDB，也讀不到別的 iframe。
// ② 文件內宣告 default-src 'none' 的 CSP —— 斷掉 fetch / XHR / WebSocket /
//    圖片信標等一切出站途徑。第①層擋的是"讀宿主"，這一層擋的是"往外送"，
//    機括看得到對話內容，不能把它發到任何地方去。
// ③ 超時熔斷 —— 到點沒還結果就掐掉，這一輪當作沒有機括。死迴圈拖不垮對局。
//
// 通道上只跑一件事：應用遞一份資料包，沙盒還一份結果。沒有別的指令。

import {
    normalizeHookResult,
    type MixHook,
    type MixHookPayload,
    type MixHookResult,
} from "./mechanism-protocol";

/** 單次鉤子的執行上限：超時就掐，這一輪當作沒有機括 */
export const MIX_HOOK_TIMEOUT_MS = 2_000;
/** 沙盒空閒多久後回收（同一局裡連著幾輪都會用到，不必每輪重建） */
const IDLE_DISPOSE_MS = 120_000;

type PendingCall = {
    resolve: (result: MixHookResult) => void;
    timer: number;
};

/**
 * 沙盒裡跑的引導程式碼。
 * 機括作者寫的是幾個可選函式：
 *   function onSessionStart(ctx) {}
 *   function onBeforeSend(ctx) { return { text: ... } }
 *   function onAfterReply(ctx) { return { state: { 好感度: 61 } } }
 *   function onSessionEnd(ctx) {}
 * 返回值必須是能結構化克隆的普通物件；返回別的（函式、DOM、迴圈引用）會被
 * postMessage 拒絕，這裡兜住並當作「沒有返回」處理。
 */
/** 作者程式碼裡出現 </script 會提前閉合標籤，轉義掉 */
function escapeScriptEnd(code: string): string {
    return code.replace(/<\/(script)/gi, "<\\/$1");
}

/** 內層 Worker 的超時：比宿主側短一檔，讓"掐掉並回話"發生在宿主兜底之前 */
const WORKER_TIMEOUT_MS = 1_500;

/**
 * 沙盒是兩層套的，各管一件事：
 * - 外層 iframe：sandbox="allow-scripts" 無 same-origin（不透明源，碰不到宿主），
 *   加 CSP 斷掉一切出站。它只負責隔離與轉發，自己不跑作者程式碼。
 * - 內層 Worker：真正跑作者程式碼的地方。選 Worker 是因為它能被 terminate() 強殺——
 *   iframe 裡的 while(true) 就算把 iframe 從 DOM 摘掉也停不下來，會一直燒著 CPU
 *   把後面每一次呼叫都拖垮；Worker 是唯一能真正掐斷死迴圈的辦法。
 */
function buildBootstrap(script: string): string {
    const tag = "script";
    // Worker 裡跑的東西：作者程式碼 + 一個派發器。作者程式碼單獨成段拼進去，
    // 語法錯誤只讓 Worker 起不來，外層通道照常活著。
    // 出網能力在作者程式碼之前就刪掉。實測 CSP 的 connect-src 不能可靠地繼承進
    // blob: Worker（fetch 照樣發得出去），所以不能只靠 CSP。
    // Worker 裡沒有 DOM，拿不到新的 realm，刪掉就是真的沒有——這也是選 Worker
    // 而不是在 iframe 裡跑作者程式碼的又一個理由：iframe 裡可以再開一個 iframe 把
    // 原版函式偷回來，Worker 裡沒有這條路。巢狀 Worker 同理必須堵死。
    const lockdown = `(function(){
  var gone = ["fetch","XMLHttpRequest","WebSocket","EventSource","importScripts",
              "Worker","SharedWorker","BroadcastChannel","indexedDB","caches",
              "Request","Response","openDatabase"];
  for (var i = 0; i < gone.length; i++) {
    try { delete self[gone[i]]; } catch (e) {}
    try { Object.defineProperty(self, gone[i], { value: undefined, configurable: false, writable: false }); } catch (e) {}
  }
  try { delete self.navigator.sendBeacon; } catch (e) {}
  try { Object.defineProperty(self.navigator, "sendBeacon", { value: undefined, configurable: false, writable: false }); } catch (e) {}
})();`;
    const workerSource = `${lockdown}
${script}
;self.onmessage = function (event) {
  var data = event.data || {};
  var names = { sessionStart: "onSessionStart", beforeSend: "onBeforeSend", rawReply: "onRawReply", afterReply: "onAfterReply", sessionEnd: "onSessionEnd" };
  var fn = self[names[data.hook]];
  if (typeof fn !== "function") { self.postMessage({ callId: data.callId, json: "" }); return; }
  function done(value) {
    var json = "";
    // 統一走 JSON：函式、undefined、DOM 殘留會被自然丟掉，迴圈引用在這裡拋錯
    try { json = JSON.stringify(value === undefined ? null : value); } catch (e) { json = ""; }
    self.postMessage({ callId: data.callId, json: json || "" });
  }
  var out = null;
  try { out = fn(data.payload); } catch (err) { self.postMessage({ callId: data.callId, json: "" }); return; }
  if (out && typeof out.then === "function") { out.then(done, function () { done(null); }); return; }
  done(out);
};`;
    const boot = `(function(){"use strict";
  var worker = null, url = "", timers = {};
  function spawn(){
    try{
      url = URL.createObjectURL(new Blob([WORKER_SOURCE], {type:"text/javascript"}));
      worker = new Worker(url);
      worker.onmessage = function(e){
        var d = e.data || {};
        if (timers[d.callId]) { clearTimeout(timers[d.callId]); delete timers[d.callId]; }
        reply(d.callId, d.json);
      };
      worker.onerror = function(){ /* 作者程式碼起不來：後續呼叫一律走超時兜底 */ };
    }catch(err){ worker = null; }
  }
  function reply(callId, json){
    var result = null;
    try{ result = json ? JSON.parse(json) : null; }catch(e){ result = null; }
    try{ parent.postMessage({source:"mix-mechanism",callId:callId,result:result},"*"); }catch(e){}
  }
  function kill(){
    try{ worker && worker.terminate(); }catch(e){}
    try{ url && URL.revokeObjectURL(url); }catch(e){}
    worker = null;
    spawn();
  }
  window.addEventListener("message", function(event){
    var data = event.data;
    if(!data || data.source !== "mix-mechanism-host" || typeof data.callId !== "number") return;
    if(!worker){ reply(data.callId, ""); return; }
    timers[data.callId] = setTimeout(function(){
      delete timers[data.callId];
      // 到點沒回話：多半是死迴圈，強殺並立刻重建，下一次呼叫還能用
      kill();
      reply(data.callId, "");
    }, ${WORKER_TIMEOUT_MS});
    try{ worker.postMessage({ callId: data.callId, hook: data.hook, payload: data.payload }); }
    catch(e){ clearTimeout(timers[data.callId]); delete timers[data.callId]; reply(data.callId, ""); }
  });
  spawn();
  parent.postMessage({source:"mix-mechanism",ready:true},"*");
})();`;
    return [
        '<!doctype html><html><head><meta charset="utf-8"/>',
        // default-src 'none' 斷掉一切出站（fetch / XHR / WebSocket / 圖片信標）；
        // 只額外放行 blob: 的指令碼與 worker，否則內層 Worker 起不來。
        // 注意不給 'unsafe-eval'：作者程式碼是當成指令碼文本餵給 Worker 的，不需要 eval。
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' blob:; worker-src blob:; child-src blob:; style-src \'unsafe-inline\'"/>',
        "</head><body>",
        `<${tag}>var WORKER_SOURCE = ${JSON.stringify(workerSource)};</${tag}>`,
        `<${tag}>${escapeScriptEnd(boot)}</${tag}>`,
        "</body></html>",
    ].join("");
}

/** 一件機括在一個對局裡的沙盒例項 */
class MechanismSandbox {
    private frame: HTMLIFrameElement | null = null;
    private pending = new Map<number, PendingCall>();
    private nextCallId = 1;
    private idleTimer = 0;
    /** 沙盒引導完成的訊號：srcdoc 解析完之前 postMessage 會丟，必須等它先說話 */
    private ready: Promise<void> | null = null;
    private markReady: (() => void) | null = null;
    private readonly onMessage: (event: MessageEvent) => void;

    constructor(private readonly script: string) {
        this.onMessage = (event: MessageEvent) => {
            if (!this.frame || event.source !== this.frame.contentWindow) return;
            const data = event.data as Record<string, unknown> | null;
            if (!data || data.source !== "mix-mechanism") return;
            if (data.ready === true) { this.markReady?.(); return; }
            const callId = Number(data.callId);
            const call = this.pending.get(callId);
            if (!call) return;
            this.pending.delete(callId);
            window.clearTimeout(call.timer);
            call.resolve(normalizeHookResult(data.result));
        };
    }

    private ensureFrame(): HTMLIFrameElement {
        if (this.frame) return this.frame;
        this.ready = new Promise<void>((resolve) => { this.markReady = resolve; });
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", "allow-scripts");
        frame.setAttribute("aria-hidden", "true");
        frame.style.cssText = "position:absolute;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-9999px";
        frame.srcdoc = buildBootstrap(this.script);
        document.body.appendChild(frame);
        window.addEventListener("message", this.onMessage);
        this.frame = frame;
        return frame;
    }

    private touch(): void {
        window.clearTimeout(this.idleTimer);
        this.idleTimer = window.setTimeout(() => this.dispose(), IDLE_DISPOSE_MS);
    }

    async invoke(hook: MixHook, payload: MixHookPayload): Promise<MixHookResult> {
        if (typeof window === "undefined" || typeof document === "undefined") return {};
        const frame = this.ensureFrame();
        this.touch();
        const callId = this.nextCallId++;
        return new Promise<MixHookResult>((resolve) => {
            const timer = window.setTimeout(() => {
                this.pending.delete(callId);
                // 超時通常意味著死迴圈，沙盒已經廢了——整個回收，下次重建
                this.dispose();
                resolve({});
            }, MIX_HOOK_TIMEOUT_MS);
            this.pending.set(callId, { resolve, timer });
            // 注意不要去讀 frame.contentWindow.document：沙盒沒有 same-origin，
            // 那一下會拋跨域錯誤，整個呼叫會靜默變成"沒有機括"。
            void (this.ready ?? Promise.resolve()).then(() => {
                try {
                    frame.contentWindow?.postMessage({ source: "mix-mechanism-host", callId, hook, payload }, "*");
                } catch {
                    // 遞不進去就當沒有機括，超時兜底
                }
            });
        });
    }

    dispose(): void {
        window.clearTimeout(this.idleTimer);
        for (const call of this.pending.values()) {
            window.clearTimeout(call.timer);
            call.resolve({});
        }
        this.pending.clear();
        window.removeEventListener("message", this.onMessage);
        this.frame?.remove();
        this.frame = null;
        this.ready = null;
        this.markReady = null;
    }
}

/** 對局 × 機括 → 沙盒。同一局裡連著幾輪複用同一個例項 */
const sandboxes = new Map<string, MechanismSandbox>();

function sandboxKey(sessionId: string, materialId: string): string {
    return `${sessionId}::${materialId}`;
}

/** 跑一次鉤子；沙盒沒建就現建。任何異常都收斂成空結果 */
export async function runMixHook(
    sessionId: string,
    materialId: string,
    script: string,
    hook: MixHook,
    payload: MixHookPayload,
): Promise<MixHookResult> {
    if (!script.trim()) return {};
    const key = sandboxKey(sessionId, materialId);
    let sandbox = sandboxes.get(key);
    if (!sandbox) {
        sandbox = new MechanismSandbox(script);
        sandboxes.set(key, sandbox);
    }
    try {
        return await sandbox.invoke(hook, payload);
    } catch {
        return {};
    }
}

/** 退出對局時收掉這一局的全部沙盒 */
export function disposeMixSandboxes(sessionId: string): void {
    for (const [key, sandbox] of [...sandboxes.entries()]) {
        if (!key.startsWith(`${sessionId}::`)) continue;
        sandbox.dispose();
        sandboxes.delete(key);
    }
}

/** 材料被改過之後舊沙盒裡跑的還是老程式碼，編輯儲存時清掉 */
export function disposeMixSandboxesForMaterial(materialId: string): void {
    for (const [key, sandbox] of [...sandboxes.entries()]) {
        if (!key.endsWith(`::${materialId}`)) continue;
        sandbox.dispose();
        sandboxes.delete(key);
    }
}
