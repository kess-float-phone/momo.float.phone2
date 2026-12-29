"use client";

// 獨家特調 · 機括的常駐介面。
//
// 跟鉤子的沙盒是兩回事：鉤子是"被叫起來跑一下就結束"的純函式，
// 這裡是"一直掛在螢幕上、有自己狀態"的東西，所以必須常駐不重建——
// 每輪重新插一次的話，播放器會從頭放、記憶區會滾回頂部、頁籤會跳回第一個。
//
// 擺放全交給創作者：畫在哪、畫多大、要不要應用畫的外殼與底板，都是材料自己寫的
// 百分比座標（見 MixPanelLayout）。宿主只保留兩條底線——面板不許被拖到畫面外找不回來，
// 層級不許壓過應用自己的彈窗。除此之外不干涉排版。
//
// 能做的事仍是一張白名單：寫自己的儲存、寫記住的值、以玩家身份發一句話、
// 收起/展開、挪自己、改自己大小、報一下內容多高，以及請宿主代調一個玩家配好的
// 聯結器（mix.call，見 lib/mixology/connectors）。白名單以外的訊息一律不理會。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
    MIX_PANEL_KEEP_IN,
    MIX_PANEL_MAX_Z,
    MIX_PANEL_MIN_H,
    MIX_PANEL_MIN_W,
    normalizeMixDialogueButton,
    type MixDialogueButton,
    type MixDialogueState,
    type MixPanelLayout,
    type MixState,
} from "@/lib/mixology/types";
import { normalizeMechanismStore, type MixMechanismStore } from "@/lib/mixology/mechanism-protocol";
import { normalizeMixConnectorParams, runMixConnector, takeMixConnectorQuota } from "@/lib/mixology/connectors";
import { findMixConnector } from "@/lib/mixology/storage";
import { playMixAudio, stopMixAudio } from "@/lib/mixology/audio-player";

/** 介面能請求的動作，就這幾條 */
type PanelCommand =
    | { name: "boot" }
    | { name: "setStore"; store: unknown }
    | { name: "setState"; state: unknown }
    | { name: "say"; text: unknown }
    | { name: "setOpen"; open: unknown }
    | { name: "box"; box: unknown }
    | { name: "fit"; px: unknown }
    | { name: "design"; px: unknown }
    | { name: "flag"; key: unknown; on: unknown }
    | { name: "flag"; key: unknown; on: unknown }
    | { name: "grab"; cx: unknown; cy: unknown }
    | { name: "drag"; cx: unknown; cy: unknown }
    | { name: "dragEnd" }
    | { name: "call"; id: unknown; connector: unknown; params: unknown }
    | { name: "mark"; id: unknown; state: unknown }
    | { name: "dialogueButton"; icon: unknown; title: unknown }
    | { name: "play"; id: unknown; audio: unknown; type: unknown }
    | { name: "stop" }
    | { name: "toast"; text: unknown };

const MAX_SAY_LENGTH = 2_000;
const MAX_TOAST_LENGTH = 120;
const MAX_AUDIO_BYTES = 24 * 1024 * 1024;

/**
 * 介面遞上來的音訊轉成 Blob：data: URL 字串、ArrayBuffer、型別化陣列、Blob 都收。
 * 沙盒是不透明源，它自己造的 blob: URL 宿主打不開，所以只收"內容本身"。
 */
export function audioToBlob(audio: unknown, type: unknown): Blob | null {
    const mime = typeof type === "string" && type.trim() ? type.trim() : "audio/mpeg";
    if (audio instanceof Blob) return audio.size <= MAX_AUDIO_BYTES ? audio : null;
    if (audio instanceof ArrayBuffer) return audio.byteLength <= MAX_AUDIO_BYTES ? new Blob([audio], { type: mime }) : null;
    if (ArrayBuffer.isView(audio)) return audio.byteLength <= MAX_AUDIO_BYTES ? new Blob([audio as ArrayBufferView<ArrayBuffer>], { type: mime }) : null;
    if (typeof audio === "string" && audio.startsWith("data:")) {
        const comma = audio.indexOf(",");
        if (comma < 0) return null;
        const head = audio.slice(5, comma);
        const body = audio.slice(comma + 1);
        const dataMime = head.split(";")[0] || mime;
        try {
            if (/;base64$/i.test(head)) {
                const bin = atob(body);
                if (bin.length > MAX_AUDIO_BYTES) return null;
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                return new Blob([bytes], { type: dataMime });
            }
            const blob = new Blob([decodeURIComponent(body)], { type: dataMime });
            return blob.size <= MAX_AUDIO_BYTES ? blob : null;
        } catch {
            return null;
        }
    }
    return null;
}

/**
 * mix.play：宿主替介面放音訊。對白按鈕的點選落在宿主上，iframe 沒有手勢、iOS 會攔它的
 * play()，所以音訊一律遞給宿主放（點選時宿主已經 prime 過自己的播放元素）。
 * 播放狀態由宿主直接回報給對白按鈕：開始出聲標 playing，放完/失敗恢復。
 */
function handlePlay(
    command: { id: unknown; audio: unknown; type: unknown },
    materialId: string,
    onMark: ((materialId: string, id: string, state: MixDialogueState) => void) | undefined,
    onToast: ((text: string) => void) | undefined,
    post: (payload: Record<string, unknown>) => void,
): void {
    const id = String(command.id ?? "").trim();
    // 放完、失敗或被停掉都告訴介面，它才知道再點一次是重放
    const done = () => { if (id) { onMark?.(materialId, id, ""); post({ type: "play-end", id }); } };
    const blob = audioToBlob(command.audio, command.type);
    if (!blob) {
        onToast?.("機括遞上來的音訊格式不對（要 data: URL、ArrayBuffer 或 Blob，24MB 以內）。");
        done();
        return;
    }
    playMixAudio(blob, {
        onStart: () => { if (id) onMark?.(materialId, id, "playing"); },
        onEnd: done,
        onError: (message) => { done(); onToast?.(message); },
    });
}

// ── 對白按鈕：宿主 → 介面的事件通道 ─────────────────────
// 宿主在每句「對白」後畫的小圖示被點了，把這句話遞給聲明瞭對白按鈕的那件機括。
// 面板元件掛載後在這裡登記；面板還沒掛上（按鈕位面板關著剛被開啟）或 iframe
// 還沒 boot 時先排隊，掛上/boot 後補發，點一下不會石沉大海。

export type MixDialogueEvent = {
    /** 這句對白在這一局裡的唯一 id（回報狀態用） */
    id: string;
    /** 對白文字（不含「」） */
    text: string;
    turnId?: string;
};

const dialogueListeners = new Map<string, (event: MixDialogueEvent) => void>();
const dialoguePending = new Map<string, MixDialogueEvent[]>();
const DIALOGUE_PENDING_MAX = 5;

/** 藏在背景寫字的別局可能裝著同一件機括，通道要連對局一起認 */
const dialogueKeyOf = (materialId: string, sessionId = "") => `${sessionId}::${materialId}`;

export function sendMixDialogue(materialId: string, event: MixDialogueEvent, sessionId?: string): void {
    const key = dialogueKeyOf(materialId, sessionId);
    const listener = dialogueListeners.get(key);
    if (listener) { listener(event); return; }
    const queue = dialoguePending.get(key) ?? [];
    queue.push(event);
    dialoguePending.set(key, queue.slice(-DIALOGUE_PENDING_MAX));
}

/** 面板側：登記監聽，boot 之前的事件先攢著，boot 後一併遞進 iframe */
function useDialogueFeed(key: string, post: (payload: Record<string, unknown>) => void) {
    const bootedRef = useRef(false);
    const queueRef = useRef<MixDialogueEvent[]>([]);
    const flush = useCallback(() => {
        for (const event of queueRef.current) post({ type: "dialogue", event });
        queueRef.current = [];
    }, [post]);
    useEffect(() => {
        const listener = (event: MixDialogueEvent) => {
            if (bootedRef.current) post({ type: "dialogue", event });
            else queueRef.current = [...queueRef.current, event].slice(-DIALOGUE_PENDING_MAX);
        };
        dialogueListeners.set(key, listener);
        for (const event of dialoguePending.get(key) ?? []) listener(event);
        dialoguePending.delete(key);
        return () => {
            if (dialogueListeners.get(key) === listener) dialogueListeners.delete(key);
        };
    }, [key, post]);
    const onBoot = useCallback(() => { bootedRef.current = true; flush(); }, [flush]);
    return onBoot;
}

function normalizeMark(command: { id: unknown; state: unknown }): { id: string; state: MixDialogueState } | null {
    const id = String(command.id ?? "").trim();
    if (!id) return null;
    const state = command.state === "busy" || command.state === "playing" ? command.state : "";
    return { id, state };
}

/**
 * 介面請宿主代調一個聯結器（mix.call）。沙盒自己發不了請求，這裡是唯一的出口：
 * 名字必須在材料裡宣告過、玩家本機得配了同名聯結器、每分鐘有次數上限。
 * 結果按 id 遞迴沙盒，介面那頭的 Promise 才能落定。
 */
async function handleConnectorCall(
    command: { id: unknown; connector: unknown; params: unknown },
    materialId: string,
    declared: string[] | undefined,
    post: (payload: Record<string, unknown>) => void,
): Promise<void> {
    const id = Number(command.id);
    if (!Number.isFinite(id)) return;
    const reply = (payload: Record<string, unknown>) => post({ type: "call-result", callId: id, ...payload });
    const name = String(command.connector ?? "").trim().toLowerCase();
    if (!name) { reply({ ok: false, error: "mix.call 需要聯結器名字。" }); return; }
    if (!declared?.includes(name)) {
        reply({ ok: false, error: `這件機括沒有宣告聯結器「${name}」（材料的「需要的聯結器」裡沒寫它）。` });
        return;
    }
    const connector = findMixConnector(name);
    if (!connector) { reply({ ok: false, error: `本機還沒有叫「${name}」的聯結器，到酒櫃的「聯結器」裡建立一個。`, missing: true }); return; }
    const normalized = normalizeMixConnectorParams(command.params);
    if ("err" in normalized) { reply({ ok: false, error: normalized.err }); return; }
    if (!takeMixConnectorQuota(materialId)) { reply({ ok: false, error: "呼叫太頻繁：每件機括每分鐘最多 30 次。" }); return; }
    const result = await runMixConnector(connector, normalized.params);
    reply(result.ok ? { ok: true, status: result.status, data: result.data } : { ok: false, error: result.error });
}

type Box = { x: number; y: number; w: number; h: number };

function boxOf(layout: MixPanelLayout): Box {
    return { x: layout.x, y: layout.y, w: layout.w, h: layout.h };
}

function sameBox(a: Box | null, b: Box): boolean {
    return Boolean(a) && a!.x === b.x && a!.y === b.y && a!.w === b.w && a!.h === b.h;
}

/**
 * 夾回可用範圍。刻意不要求面板整個留在畫面裡——一半探出螢幕的掛件是正當排版；
 * 只保證還有 MIX_PANEL_KEEP_IN 那麼一塊留得住，拖出去還能拖回來。
 */
function clampBox(box: Box): Box {
    const w = Math.min(100, Math.max(MIX_PANEL_MIN_W, box.w));
    const h = Math.min(100, Math.max(MIX_PANEL_MIN_H, box.h));
    return {
        w,
        h,
        x: Math.min(100 - MIX_PANEL_KEEP_IN, Math.max(MIX_PANEL_KEEP_IN - w, box.x)),
        y: Math.min(100 - MIX_PANEL_KEEP_IN, Math.max(MIX_PANEL_KEEP_IN - h, box.y)),
    };
}

export function buildPanelDoc(html: string, state: MixState, store: MixMechanismStore, autoHeight: boolean): string {
    const bridge = `
<script>
(function(){
  "use strict";
  window.MIX_STATE = ${JSON.stringify(state)};
  window.MIX_STORE = ${JSON.stringify(store)};
  function send(name, extra){
    var msg = { source: "mix-panel", name: name };
    for (var k in extra) msg[k] = extra[k];
    try { parent.postMessage(msg, "*"); } catch (e) {}
  }
  // 介面能請求的全部動作
  window.mix = {
    setStore: function(obj){ send("setStore", { store: obj }); },
    setState: function(obj){ send("setState", { state: obj }); },
    say: function(text){ send("say", { text: String(text == null ? "" : text) }); },
    open: function(){ send("setOpen", { open: true }); },
    close: function(){ send("setOpen", { open: false }); },
    // 挪自己 / 改自己大小：都是佔對局畫面的百分比，越界會被應用夾回來
    move: function(x, y){ send("box", { box: { x: x, y: y } }); },
    size: function(w, h){ send("box", { box: { w: w, h: h } }); },
    // 報一下內容有多高（畫素）。擺放裡開了 autoHeight 才有用
    fit: function(px){ send("fit", { px: px }); },
    // 改「按多寬排版」：收起成一顆小把手時要按小尺寸排，展開成一整臺手機時要按 390 排，
    // 一份擺放寫死一個寬度不夠用，所以留給介面自己在兩種形態之間換
    design: function(px){ send("design", { px: px }); },
    // 下面幾條原來是編輯器上的開關。每件機括的形態都不一樣，擺一排開關只會讓人
    // 以為只有那幾種搭法，所以一併交給介面自己說。
    drag: function(on){ send("flag", { key: "drag", on: on !== false }); },
    resize: function(on){ send("flag", { key: "resize", on: on !== false }); },
    chrome: function(on){ send("flag", { key: "chrome", on: on !== false }); },
    plate: function(on){ send("flag", { key: "plate", on: on !== false }); },
    z: function(n){ send("flag", { key: "z", on: n }); },
    // 從介面內部起拖：在自己畫的標題條上 pointerdown 時調一下
    grab: startDrag,
    // 請宿主代調一個聯結器（玩家在酒櫃裡配的外部介面，材料要在「需要的聯結器」裡宣告名字）。
    // 返回 Promise：成功 resolve { status, data }（data 按聯結器的響應型別：物件 / 字串 / data: URL），
    // 失敗 reject Error（沒宣告、沒配、限流、網路錯）。
    call: function(name, params){
      return new Promise(function(resolve, reject){
        var id = ++callSeq;
        calls[id] = { resolve: resolve, reject: reject };
        send("call", { id: id, connector: String(name == null ? "" : name), params: params || {} });
      });
    },
    // 對白按鈕的狀態回報：宿主把那顆圖示畫成轉圈（busy）/ 播放中（playing）/ 恢復（""）。
    // id 就是 onMixDialogue 收到的那個 id
    mark: function(id, state){ send("mark", { id: String(id == null ? "" : id), state: state || "" }); },
    // 登記對白按鈕：宿主在每句「對白」後畫這顆圖示，點選遞進 window.onMixDialogue。
    // icon 寫內建名字（speaker / play / translate / note / bookmark / star / heart / quote / spark）或一個 emoji；傳 null 撤掉
    dialogueButton: function(spec){ spec = spec || {}; send("dialogueButton", { icon: spec.icon == null ? "" : String(spec.icon), title: spec.title == null ? "" : String(spec.title) }); },
    // 讓宿主放一段音訊（對白按鈕的點選在宿主那邊，iframe 自己 play 會被 iOS 攔）。
    // audio 收 data: URL 字串、ArrayBuffer、Uint8Array 或 Blob；type 是 MIME（預設 audio/mpeg）。
    // 傳了 id（onMixDialogue 收到的那個），那顆按鈕會自動標成播放中、放完自動恢復。
    play: function(id, audio, type){ send("play", { id: id == null ? "" : String(id), audio: audio, type: type || "" }); },
    stop: function(){ send("stop", {}); },
    // 給玩家彈一句短提示（出錯、缺聯結器之類）；無介面的機括靠它說話
    toast: function(text){ send("toast", { text: String(text == null ? "" : text) }); }
  };
  var callSeq = 0, calls = {};

  // 介面內部起拖：手指按在 iframe 裡時，這一串移動事件會被鎖在 iframe 上，
  // 宿主那邊一條都收不到，所以這裡自己聽一份報上去。
  // 報的是「在自己這一格里的座標」，不是螢幕座標——沙盒是不透明源，
  // screenX 在這種 iframe 裡拿到的是本格座標而不是螢幕座標，跨框架對不上。
  // 本格座標會隨面板一起動，宿主那邊按「當前這一格在畫面裡的位置」換算回去，正好抵掉。
  var lastDown = null, dragFrom = null, savedTouch = "", held = null;
  document.addEventListener("pointerdown", function(e){
    lastDown = { x: e.clientX, y: e.clientY, id: e.pointerId, target: e.target };
  }, true);
  function onDragMove(e){
    if (!dragFrom) return;
    send("drag", { cx: e.clientX, cy: e.clientY });
  }
  function onDragEnd(){
    if (!dragFrom) return;
    dragFrom = null;
    if (held) {
      try { held.el.releasePointerCapture(held.id); } catch (err) {}
      held = null;
    }
    document.documentElement.style.touchAction = savedTouch;
    document.removeEventListener("pointermove", onDragMove, true);
    document.removeEventListener("pointerup", onDragEnd, true);
    document.removeEventListener("pointercancel", onDragEnd, true);
    send("dragEnd", {});
  }
  function startDrag(){
    if (dragFrom || !lastDown) return;
    dragFrom = lastDown;
    // 指標一旦離開這一小塊介面就不再命中它，事件會停——所以把這個指標鎖到
    // 按下的那個元素上。鎖住之後指標跑到 iframe 外面，事件也照樣回到這裡。
    var el = lastDown.target;
    if (el && el.setPointerCapture) {
      try { el.setPointerCapture(lastDown.id); held = { el: el, id: lastDown.id }; } catch (err) { held = null; }
    }
    // 手指拖的時候不許頁面順帶滾起來
    savedTouch = document.documentElement.style.touchAction;
    document.documentElement.style.touchAction = "none";
    document.addEventListener("pointermove", onDragMove, true);
    document.addEventListener("pointerup", onDragEnd, true);
    document.addEventListener("pointercancel", onDragEnd, true);
    send("grab", { cx: dragFrom.x, cy: dragFrom.y });
  }
  // 記住的值有變化時，應用會推一份新的過來；介面可定義 onMixSync 接收
  window.addEventListener("message", function(event){
    var data = event.data;
    if (!data || data.source !== "mix-panel-host") return;
    if (data.type === "call-result") {
      var pending = calls[data.callId];
      if (!pending) return;
      delete calls[data.callId];
      if (data.ok) pending.resolve({ status: data.status, data: data.data });
      else { var err = new Error(data.error || "聯結器呼叫失敗"); err.missing = !!data.missing; pending.reject(err); }
      return;
    }
    // 玩家點了某句對白後面的按鈕（材料聲明瞭 dialogueButton 才會有）：
    // 介面定義 window.onMixDialogue({ id, text, turnId }) 接收，之後可用 mix.mark(id, 狀態) 回報
    if (data.type === "dialogue") {
      if (typeof window.onMixDialogue === "function") {
        try { window.onMixDialogue(data.event || {}); } catch (e) {}
      }
      return;
    }
    if (data.type === "play-end") {
      if (typeof window.onMixPlayEnd === "function") {
        try { window.onMixPlayEnd(data.id); } catch (e) {}
      }
      return;
    }
    window.MIX_STATE = data.state || {};
    window.MIX_STORE = data.store || {};
    if (typeof window.onMixSync === "function") {
      try { window.onMixSync(window.MIX_STATE, window.MIX_STORE); } catch (e) {}
    }
  });
  // 啟動握手：上面烘進文件的 MIX_STATE/MIX_STORE 是宿主生成這份文件時的快照。
  // 手機瀏覽器退後臺會回收沙盒 iframe 的程序，回前臺時 iframe 拿這份舊文件重啟，
  // 快照就成了舊賬——喊一聲讓宿主把當前值無條件補推一份，介面永遠從最新值起步。
  send("boot", {});
  ${autoHeight ? `
  // 開了「高度隨內容」就自動量，作者不用自己調 mix.fit
  var last = -1;
  function measure(){
    var b = document.body; if (!b) return;
    var r = b.getBoundingClientRect(); var px = r.height;
    for (var i = 0; i < b.children.length; i++) {
      var c = b.children[i].getBoundingClientRect();
      if (c.width || c.height) px = Math.max(px, c.bottom - r.top);
    }
    px = Math.ceil(px);
    if (px !== last) { last = px; send("fit", { px: px }); }
  }
  window.addEventListener("load", measure);
  window.addEventListener("resize", measure);
  if (window.MutationObserver) new MutationObserver(measure).observe(document.documentElement, { attributes: true, childList: true, subtree: true, characterData: true });
  setTimeout(measure, 60); setTimeout(measure, 400);
  ` : ""}
})();
</` + `script>`;
    const body = /<html[\s>]/i.test(html)
        ? html
        : `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>`
          // 介面要能顯示圖片、播放音訊，所以比鉤子的沙盒松一檔；
          // 但依然沒有 connect-src——fetch / XHR / WebSocket 發不出去。
          + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: https:; media-src data: blob: https:; font-src data: https:"/>`
          // html/body 給滿高：面板的高度是宿主給的定值，作者寫 height:100% 就該鋪滿，
          // 而不是塌成內容高——不給這一行的話「靠底對齊」「撐滿一列」全都不成立
          + `<style>*{box-sizing:border-box}html,body{height:100%}html,body{margin:0;padding:0;background:transparent;color:#f2f0f7;font-family:system-ui,-apple-system,sans-serif;font-size:12px}input,textarea,button,select{max-width:100%;font-family:inherit;font-size:inherit}</style>`
          + `</head><body>${html}</body></html>`;
    // 橋接必須排在作者程式碼之前：放到 body 末尾的話，面板首屏讀不到 MIX_STATE，
    // 要等第一次推送才顯示出值來。
    return /<head[\s>]/i.test(body)
        ? body.replace(/<head([^>]*)>/i, (_match, attrs: string) => `<head${attrs}>${bridge}`)
        : bridge + body;
}

export function MixMechanismPanel({
    materialId,
    sessionId,
    name,
    layout,
    html,
    state,
    store,
    onStore,
    onState,
    onSay,
    onBox,
    connectors,
    onMark,
    onDialogueButton,
    onToast,
}: {
    materialId: string;
    /** 所在對局；試跑預覽不傳 */
    sessionId?: string;
    name: string;
    layout: MixPanelLayout;
    html: string;
    state: MixState;
    store: MixMechanismStore;
    onStore: (materialId: string, store: MixMechanismStore) => void;
    onState: (state: MixState) => void;
    onSay: (text: string) => void;
    /** 玩家拖動/縮放之後落庫，隻影響這一局 */
    onBox: (materialId: string, box: Box) => void;
    /** 材料宣告要用的聯結器名字；mix.call 只放行這些 */
    connectors?: string[];
    /** 介面用 mix.mark 回報某句對白按鈕的狀態 */
    onMark?: (materialId: string, id: string, state: MixDialogueState) => void;
    /** 介面用 mix.dialogueButton 登記對白按鈕（null = 撤掉） */
    onDialogueButton?: (materialId: string, button: MixDialogueButton | null) => void;
    /** 介面用 mix.toast 給玩家彈一句短提示 */
    onToast?: (text: string) => void;
}) {
    const frameRef = useRef<HTMLIFrameElement | null>(null);
    const rootRef = useRef<HTMLDivElement | null>(null);
    /** 真正留給介面的那一塊（把手條以下）：縮放按它算，不含應用自己畫的外殼 */
    const stageRef = useRef<HTMLDivElement | null>(null);
    const [open, setOpen] = useState(!layout.collapsed);
    const [box, setBox] = useState<Box>(() => clampBox(boxOf(layout)));
    /** 最近一次上報給宿主的幾何：同一個值不重複上報，免得來回激起重渲染 */
    const boxRef = useRef<Box | null>(null);
    /** 高度隨內容時，介面量出來的畫素高 */
    const [fitPx, setFitPx] = useState(0);
    /** 介面自己要求的排版寬度；沒要求就用擺放裡寫的那個 */
    const [designPx, setDesignPx] = useState<number | null>(null);
    /**
     * 介面自己要求的宿主行為（能不能拖、要不要應用畫外殼……）。
     * 沒要求的項沿用擺放裡寫的——老材料照舊，新材料一律在程式碼裡說。
     */
    const [flags, setFlags] = useState<{ drag?: boolean; resize?: boolean; chrome?: boolean; plate?: boolean; z?: number }>({});
    /** 正在拖 / 正在拉大小：拖動期間蓋一層透明的捕獲層，指標跑出 iframe 也不丟事件 */
    const [grabbing, setGrabbing] = useState<"" | "move" | "size">("");
    /** 正在拖的那一次。from 是起點，座標都在「對局畫面」這一層裡算 */
    const dragRef = useRef<{ mode: "move" | "size"; from: { x: number; y: number } | null; box: Box } | null>(null);
    /** 介面內部起的拖，沙盒那一路：手指拖時事件被鎖在 iframe 裡，宿主收不到，只能由它報 */
    const frameDragRef = useRef<{ box: Box; layer: DOMRect; from: { x: number; y: number } } | null>(null);
    /** 面板此刻的實際畫素寬高：按設計寬度縮放要用它 */
    const [size, setSize] = useState({ w: 0, h: 0 });

    // 介面說了算，介面沒說才看擺放裡寫的
    const chrome = (flags.chrome ?? (layout.chrome ?? "bar") === "bar") ? "bar" : "none";
    const plate = flags.plate ?? layout.plate !== false;
    const canDrag = flags.drag ?? layout.drag !== false;
    const canResize = flags.resize ?? layout.resize === true;
    const zIndex = Math.min(MIX_PANEL_MAX_Z, Math.max(0, flags.z ?? layout.z ?? 0));

    // 材料被改過（編輯器裡儲存）時按新擺放重新落位；玩家在局內拖過的位置由 layout 帶進來
    useEffect(() => { setBox(clampBox(boxOf(layout))); }, [layout.x, layout.y, layout.w, layout.h]);

    // 面板實際有多大：換機型、拖動、縮放都會變，得一直盯著
    useEffect(() => {
        const node = stageRef.current;
        if (!node || typeof ResizeObserver === "undefined") return;
        const read = () => {
            const rect = node.getBoundingClientRect();
            setSize((prev) => (Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5
                ? prev
                : { w: rect.width, h: rect.height }));
        };
        read();
        const observer = new ResizeObserver(read);
        observer.observe(node);
        return () => observer.disconnect();
        // 收起時沒有舞台，展開後要重新盯
    }, [open, chrome]);

    /**
     * 介面按多寬排版。作者填了設計寬度就按那個寬度排，再整體縮放到面板實際大小——
     * 一臺 390 寬的手機塞進 180 寬的面板裡，靠的是縮小，不是讓字擠成一團。
     */
    const designWidth = designPx === null ? layout.designWidth ?? 0 : designPx;
    const scale = designWidth && size.w > 0 ? size.w / designWidth : 1;

    // srcDoc 只在介面程式碼變化時重算：state/store 走訊息推送，不能進這裡，
    // 否則每次值一變 iframe 就重新載入，等於沒有"常駐"
    const srcDoc = useMemo(
        () => buildPanelDoc(html, state, store, layout.autoHeight === true),
        [html, layout.autoHeight], // eslint-disable-line react-hooks/exhaustive-deps
    );

    const post = useCallback((payload: Record<string, unknown>) => {
        try {
            frameRef.current?.contentWindow?.postMessage({ source: "mix-panel-host", ...payload }, "*");
        } catch {
            // 遞不進去就算了，下一次同步還會再試
        }
    }, []);

    const syncedRef = useRef("");
    useEffect(() => {
        // 只在內容真的變了才推。宿主每次重渲染都推一次的話，介面在 onMixSync 裡
        // 順手改一下自己（挪位置、寫儲存）就會繞回來，轉成停不下來的迴圈。
        const snapshot = JSON.stringify({ state, store });
        if (snapshot === syncedRef.current) return;
        syncedRef.current = snapshot;
        post({ state, store });
    }, [state, store, post]);

    /** 最新的 state/store：boot 補推發生在訊息回撥裡，閉包裡的是舊引用，得走 ref */
    const latestSyncRef = useRef({ state, store });
    latestSyncRef.current = { state, store };
    const onDialogueBoot = useDialogueFeed(dialogueKeyOf(materialId, sessionId), post);

    /** 把一次幾何變化落到面板上；拖完（commit）才寫進對局 */
    const applyBox = useCallback((next: Box, commit: boolean) => {
        const clamped = clampBox(next);
        setBox((current) => (current.x === clamped.x && current.y === clamped.y
            && current.w === clamped.w && current.h === clamped.h ? current : clamped));
        // 值沒變就不用驚動宿主——介面反覆調 mix.size 求同一個尺寸是常事
        if (commit && !sameBox(boxRef.current, clamped)) { boxRef.current = clamped; onBox(materialId, clamped); }
    }, [materialId, onBox]);

    // ── 拖動與縮放 ──────────────────────────────────────
    // 指標一旦按下就蓋一層覆蓋全畫面的透明層：iframe 會吃掉落在它身上的
    // pointermove，隔著它拖會走走停停，只有把事件收到宿主自己的元素上才順。
    const startGrab = useCallback((mode: "move" | "size", from?: { x: number; y: number }) => {
        dragRef.current = { mode, from: from ?? null, box };
        setGrabbing(mode);
    }, [box]);

    useEffect(() => {
        if (!grabbing) return;
        const layer = rootRef.current?.parentElement;
        const rect = layer?.getBoundingClientRect();
        if (!rect || !rect.width || !rect.height) { setGrabbing(""); return; }

        const move = (event: PointerEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            if (!drag.from) { drag.from = { x: event.clientX, y: event.clientY }; return; }
            const dx = (event.clientX - drag.from.x) / rect.width * 100;
            const dy = (event.clientY - drag.from.y) / rect.height * 100;
            if (drag.mode === "move") {
                applyBox({ ...drag.box, x: drag.box.x + dx, y: drag.box.y + dy }, false);
            } else {
                applyBox({ ...drag.box, w: drag.box.w + dx, h: drag.box.h + dy }, false);
            }
        };
        const stop = () => {
            dragRef.current = null;
            setGrabbing("");
            setBox((current) => {
                if (!sameBox(boxRef.current, current)) { boxRef.current = current; onBox(materialId, current); }
                return current;
            });
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", stop);
        window.addEventListener("pointercancel", stop);
        return () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", stop);
            window.removeEventListener("pointercancel", stop);
        };
    }, [grabbing, applyBox, materialId, onBox]);

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
            const data = event.data as (Record<string, unknown> & { source?: string }) | null;
            if (!data || data.source !== "mix-panel") return;
            const command = data as unknown as PanelCommand;
            switch (command.name) {
                case "boot": {
                    // iframe（重）啟動完成。退後臺被系統回收的面板回前臺時會拿舊文件重啟，
                    // 文件裡烘的快照已經過期——這裡無條件把當前值補推一份，別管變沒變。
                    const fresh = latestSyncRef.current;
                    syncedRef.current = JSON.stringify(fresh);
                    post({ ...fresh });
                    onDialogueBoot();
                    break;
                }
                case "setStore":
                    onStore(materialId, normalizeMechanismStore(command.store));
                    break;
                case "setState": {
                    // 與鉤子同一套把關：只收數字與短文本，其餘丟掉
                    const raw = command.state;
                    if (!raw || typeof raw !== "object" || Array.isArray(raw)) break;
                    const patch: MixState = {};
                    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
                        const name2 = key.trim().slice(0, 40);
                        if (!name2) continue;
                        if (typeof value === "number" && Number.isFinite(value)) patch[name2] = value;
                        else if (typeof value === "string" && value.trim()) patch[name2] = value.trim().slice(0, 200);
                        if (Object.keys(patch).length >= 50) break;
                    }
                    if (Object.keys(patch).length) onState(patch);
                    break;
                }
                case "say": {
                    const text = String(command.text ?? "").trim().slice(0, MAX_SAY_LENGTH);
                    if (text) onSay(text);
                    break;
                }
                case "setOpen":
                    setOpen(command.open !== false);
                    break;
                case "box": {
                    // 介面自己挪自己：只認數字，缺的那一維保持原樣，越界照樣夾
                    const raw = command.box;
                    if (!raw || typeof raw !== "object" || Array.isArray(raw)) break;
                    const patch = raw as Record<string, unknown>;
                    setBox((current) => {
                        const pick = (key: keyof Box) => {
                            const value = Number(patch[key]);
                            return Number.isFinite(value) ? value : current[key];
                        };
                        const next = clampBox({ x: pick("x"), y: pick("y"), w: pick("w"), h: pick("h") });
                        if (sameBox(current, next)) return current;
                        if (!sameBox(boxRef.current, next)) { boxRef.current = next; onBox(materialId, next); }
                        return next;
                    });
                    break;
                }
                case "flag": {
                    const key = String(command.key ?? "");
                    if (key === "z") {
                        const n = Number(command.on);
                        if (Number.isFinite(n)) setFlags((prev) => ({ ...prev, z: Math.min(MIX_PANEL_MAX_Z, Math.max(0, Math.round(n))) }));
                        break;
                    }
                    if (key !== "drag" && key !== "resize" && key !== "chrome" && key !== "plate") break;
                    const on = command.on !== false;
                    setFlags((prev) => (prev[key] === on ? prev : { ...prev, [key]: on }));
                    break;
                }
                case "design": {
                    const px = Number(command.px);
                    // 0 表示"不按固定寬度排，直接跟著面板走"
                    if (!Number.isFinite(px)) break;
                    setDesignPx(px <= 0 ? 0 : Math.min(1600, Math.max(120, Math.round(px))));
                    break;
                }
                case "fit": {
                    const px = Number(command.px);
                    // 上限攔一手：介面裡寫出高度反饋環時，別讓宿主去佈局一個幾十萬畫素高的元素
                    if (Number.isFinite(px) && px >= 0) setFitPx(Math.min(4000, Math.ceil(px)));
                    break;
                }
                case "grab": {
                    if (!canDrag) break;
                    const layer = rootRef.current?.parentElement?.getBoundingClientRect();
                    const frame = frameRef.current?.getBoundingClientRect();
                    if (!layer?.width || !layer.height || !frame) break;
                    const cx = Number(command.cx);
                    const cy = Number(command.cy);
                    if (!Number.isFinite(cx) || !Number.isFinite(cy)) break;
                    // 起點換算到「對局畫面」這一層：這一格左上角的位置 + 在這一格里的座標
                    const from = { x: frame.left - layer.left + cx * scale, y: frame.top - layer.top + cy * scale };
                    // 兩路一起開：滑鼠走宿主那一路（蓋一層捕獲層把事件收上來），
                    // 手指走沙盒那一路（事件被鎖在 iframe 裡，只能由它報）。
                    // 兩邊都用同一個起點、同一份快照，同時到也只會算出同一個位置。
                    setBox((current) => {
                        frameDragRef.current = { box: current, layer, from };
                        dragRef.current = {
                            mode: "move",
                            from: { x: layer.left + from.x, y: layer.top + from.y },
                            box: current,
                        };
                        return current;
                    });
                    setGrabbing("move");
                    break;
                }
                case "drag": {
                    const drag = frameDragRef.current;
                    if (!drag) break;
                    const cx = Number(command.cx);
                    const cy = Number(command.cy);
                    const frame = frameRef.current?.getBoundingClientRect();
                    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !frame) break;
                    // 這一格已經跟著面板挪過了，所以「這一格現在在哪 + 格內座標」
                    // 得到的就是指標此刻的真實位置，面板挪多少都不會自我追尾
                    const nowX = frame.left - drag.layer.left + cx * scale;
                    const nowY = frame.top - drag.layer.top + cy * scale;
                    applyBox({
                        ...drag.box,
                        x: drag.box.x + (nowX - drag.from.x) / drag.layer.width * 100,
                        y: drag.box.y + (nowY - drag.from.y) / drag.layer.height * 100,
                    }, false);
                    break;
                }
                case "dragEnd":
                    if (!frameDragRef.current) break;
                    frameDragRef.current = null;
                    dragRef.current = null;
                    setGrabbing("");
                    setBox((current) => {
                        if (!sameBox(boxRef.current, current)) { boxRef.current = current; onBox(materialId, current); }
                        return current;
                    });
                    break;
                case "call":
                    void handleConnectorCall(command, materialId, connectors, post);
                    break;
                case "mark": {
                    const mark = normalizeMark(command);
                    if (mark) onMark?.(materialId, mark.id, mark.state);
                    break;
                }
                case "dialogueButton":
                    onDialogueButton?.(materialId, normalizeMixDialogueButton({ icon: command.icon, title: command.title }) ?? null);
                    break;
                case "play":
                    handlePlay(command, materialId, onMark, onToast, post);
                    break;
                case "stop":
                    stopMixAudio();
                    break;
                case "toast": {
                    const text = String(command.text ?? "").trim().slice(0, MAX_TOAST_LENGTH);
                    if (text) onToast?.(text);
                    break;
                }
                default:
                    // 白名單以外一律不理會
                    break;
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [materialId, onStore, onState, onSay, onBox, canDrag, applyBox, scale, post, connectors, onMark, onDialogueButton, onDialogueBoot, onToast]);

    const style: React.CSSProperties = {
        left: `${box.x}%`,
        top: `${box.y}%`,
        width: `${box.w}%`,
        zIndex,
    };
    if (!open && chrome === "bar") {
        // 收起來就只剩那條把手，高度跟著縮掉——否則原地留一個空盒子，等於沒收起來
        style.height = "auto";
    } else if (layout.autoHeight) {
        // 高度隨內容：h 退化成上限，量出來之前先給一點點高度免得閃一大塊
        style.height = "auto";
        style.maxHeight = `${box.h}%`;
    } else {
        style.height = `${box.h}%`;
    }

    return (
        <div
            ref={rootRef}
            className="mix-panel"
            data-open={open ? "true" : undefined}
            data-plate={plate ? undefined : "false"}
            data-chrome={chrome}
            data-grabbing={grabbing || undefined}
            style={style}
        >
            {chrome === "bar" ? (
                <div
                    className="mix-panel-bar"
                    onPointerDown={(event) => {
                        if (!canDrag || event.button !== 0) return;
                        startGrab("move", { x: event.clientX, y: event.clientY });
                    }}
                >
                    <span className="mix-panel-tab-name">{name}</span>
                    <button
                        type="button"
                        className="mix-panel-fold"
                        onClick={() => setOpen((v) => !v)}
                        onPointerDown={(event) => event.stopPropagation()}
                        aria-label={`${open ? "收起" : "展開"}${name}`}
                    >
                        {open ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                    </button>
                </div>
            ) : null}
            {open || chrome === "none" ? (
                <div
                    ref={stageRef}
                    className="mix-panel-stage"
                    style={layout.autoHeight && fitPx ? { flex: "0 0 auto", height: fitPx } : undefined}
                >
                    <iframe
                        ref={frameRef}
                        className="mix-panel-frame"
                        title={name}
                        sandbox="allow-scripts"
                        srcDoc={srcDoc}
                        style={
                            scale !== 1
                                ? {
                                    // 按設計寬度鋪開再整體縮回來：iframe 裡的一切都以為自己在
                                    // designWidth 寬的螢幕上，排版才不會隨面板大小走樣
                                    width: designWidth,
                                    height: size.h > 0 ? size.h / scale : "100%",
                                    transform: `scale(${scale})`,
                                    transformOrigin: "top left",
                                }
                                : undefined
                        }
                    />
                </div>
            ) : null}
            {canResize && open ? (
                <div
                    className="mix-panel-grip"
                    aria-hidden="true"
                    onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.stopPropagation();
                        startGrab("size", { x: event.clientX, y: event.clientY });
                    }}
                />
            ) : null}
            {/*
              * 拖動期間蓋一層透明的捕獲層。必須掛到 body 上：面板自己開了
              * backdrop-filter，會成為 fixed 子元素的包含塊，掛在裡面會被面板裁掉。
              */}
            {grabbing && typeof document !== "undefined"
                ? createPortal(<div className="mix-panel-catch" data-mode={grabbing} aria-hidden="true" />, document.body)
                : null}
        </div>
    );
}

/**
 * 內嵌形態的機括介面：按鈕位（header/inputbar-*）開啟的下拉/上升面板，
 * 與流內位（flow-top/flow-bottom）的內嵌卡共用這一個元件。
 * 與懸浮面板的差別只在"位置歸宿主管"：寬度鋪滿容器、高度永遠隨內容（fit），
 * 拖動/縮放/挪位的白名單命令一律不理會；能做的事不變——寫儲存、寫記住的值、
 * 以玩家身份發言、報高、要求設計寬度、開關底板。沙盒與訊息協議完全同一套。
 */
export function MixMechanismInline({
    materialId,
    sessionId,
    name,
    html,
    state,
    store,
    plateDefault,
    onStore,
    onState,
    onSay,
    connectors,
    onMark,
    onDialogueButton,
    onToast,
}: {
    materialId: string;
    /** 所在對局；試跑預覽不傳 */
    sessionId?: string;
    name: string;
    html: string;
    state: MixState;
    store: MixMechanismStore;
    /** 擺放裡的底板偏好（layout.plate），介面程式碼裡 mix.plate() 說了算 */
    plateDefault?: boolean;
    onStore: (materialId: string, store: MixMechanismStore) => void;
    onState: (state: MixState) => void;
    onSay: (text: string) => void;
    /** 材料宣告要用的聯結器名字；mix.call 只放行這些 */
    connectors?: string[];
    /** 介面用 mix.mark 回報某句對白按鈕的狀態 */
    onMark?: (materialId: string, id: string, state: MixDialogueState) => void;
    /** 介面用 mix.dialogueButton 登記對白按鈕（null = 撤掉） */
    onDialogueButton?: (materialId: string, button: MixDialogueButton | null) => void;
    /** 介面用 mix.toast 給玩家彈一句短提示 */
    onToast?: (text: string) => void;
}) {
    const frameRef = useRef<HTMLIFrameElement | null>(null);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const [fitPx, setFitPx] = useState(0);
    const [designPx, setDesignPx] = useState<number | null>(null);
    const [plateFlag, setPlateFlag] = useState<boolean | null>(null);
    const [width, setWidth] = useState(0);

    const plate = plateFlag ?? plateDefault ?? false;

    useEffect(() => {
        const node = stageRef.current;
        if (!node || typeof ResizeObserver === "undefined") return;
        const read = () => {
            const rect = node.getBoundingClientRect();
            setWidth((prev) => (Math.abs(prev - rect.width) < 0.5 ? prev : rect.width));
        };
        read();
        const observer = new ResizeObserver(read);
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    // 內嵌卡的高度只能隨內容走，所以量高橋永遠開著
    const srcDoc = useMemo(() => buildPanelDoc(html, state, store, true), [html]); // eslint-disable-line react-hooks/exhaustive-deps

    const post = useCallback((payload: Record<string, unknown>) => {
        try {
            frameRef.current?.contentWindow?.postMessage({ source: "mix-panel-host", ...payload }, "*");
        } catch { /* 遞不進去就等下一次同步 */ }
    }, []);

    const syncedRef = useRef("");
    useEffect(() => {
        const snapshot = JSON.stringify({ state, store });
        if (snapshot === syncedRef.current) return;
        syncedRef.current = snapshot;
        post({ state, store });
    }, [state, store, post]);

    /** 最新的 state/store：boot 補推發生在訊息回撥裡，閉包裡的是舊引用，得走 ref */
    const latestSyncRef = useRef({ state, store });
    latestSyncRef.current = { state, store };
    const onDialogueBoot = useDialogueFeed(dialogueKeyOf(materialId, sessionId), post);

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
            const data = event.data as (Record<string, unknown> & { source?: string }) | null;
            if (!data || data.source !== "mix-panel") return;
            const command = data as unknown as PanelCommand;
            switch (command.name) {
                case "boot": {
                    // 同懸浮面板：iframe 重啟後拿的是舊文件快照，無條件補推當前值
                    const fresh = latestSyncRef.current;
                    syncedRef.current = JSON.stringify(fresh);
                    post({ ...fresh });
                    onDialogueBoot();
                    break;
                }
                case "setStore":
                    onStore(materialId, normalizeMechanismStore(command.store));
                    break;
                case "setState": {
                    const raw = command.state;
                    if (!raw || typeof raw !== "object" || Array.isArray(raw)) break;
                    const patch: MixState = {};
                    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
                        const name2 = key.trim().slice(0, 40);
                        if (!name2) continue;
                        if (typeof value === "number" && Number.isFinite(value)) patch[name2] = value;
                        else if (typeof value === "string" && value.trim()) patch[name2] = value.trim().slice(0, 200);
                        if (Object.keys(patch).length >= 50) break;
                    }
                    if (Object.keys(patch).length) onState(patch);
                    break;
                }
                case "say": {
                    const text = String(command.text ?? "").trim().slice(0, MAX_SAY_LENGTH);
                    if (text) onSay(text);
                    break;
                }
                case "fit": {
                    const px = Number(command.px);
                    if (Number.isFinite(px) && px >= 0) setFitPx(Math.min(4000, Math.ceil(px)));
                    break;
                }
                case "design": {
                    const px = Number(command.px);
                    if (!Number.isFinite(px)) break;
                    setDesignPx(px <= 0 ? 0 : Math.min(1600, Math.max(120, Math.round(px))));
                    break;
                }
                case "flag": {
                    if (String(command.key ?? "") !== "plate") break;
                    setPlateFlag(command.on !== false);
                    break;
                }
                case "call":
                    void handleConnectorCall(command, materialId, connectors, post);
                    break;
                case "mark": {
                    const mark = normalizeMark(command);
                    if (mark) onMark?.(materialId, mark.id, mark.state);
                    break;
                }
                case "dialogueButton":
                    onDialogueButton?.(materialId, normalizeMixDialogueButton({ icon: command.icon, title: command.title }) ?? null);
                    break;
                case "play":
                    handlePlay(command, materialId, onMark, onToast, post);
                    break;
                case "stop":
                    stopMixAudio();
                    break;
                case "toast": {
                    const text = String(command.text ?? "").trim().slice(0, MAX_TOAST_LENGTH);
                    if (text) onToast?.(text);
                    break;
                }
                default:
                    // 位置類命令（box/grab/drag/setOpen…）在內嵌形態下沒有意義，一律不理會
                    break;
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [materialId, onStore, onState, onSay, post, connectors, onMark, onDialogueButton, onDialogueBoot, onToast]);

    const designWidth = designPx === null ? 0 : designPx;
    const scale = designWidth && width > 0 ? width / designWidth : 1;
    const height = Math.max(24, fitPx || 48);

    return (
        <div className="mix-inline-panel" data-plate={plate ? "true" : undefined}>
            <div ref={stageRef} className="mix-inline-stage" style={{ height }}>
                <iframe
                    ref={frameRef}
                    className="mix-panel-frame"
                    title={name}
                    sandbox="allow-scripts"
                    srcDoc={srcDoc}
                    style={
                        scale !== 1
                            ? { width: designWidth, height: height / scale, transform: `scale(${scale})`, transformOrigin: "top left" }
                            : undefined
                    }
                />
            </div>
        </div>
    );
}
