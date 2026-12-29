// lib/mixology/audio-player.ts
// 獨家特調 · 宿主側的音訊播放。
//
// 機括的介面跑在沙盒 iframe 裡，對白按鈕卻是宿主畫的：玩家的那一下點選落在宿主文件上，
// iframe 拿不到這次手勢，iOS Safari 會攔掉它隨後的 audio.play()。所以播放由宿主來做——
// 點選時先在手勢裡把宿主的 <audio> 解鎖（prime），機括合成完把音訊遞上來（mix.play），
// 宿主用這隻已解鎖的元素放。同一時刻只放一段，再放會先停上一段。

type PlayHooks = { onStart?: () => void; onEnd?: () => void; onError?: (message: string) => void };

let shared: HTMLAudioElement | null = null;
let unlocked = false;
let currentUrl = "";
let currentHooks: PlayHooks | null = null;

function element(): HTMLAudioElement {
    if (!shared) {
        shared = new Audio();
        shared.preload = "auto";
        shared.setAttribute("playsinline", "true");
    }
    return shared;
}

/** 一段極短的靜音 wav：解鎖用 */
function silentWavUrl(): string {
    const header = new Uint8Array([
        0x52, 0x49, 0x46, 0x46, 0x2c, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
        0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x44, 0xac, 0x00, 0x00, 0x88, 0x58, 0x01, 0x00,
        0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61, 0x08, 0x00, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    return URL.createObjectURL(new Blob([header], { type: "audio/wav" }));
}

/** 在使用者手勢裡調：解鎖宿主的播放元素。重複調無害 */
export function primeMixAudio(): void {
    if (typeof window === "undefined" || unlocked) return;
    const audio = element();
    // 正在放東西就別打斷了：既然在放，說明早就解鎖了
    if (!audio.paused && currentUrl) { unlocked = true; return; }
    const url = silentWavUrl();
    audio.muted = true;
    audio.src = url;
    const done = () => {
        // 靜音還沒播完正式音訊就上場了：別暫停人家
        if (currentUrl) { URL.revokeObjectURL(url); unlocked = true; return; }
        try { audio.pause(); audio.currentTime = 0; } catch { /* ignore */ }
        audio.muted = false;
        URL.revokeObjectURL(url);
        unlocked = true;
    };
    audio.play().then(done, () => { audio.muted = false; URL.revokeObjectURL(url); });
}

function finish(kind: "end" | "error", message?: string): void {
    const hooks = currentHooks;
    currentHooks = null;
    if (currentUrl) { URL.revokeObjectURL(currentUrl); currentUrl = ""; }
    if (kind === "end") hooks?.onEnd?.();
    else hooks?.onError?.(message ?? "播放失敗");
}

/** 停掉正在放的那段（沒在放就什麼都不做） */
export function stopMixAudio(): void {
    const audio = shared;
    if (!audio || !currentUrl) return;
    try { audio.pause(); } catch { /* ignore */ }
    audio.onended = null;
    audio.onerror = null;
    finish("end");
}

/** 放一段音訊（Blob）。會先停掉上一段；onStart 在真正開始出聲時回撥 */
export function playMixAudio(blob: Blob, hooks: PlayHooks): void {
    stopMixAudio();
    const audio = element();
    const url = URL.createObjectURL(blob);
    currentUrl = url;
    currentHooks = hooks;
    audio.muted = false;
    audio.src = url;
    audio.onended = () => { if (currentUrl === url) finish("end"); };
    audio.onerror = () => { if (currentUrl === url) finish("error", "音訊無法解碼或播放"); };
    audio.play().then(
        () => { if (currentUrl === url) hooks.onStart?.(); },
        (err: unknown) => {
            if (currentUrl !== url) return;
            const name = err instanceof Error ? err.name : "";
            finish("error", name === "NotAllowedError" ? "瀏覽器攔住了播放，再點一次" : "播放失敗");
        },
    );
}
