// 遊戲玩到一半離開：已經送出去的那一次照樣收完（那次已經算錢了），其他的都停到她回來。
//
// 界線：
// - 離開時只有「已經送出」的模型呼叫才留著等；還在準備的取消，不會送出去。
// - 不在的時候，遊戲收到那次結果、照自己的方式存檔都可以；要再叫模型、讀角色包（會查記憶）的先停著，回來才繼續。
// - 不在的時候失敗，先不告訴遊戲，回來看得到原因，自己按了才重送。
// 全部在宿主這邊擋，不靠遊戲配合。

/** 寫超過這麼久就當作沒成功（引擎自己 500 秒、遊戲那邊 510 秒會放棄） */
export const GAME_CALL_MAX_MS = 515_000;
/** 寫完以後最多再留多久等她回來 */
export const GAME_HELD_MAX_MS = 30 * 60_000;
/** 剛寫完先不收，讓遊戲有時間存檔 */
export const GAME_HELD_SETTLE_MS = 10_000;

/** 不在的時候遊戲還能做的事：存讀檔、把結果記下來、查不花錢的資料。其他一律停到她回來。 */
const ALLOWED_WHILE_AWAY = new Set([
    "saveGame",
    "loadGame",
    "recordGameEvent",
    "listAvailableCharacters",
    "getRoleSlots",
    "getPlayerProfile",
    "setTitleBar",
    "closeGame",
    "cancelRoleSelection",
]);

export function gameActionAllowedWhileAway(action: string): boolean {
    return ALLOWED_WHILE_AWAY.has(action) || action.startsWith("cloud.");
}

export type GameCallControl = {
    /** 離開時還沒送出去就會取消 */
    signal: AbortSignal;
    /** 真的要送出去的那一刻叫一次 */
    markSent: () => void;
};

type GameCall = {
    phase: "preparing" | "sent" | "parked" | "failed";
    /** 第幾次嘗試：舊的那次晚到的結果不算 */
    attempt: number;
    sentAt: number;
    abort: AbortController | null;
    error: unknown;
    start: () => void;
    fail: (error: unknown) => void;
    giveUp: () => void;
};

export type GameCallDesk = {
    /** 代遊戲叫模型。beforeRetry：她按了重試、要重新送之前叫一次。 */
    run: <T>(task: (control: GameCallControl) => Promise<T>, beforeRetry?: () => void) => Promise<T>;
    /** 她離開了。回傳還要不要留著：有已經送出去的才留。 */
    leave: () => boolean;
    /** 她回來了：停著的那些接著做。 */
    comeBack: () => void;
    /** 不在的時候要停住的動作，等這個；在的時候馬上繼續。 */
    untilBack: () => Promise<void>;
    isAway: () => boolean;
    isWriting: () => boolean;
    /** 不在的時候失敗了、還沒處理的原因 */
    failures: () => string[];
    retryFailed: () => void;
    acceptFailed: () => void;
    /** 送出去太久沒回音的當作失敗 */
    expire: () => void;
    /** 這局收掉：還沒送的取消，之後的結果都不理 */
    close: () => void;
};

const acknowledged = new WeakSet<object>();

/** 這個原因她已經在「剛才沒寫成」看過了，不用再跳一次 */
export function isAcknowledgedGameFailure(error: unknown): boolean {
    return typeof error === "object" && error !== null && acknowledged.has(error);
}

export function createGameCallDesk(onChange: () => void = () => {}, now: () => number = () => Date.now()): GameCallDesk {
    const calls = new Set<GameCall>();
    let away = false;
    let closed = false;
    let backWaiters: (() => void)[] = [];

    const failedCalls = () => [...calls].filter(call => call.phase === "failed");

    return {
        run<T>(task: (control: GameCallControl) => Promise<T>, beforeRetry?: () => void): Promise<T> {
            return new Promise<T>((resolve, reject) => {
                const call: GameCall = {
                    phase: "parked",
                    attempt: 0,
                    sentAt: 0,
                    abort: null,
                    error: null,
                    start: () => {
                        const attempt = ++call.attempt;
                        const abort = new AbortController();
                        const wasFailed = call.phase === "failed";
                        call.phase = "preparing";
                        call.abort = abort;
                        call.error = null;
                        if (wasFailed) beforeRetry?.();
                        const current = () => !closed && call.attempt === attempt;
                        void (async () => task({
                            signal: abort.signal,
                            markSent: () => {
                                if (!current() || abort.signal.aborted) return;
                                call.phase = "sent";
                                call.sentAt = now();
                                onChange();
                            },
                        }))().then(
                            result => {
                                if (!current()) return;
                                calls.delete(call);
                                resolve(result);
                                onChange();
                            },
                            error => { if (current()) call.fail(error); },
                        );
                    },
                    fail: error => {
                        call.attempt += 1;
                        if (away) {
                            call.phase = "failed";
                            call.error = error;
                        } else {
                            calls.delete(call);
                            reject(error);
                        }
                        onChange();
                    },
                    giveUp: () => {
                        calls.delete(call);
                        const error = call.error instanceof Error ? call.error : new Error(String(call.error));
                        acknowledged.add(error);
                        reject(error);
                    },
                };
                if (closed) return;
                calls.add(call);
                if (!away) call.start();
            });
        },
        leave() {
            away = true;
            for (const call of calls) {
                if (call.phase !== "preparing") continue;
                call.attempt += 1;
                call.phase = "parked";
                call.abort?.abort();
            }
            return [...calls].some(call => call.phase === "sent");
        },
        comeBack() {
            away = false;
            for (const call of [...calls]) if (call.phase === "parked") call.start();
            const waiters = backWaiters;
            backWaiters = [];
            waiters.forEach(resume => resume());
        },
        untilBack: () => (away ? new Promise<void>(resolve => { backWaiters.push(resolve); }) : Promise.resolve()),
        isAway: () => away,
        isWriting: () => [...calls].some(call => call.phase === "sent"),
        failures: () => failedCalls().map(call => (call.error instanceof Error ? call.error.message : String(call.error))),
        retryFailed: () => failedCalls().forEach(call => call.start()),
        acceptFailed: () => failedCalls().forEach(call => call.giveUp()),
        expire() {
            for (const call of [...calls]) {
                if (call.phase !== "sent" || now() - call.sentAt < GAME_CALL_MAX_MS) continue;
                const abort = call.abort;
                call.fail(new Error("寫了超過 8 分鐘都沒有回覆"));
                abort?.abort();
            }
        },
        close() {
            closed = true;
            for (const call of calls) if (call.phase === "preparing") call.abort?.abort();
            calls.clear();
            backWaiters = [];
        },
    };
}

export type HeldGame = { key: string; writing: boolean; settledAt: number };

/** 藏著的局哪些該收掉：還在寫的不動；寫完的只留最近一局，而且最多留 30 分鐘。 */
export function heldGamesToDrop(held: HeldGame[], now: number): string[] {
    const settled = held.filter(item => !item.writing).sort((a, b) => b.settledAt - a.settledAt);
    return settled
        .filter((item, index) => {
            const age = now - item.settledAt;
            return age >= GAME_HELD_MAX_MS || (index > 0 && age >= GAME_HELD_SETTLE_MS);
        })
        .map(item => item.key);
}

/**
 * 塞進遊戲沙盒、在遊戲程式之前跑的一段：離開時把計時、動畫、聲音、震動停住，回來從停的地方接著走。
 * 用 `setPaused(true / false)` 切換。平常只是轉手，不改變遊戲的行為。
 */
export const GAME_PAUSE_JS = `
  var paused = false;
  var setPaused = (function(W){
    var timers = {}, frames = {}, seq = 1000000000;
    var rawSet = W.setTimeout.bind(W), rawClear = W.clearTimeout.bind(W);
    var rawEvery = W.setInterval.bind(W), rawStop = W.clearInterval.bind(W);
    function call(t){
      if (typeof t.cb === 'function') t.cb.apply(W, t.args);
      else (0, eval)(String(t.cb));
    }
    function arm(t){
      t.from = Date.now();
      t.raw = t.every ? rawEvery(function(){ call(t); }, t.wait) : rawSet(function(){ delete timers[t.id]; call(t); }, t.left);
    }
    function disarm(t){ if (t.every) rawStop(t.raw); else rawClear(t.raw); }
    function add(cb, ms, args, every){
      var wait = Math.max(0, Number(ms) || 0);
      var t = { id: ++seq, cb: cb, args: args, wait: wait, left: wait, every: every };
      timers[t.id] = t;
      if (!paused) arm(t);
      return t.id;
    }
    W.setTimeout = function(cb, ms){ return add(cb, ms, Array.prototype.slice.call(arguments, 2), false); };
    W.setInterval = function(cb, ms){ return add(cb, ms, Array.prototype.slice.call(arguments, 2), true); };
    W.clearTimeout = W.clearInterval = function(id){
      var t = timers[id];
      if (!t) return;
      delete timers[id];
      if (!paused) disarm(t);
    };
    var rawFrame = W.requestAnimationFrame && W.requestAnimationFrame.bind(W);
    var rawDrop = W.cancelAnimationFrame && W.cancelAnimationFrame.bind(W);
    function askFrame(f){ f.raw = rawFrame(function(time){ delete frames[f.id]; f.cb.call(W, time); }); }
    if (rawFrame && rawDrop) {
      W.requestAnimationFrame = function(cb){
        var f = { id: ++seq, cb: cb };
        frames[f.id] = f;
        if (!paused) askFrame(f);
        return f.id;
      };
      W.cancelAnimationFrame = function(id){
        var f = frames[id];
        if (!f) return;
        delete frames[id];
        if (!paused) rawDrop(f.raw);
      };
    }

    var media = [], contexts = [], spoke = false, stopped = [], quieted = [];
    function track(list, item){ if (list.indexOf(item) < 0) list.push(item); }
    function patch(name, make){
      try { make(W[name] && W[name].prototype); } catch (e) {}
    }
    var rawPlay, rawPauseMedia, rawResume, rawSuspend, stopVibrate;
    patch('HTMLMediaElement', function(P){
      rawPlay = P.play; rawPauseMedia = P.pause;
      P.play = function(){
        if (paused) { track(stopped, this); return Promise.resolve(); }
        var el = this;
        track(media, el);
        el.addEventListener('ended', function(){ media = media.filter(function(m){ return m !== el; }); }, { once: true });
        return rawPlay.apply(el, arguments);
      };
      P.pause = function(){
        var el = this;
        stopped = stopped.filter(function(m){ return m !== el; });
        media = media.filter(function(m){ return m !== el; });
        return rawPauseMedia.apply(el, arguments);
      };
      W.document.addEventListener('play', function(event){
        if (paused && event.target && event.target.pause) { rawPauseMedia.call(event.target); track(stopped, event.target); }
        else track(media, event.target);
      }, true);
    });
    function quiet(ctx){ if (ctx.state === 'running') { track(quieted, ctx); rawSuspend.call(ctx); } }
    patch('AudioContext', function(P){
      rawResume = P.resume; rawSuspend = P.suspend;
      P.resume = function(){
        if (paused) { track(quieted, this); return Promise.resolve(); }
        track(contexts, this);
        return rawResume.apply(this, arguments);
      };
    });
    patch('AudioNode', function(P){
      var rawConnect = P.connect;
      P.connect = function(){
        var ctx = this.context;
        if (rawSuspend && ctx && ctx.close) { track(contexts, ctx); if (paused) quiet(ctx); }
        return rawConnect.apply(this, arguments);
      };
    });
    patch('SpeechSynthesis', function(P){
      var rawSpeak = P.speak;
      P.speak = function(){ if (paused) return; spoke = true; return rawSpeak.apply(this, arguments); };
    });
    patch('Navigator', function(P){
      var rawVibrate = P.vibrate;
      if (!rawVibrate) return;
      stopVibrate = function(){ rawVibrate.call(W.navigator, 0); };
      P.vibrate = function(){ return paused ? true : rawVibrate.apply(this, arguments); };
    });
    // 藏起來時畫面大小會變成 0，別讓遊戲照 0 重排
    if (W.addEventListener) W.addEventListener('resize', function(event){ if (paused) event.stopImmediatePropagation(); }, true);

    return function(next){
      if (next === paused) return;
      var id;
      if (next) {
        for (id in timers) {
          disarm(timers[id]);
          if (!timers[id].every) timers[id].left = Math.max(0, timers[id].left - (Date.now() - timers[id].from));
        }
        for (id in frames) rawDrop(frames[id].raw);
        paused = true;
        try {
          media.forEach(function(el){ if (!el.paused) { track(stopped, el); rawPauseMedia.call(el); } });
          contexts.forEach(quiet);
          if (spoke) W.speechSynthesis.cancel();
          if (stopVibrate) stopVibrate();
        } catch (e) {}
        return;
      }
      paused = false;
      for (id in timers) arm(timers[id]);
      for (id in frames) askFrame(frames[id]);
      try {
        stopped.splice(0).forEach(function(el){ var p = el.play(); if (p && p.catch) p.catch(function(){}); });
        quieted.splice(0).forEach(function(ctx){ rawResume.call(ctx); });
      } catch (e) {}
    };
  })(window);
`;
