"use client";

// 「收起鍵盤 = 自動觸發回覆」，帶防抖視窗。
//
// 行為：使用者收起鍵盤（或關掉表情/加號面板）後開始等 N 秒；
// N 秒內重新拉起鍵盤、點回輸入框、開啟表情面板，都會取消本次觸發；
// N 秒安靜過去，才替使用者按下「觸發回覆」按鈕。
//
// 實現上就是一個定時器：收起時 setTimeout(fire, N)，使用者有動作就 clearTimeout。
// 所有業務判斷（發過訊息沒被回、是否在生成等）都放在 fire 那一刻做，
// 所以收起訊號可以「寧多勿漏」——誤報會被 fire 時的體檢攔下，不會誤發。
//
// 收起檢測（瀏覽器沒有鍵盤事件，只能推斷）走三條互補路徑：
// 1. 輸入框失焦：觸屏環境（或鍵盤確認彈起過）直接視為收起訊號。
//    iOS 有若干收鍵盤路徑不發 visualViewport resize（見 use-call-keyboard-offset），
//    純事件驅動會漏；blur 是這些路徑裡最可靠的伴隨訊號。
// 2. 視口高度：聚焦/鍵盤彈起期間主動輪詢（不單賭 resize 事件），
//    高度恢復即收起。覆蓋「鍵盤收起按鈕」這種藏鍵盤不 blur 的路徑。
// 3. 鍵盤經由路徑 2 收起但焦點仍在輸入框時，fire 不再因「焦點在輸入框」
//    一票否決，改按鍵盤 inset 實測判斷——inset 為零說明鍵盤確實沒了。
//
// 零侵入約定：所有判定都在這個檔案裡，聊天室只需一次呼叫；
// 關掉配置開關後行為與原版完全一致。

import { useCallback, useEffect, useRef, type RefObject } from "react";
import { loadChatMessages } from "@/lib/chat-storage";
import { getKeyboardAutoSendDebounceMs, isKeyboardAutoSendEnabled } from "@/lib/keyboard-auto-send-config";

const KEYBOARD_INSET_THRESHOLD = 80;
const KEYBOARD_HEIGHT_CHANGE_THRESHOLD = 48;
// 旋屏/分屏這類寬度突變會連帶高度鉅變，不能當成鍵盤開合
const LAYOUT_WIDTH_CHANGE_THRESHOLD = 80;
const VIEWPORT_POLL_MS = 200;
const INPUT_SELECTOR = ".chat-input-textarea";

interface KeyboardDismissAutoSendOptions {
    /** 當前場景是否允許自動觸發（離線模式 / 多選模式下傳 false） */
    active: boolean;
    /** 確實發過東西、還沒被回覆 */
    pending: boolean;
    /** 正在生成 */
    generating: boolean;
    /** 表情/貼紙/加號面板開著 */
    panelOpen: boolean;
    /** 用於「最後一條是不是使用者發的」校驗 + 按會話防抖時長 */
    sessionId: string;
    onTrigger: () => void;
}

const currentKeyboardInset = () => {
    const viewport = window.visualViewport;
    return Math.max(0, viewport ? window.innerHeight - viewport.height - viewport.offsetTop : 0);
};

export function useKeyboardDismissAutoSend(
    rootRef: RefObject<HTMLElement | null>,
    options: KeyboardDismissAutoSendOptions,
): void {
    const optionsRef = useRef(options);
    optionsRef.current = options;

    const waitTimerRef = useRef(0);
    // 本次防抖視窗是「鍵盤藏了但焦點沒離開輸入框」的收起（iPad 收起箭頭等）
    const collapseKeptFocusRef = useRef(false);

    /** 取消當前防抖視窗（如果有）。 */
    const cancelWait = useCallback(() => {
        if (waitTimerRef.current) {
            window.clearTimeout(waitTimerRef.current);
            waitTimerRef.current = 0;
        }
    }, []);

    /**
     * 最後一條非 system 訊息必須是 user，否則「什麼都沒發也收鍵盤」會誤觸發。
     * 例外：系統指令雖以 system 角色落庫，但它就是使用者剛發出的、在等回應的動作。
     */
    const hasUnrepliedUserMessage = useCallback((sessionId: string) => {
        const msgs = loadChatMessages(sessionId);
        for (let i = msgs.length - 1; i >= 0; i -= 1) {
            const msg = msgs[i];
            if (msg.role === "system") {
                if (msg.mediaType === "system_instruction") return true;
                continue;
            }
            return msg.role === "user";
        }
        return false;
    }, []);

    /** 防抖視窗結束：觸發前把現場完整查一遍，任何一條不滿足都放棄。 */
    const fire = useCallback(() => {
        waitTimerRef.current = 0;
        const keptFocus = collapseKeptFocusRef.current;
        collapseKeptFocusRef.current = false;
        const cur = optionsRef.current;
        if (!cur.active || !cur.pending || cur.generating || cur.panelOpen) return;
        if (!isKeyboardAutoSendEnabled(cur.sessionId)) return;
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && focused.matches(INPUT_SELECTOR)) {
            // 焦點還在輸入框：通常表示使用者還要接著說。
            // 唯一放行的情況是「鍵盤已實測收起、焦點留在原地」的收起路徑（收起按鈕不 blur）。
            if (!keptFocus) return;
            if (currentKeyboardInset() >= KEYBOARD_INSET_THRESHOLD) return;
        }
        // 輸入框裡已有草稿 = 使用者還有話沒發完
        const draft = rootRef.current?.querySelector<HTMLTextAreaElement>(INPUT_SELECTOR);
        if (draft?.value.trim()) return;
        if (!hasUnrepliedUserMessage(cur.sessionId)) return;
        cur.onTrigger();
    }, [rootRef, hasUnrepliedUserMessage]);

    /** 鍵盤收起 / 面板關閉 → 開一個 N 秒防抖視窗（重複呼叫會重置計時）。 */
    const scheduleWait = useCallback((keptFocus = false) => {
        if (!isKeyboardAutoSendEnabled(optionsRef.current.sessionId)) return;
        cancelWait();
        collapseKeptFocusRef.current = keptFocus;
        const n = getKeyboardAutoSendDebounceMs(optionsRef.current.sessionId);
        waitTimerRef.current = window.setTimeout(fire, Math.max(0, n));
    }, [cancelWait, fire]);

    // 面板「開 → 關」等價於收起鍵盤；面板開啟則取消等待。
    const prevPanelOpenRef = useRef(false);
    useEffect(() => {
        const wasOpen = prevPanelOpenRef.current;
        prevPanelOpenRef.current = options.panelOpen;
        if (options.panelOpen) { cancelWait(); return; }
        if (wasOpen) scheduleWait();
    }, [options.panelOpen, cancelWait, scheduleWait]);

    // 輸入框重新獲得焦點 / 有輸入 → 使用者還要說，取消等待。
    // 用捕獲階段的 document 監聽：輸入框在子元件裡，state 傳不進 hook。
    useEffect(() => {
        const isOurInput = (target: EventTarget | null) =>
            target instanceof HTMLElement
            && target.matches(INPUT_SELECTOR)
            && Boolean(rootRef.current?.contains(target));
        const onFocusIn = (event: FocusEvent) => { if (isOurInput(event.target)) cancelWait(); };
        const onInput = (event: Event) => { if (isOurInput(event.target)) cancelWait(); };
        document.addEventListener("focusin", onFocusIn, true);
        document.addEventListener("input", onInput, true);
        return () => {
            document.removeEventListener("focusin", onFocusIn, true);
            document.removeEventListener("input", onInput, true);
        };
    }, [rootRef, cancelWait]);

    // 解除安裝時清掉定時器
    useEffect(() => () => cancelWait(), [cancelWait]);

    // 鍵盤開合檢測：visualViewport 尺寸 + 輸入框焦點推斷。
    // 事件（resize/scroll/focus）只當「醒來」訊號，判定期間另有主動輪詢兜底，
    // 不依賴某一次 resize 是否如約而至。
    useEffect(() => {
        const viewport = window.visualViewport;
        const touchLike = window.matchMedia("(hover: none) and (pointer: coarse)").matches;

        let keyboardWasOpen = false;
        let inputWasFocused = false;
        let stableViewportHeight = viewport?.height ?? window.innerHeight;
        let stableWindowHeight = window.innerHeight;
        let lastInnerWidth = window.innerWidth;
        let frame = 0;
        let pollTimer = 0;

        const chatInputFocused = () => {
            const focused = document.activeElement;
            return focused instanceof HTMLElement
                && focused.matches(INPUT_SELECTOR)
                && Boolean(rootRef.current?.contains(focused));
        };

        const syncPolling = () => {
            const shouldPoll = inputWasFocused || keyboardWasOpen;
            if (shouldPoll && !pollTimer) {
                pollTimer = window.setInterval(() => measure(), VIEWPORT_POLL_MS);
            } else if (!shouldPoll && pollTimer) {
                window.clearInterval(pollTimer);
                pollTimer = 0;
            }
        };

        const measure = () => {
            frame = 0;
            const viewportHeight = viewport?.height ?? window.innerHeight;
            // 寬度突變 = 旋屏/分屏/視窗縮放，這一拍只重採基線，不判定開合
            if (Math.abs(window.innerWidth - lastInnerWidth) >= LAYOUT_WIDTH_CHANGE_THRESHOLD) {
                lastInnerWidth = window.innerWidth;
                stableViewportHeight = viewportHeight;
                stableWindowHeight = window.innerHeight;
                return;
            }
            // 視口長高只可能是鍵盤收起/瀏覽器工具欄收縮——基線隨之抬高，
            // 自愈「進聊天室時鍵盤已經開著、基線採成矮值」的失準
            if (viewportHeight > stableViewportHeight) stableViewportHeight = viewportHeight;
            if (window.innerHeight > stableWindowHeight) stableWindowHeight = window.innerHeight;

            const keyboardOpen = inputWasFocused && (
                currentKeyboardInset() >= KEYBOARD_INSET_THRESHOLD
                || stableViewportHeight - viewportHeight >= KEYBOARD_HEIGHT_CHANGE_THRESHOLD
                || stableWindowHeight - window.innerHeight >= KEYBOARD_HEIGHT_CHANGE_THRESHOLD
            );
            if (keyboardOpen) {
                // iOS 的 focusout 可能早於最後一次 visualViewport resize，
                // 焦點單獨維護，關閉事件才不會丟。
                if (inputWasFocused || chatInputFocused()) keyboardWasOpen = true;
                cancelWait(); // 鍵盤（重新）彈起 → 上一個防抖視窗作廢
                syncPolling();
                return;
            }
            if (!keyboardWasOpen) { syncPolling(); return; } // 沒開過就不算「收起」
            keyboardWasOpen = false;
            inputWasFocused = false;
            stableViewportHeight = viewportHeight; // 重新採基線，否則下一輪判斷用的是舊值
            stableWindowHeight = window.innerHeight;
            syncPolling();
            // 焦點若還留在輸入框（鍵盤收起按鈕路徑），記下來讓 fire 按 inset 實測放行
            scheduleWait(chatInputFocused());
        };

        const requestMeasure = () => {
            if (frame) cancelAnimationFrame(frame);
            frame = requestAnimationFrame(measure);
        };

        const handleFocusIn = (event: FocusEvent) => {
            const target = event.target;
            if (target instanceof HTMLElement
                && target.matches(INPUT_SELECTOR)
                && Boolean(rootRef.current?.contains(target))) {
                inputWasFocused = true;
                stableViewportHeight = Math.max(stableViewportHeight, viewport?.height ?? window.innerHeight);
                stableWindowHeight = Math.max(stableWindowHeight, window.innerHeight);
                syncPolling();
            } else if (!keyboardWasOpen) {
                inputWasFocused = false;
                stableViewportHeight = viewport?.height ?? window.innerHeight;
                stableWindowHeight = window.innerHeight;
                syncPolling();
            }
            requestMeasure();
        };
        const handleFocusOut = (event: FocusEvent) => {
            const target = event.target;
            const related = event.relatedTarget;
            const fromOurInput = target instanceof HTMLElement
                && target.matches(INPUT_SELECTOR)
                && Boolean(rootRef.current?.contains(target));
            const toInput = related instanceof HTMLElement && related.matches(INPUT_SELECTOR);
            // 失焦即收起訊號：觸屏上鍵盤跟隨焦點，blur 之後鍵盤不可能還留著。
            // iOS 部分收起路徑不發 resize，等視口事件會漏，這裡直接開防抖視窗；
            // 判斷失準（其實沒收起）也會在 fire 時被「焦點回到輸入框」等體檢攔下。
            if (fromOurInput && !toInput && (keyboardWasOpen || touchLike)) {
                keyboardWasOpen = false;
                inputWasFocused = false;
                stableViewportHeight = viewport?.height ?? window.innerHeight;
                stableWindowHeight = window.innerHeight;
                syncPolling();
                scheduleWait();
                return;
            }
            requestMeasure();
        };

        viewport?.addEventListener("resize", requestMeasure);
        viewport?.addEventListener("scroll", requestMeasure);
        window.addEventListener("resize", requestMeasure);
        document.addEventListener("focusin", handleFocusIn);
        document.addEventListener("focusout", handleFocusOut);
        requestMeasure();

        return () => {
            if (frame) cancelAnimationFrame(frame);
            if (pollTimer) window.clearInterval(pollTimer);
            viewport?.removeEventListener("resize", requestMeasure);
            viewport?.removeEventListener("scroll", requestMeasure);
            window.removeEventListener("resize", requestMeasure);
            document.removeEventListener("focusin", handleFocusIn);
            document.removeEventListener("focusout", handleFocusOut);
        };
    }, [rootRef, cancelWait, scheduleWait]);
}
