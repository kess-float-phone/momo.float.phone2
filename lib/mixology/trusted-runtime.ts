// lib/mixology/trusted-runtime.ts
// 獨家特調 · 信任模式機括的執行時。
//
// 沙盒機括（mechanism-runtime / mechanism-panel）跑在斷網的 iframe 裡，能做的事是一張白名單。
// 信任模式反過來：整段 script 直接在對局頁面裡執行一次，拿到一個 mix 物件，
// 用它登記坑位（拿裸 DOM 隨便畫）、登記鉤子、讀寫狀態；能自己 fetch、能碰整個頁面。
// 和聊天外掛同一個思路（外掛與宿主同環境執行，安裝時明示風險），特調這邊裝入配方 /
// 入櫃 / 匯入三處都會先問一句。
//
// 一件機括 × 一個對局一份例項（進對局時建、退出時銷燬）；材料被改過要重建。
// 鉤子的資料契約與沙盒版完全一致（MixHookPayload / MixHookResult），引擎按 trusted 分流。

import { normalizeMixDialogueButton, type MixDialogueButton, type MixDialogueState, type MixMechanismMaterial, type MixState } from "./types";
import { normalizeHookResult, type MixHook, type MixHookPayload, type MixHookResult, type MixMechanismStore } from "./mechanism-protocol";
import type { MixConnectorParams } from "./connectors";

/** 坑位：turn = 每輪 AI 回覆下方一塊；prose = 每輪正文容器本身（可改 DOM）；float = 懸浮層；bottom = 最新一輪之下 */
export const MIX_TRUSTED_SLOTS = ["turn", "prose", "float", "bottom"] as const;
export type MixTrustedSlotName = (typeof MIX_TRUSTED_SLOTS)[number];

export type MixTrustedSlotProps = {
    /** turn / prose：這一輪的 id 與正文（已過濾網）；float / bottom 沒有 */
    turnId?: string;
    text?: string;
    /** turn / prose：這一輪在對局裡的序號（0 起） */
    index?: number;
    state: MixState;
    store: MixMechanismStore;
    charName: string;
    userName: string;
};

export type MixTrustedSlotMount = (el: HTMLElement, props: MixTrustedSlotProps) => (() => void) | void;

export type MixTrustedDialogueEvent = { id: string; text: string; turnId?: string };

/** 宿主給例項的能力：全部由對局頁提供，例項自己不碰儲存 */
export type MixTrustedHost = {
    getState: () => MixState;
    getStore: (materialId: string) => MixMechanismStore;
    setStore: (materialId: string, store: MixMechanismStore) => void;
    setState: (patch: MixState) => void;
    say: (text: string) => void;
    toast: (text: string) => void;
    mark: (materialId: string, id: string, state: MixDialogueState) => void;
    /** 程式碼登記對白按鈕（傳 null 撤掉）：宿主在每句對白後畫這顆圖示 */
    dialogueButton: (materialId: string, button: MixDialogueButton | null) => void;
    call: (materialId: string, name: string, params: MixConnectorParams) => Promise<{ status: number; data: unknown }>;
    play: (materialId: string, id: string, audio: unknown, type?: string) => void;
    stop: () => void;
    charName: () => string;
    userName: () => string;
};

type HookName = MixHook | "dialogue";

class TrustedInstance {
    readonly slots = new Map<MixTrustedSlotName, MixTrustedSlotMount[]>();
    readonly hooks = new Map<HookName, (payload: unknown) => unknown>();
    /** 坑位登記有變化 / 程式碼要求重掛時 +1，坑位元件據此重新掛載 */
    version = 0;
    /** 被對局頁認領的次數：收攤期間又進場的例項靠它認出來 */
    claims = 0;
    readonly listeners = new Set<() => void>();
    readonly api: Record<string, unknown>;

    constructor(readonly sessionId: string, readonly material: MixMechanismMaterial, readonly host: MixTrustedHost) {
        const materialId = material.id;
        const bump = () => { this.version += 1; for (const fn of this.listeners) fn(); };
        this.api = {
            /** 登記一個坑位：宿主在對應位置給一塊裸 DOM，回撥裡隨便畫；返回的函式在解除安裝時調 */
            slot: (name: unknown, mount: unknown) => {
                if (typeof mount !== "function") return;
                const key = String(name) as MixTrustedSlotName;
                if (!(MIX_TRUSTED_SLOTS as readonly string[]).includes(key)) throw new Error(`沒有叫 ${String(name)} 的坑位，可選：${MIX_TRUSTED_SLOTS.join(" / ")}`);
                this.slots.set(key, [...(this.slots.get(key) ?? []), mount as MixTrustedSlotMount]);
                bump();
            },
            /** 登記鉤子：sessionStart / beforeSend / rawReply / afterReply / sessionEnd（同沙盒契約），以及 dialogue（對白按鈕） */
            on: (name: unknown, fn: unknown) => {
                if (typeof fn !== "function") return;
                this.hooks.set(String(name) as HookName, fn as (payload: unknown) => unknown);
            },
            /** 要求全部坑位重新掛載（比如資料變了想整體重畫） */
            refresh: () => bump(),
            get state() { return host.getState(); },
            get store() { return host.getStore(materialId); },
            setState: (patch: unknown) => { if (patch && typeof patch === "object") host.setState(patch as MixState); },
            setStore: (store: unknown) => { if (store && typeof store === "object") host.setStore(materialId, store as MixMechanismStore); },
            say: (text: unknown) => host.say(String(text ?? "")),
            toast: (text: unknown) => host.toast(String(text ?? "")),
            mark: (id: unknown, state: unknown) => host.mark(materialId, String(id ?? ""), state === "busy" || state === "playing" ? state : ""),
            /** 登記對白按鈕：mix.dialogueButton({ icon: "speaker", title: "朗讀這句" })；傳 null 撤掉 */
            dialogueButton: (spec: unknown) => host.dialogueButton(materialId, normalizeMixDialogueButton(spec) ?? null),
            call: (name: unknown, params: unknown) => host.call(materialId, String(name ?? ""), (params && typeof params === "object" ? params : {}) as MixConnectorParams),
            play: (id: unknown, audio: unknown, type?: unknown) => host.play(materialId, String(id ?? ""), audio, typeof type === "string" ? type : undefined),
            stop: () => host.stop(),
            get charName() { return host.charName(); },
            get userName() { return host.userName(); },
            materialId,
            sessionId,
        };
    }

    boot(): void {
        const script = this.material.script?.trim();
        if (!script) return;
        try {
            // 與聊天外掛同環境執行：整段程式碼跑一次，之後靠它登記的坑位與鉤子工作
            new Function("mix", script)(this.api);
        } catch (err) {
            this.host.toast(`機括「${this.material.name}」啟動出錯：${err instanceof Error ? err.message : String(err)}`);
        }
    }
}

const instances = new Map<string, TrustedInstance>();
const keyOf = (sessionId: string, materialId: string) => `${sessionId}::${materialId}`;

/** 進對局時建例項（已有且材料沒變就複用）；材料被改過（updatedAt 變了）重建 */
export function ensureMixTrusted(sessionId: string, material: MixMechanismMaterial, host: MixTrustedHost): TrustedInstance {
    const key = keyOf(sessionId, material.id);
    const existing = instances.get(key);
    if (existing && existing.material.updatedAt === material.updatedAt && existing.material.script === material.script) {
        existing.claims += 1;
        return existing;
    }
    if (existing) disposeInstance(existing);
    const instance = new TrustedInstance(sessionId, material, host);
    instances.set(key, instance);
    instance.boot();
    for (const ready of [...(waiting.get(key) ?? [])]) ready();
    return instance;
}

const waiting = new Map<string, Set<() => void>>();

/** 等對局頁把這件機括的例項建起來；一直沒建（頁面沒掛上）就放行 */
export function whenMixTrustedReady(sessionId: string, materialId: string, timeoutMs = 5_000): Promise<void> {
    const key = keyOf(sessionId, materialId);
    if (instances.has(key)) return Promise.resolve();
    return new Promise((resolve) => {
        const set = waiting.get(key) ?? new Set<() => void>();
        waiting.set(key, set);
        const done = () => {
            clearTimeout(timer);
            set.delete(done);
            if (!set.size) waiting.delete(key);
            resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        set.add(done);
    });
}

/** 記下現在在場的例項；回傳的函式只收掉之後沒被重新認領的那些 */
export function holdMixTrusted(sessionId: string): () => void {
    const held = [...instances.values()].filter((i) => i.sessionId === sessionId).map((i) => [i, i.claims] as const);
    return () => {
        for (const [instance, claims] of held) {
            if (instances.get(keyOf(sessionId, instance.material.id)) === instance && instance.claims === claims) disposeInstance(instance);
        }
    };
}

function disposeInstance(instance: TrustedInstance): void {
    instances.delete(keyOf(instance.sessionId, instance.material.id));
    instance.slots.clear();
    instance.hooks.clear();
    instance.version += 1;
    for (const fn of instance.listeners) fn();
    instance.listeners.clear();
}

export function getMixTrusted(sessionId: string, materialId: string): TrustedInstance | undefined {
    return instances.get(keyOf(sessionId, materialId));
}

/** 退出對局：收掉這一局的全部信任例項 */
export function disposeMixTrusted(sessionId: string): void {
    for (const instance of [...instances.values()]) if (instance.sessionId === sessionId) disposeInstance(instance);
}

/** 材料被改過：舊例項跑的還是老程式碼，編輯儲存時清掉，下次進局重建 */
export function disposeMixTrustedForMaterial(materialId: string): void {
    for (const instance of [...instances.values()]) if (instance.material.id === materialId) disposeInstance(instance);
}

/** 引擎調鉤子：與沙盒版同一份資料契約；例項不存在（對局頁沒掛著）就當沒寫鉤子 */
export async function runMixTrustedHook(sessionId: string, materialId: string, hook: MixHook, payload: MixHookPayload): Promise<MixHookResult> {
    const instance = instances.get(keyOf(sessionId, materialId));
    const fn = instance?.hooks.get(hook);
    if (!instance || !fn) return {};
    try {
        const out = await Promise.resolve(fn(payload));
        return normalizeHookResult(out);
    } catch (err) {
        instance.host.toast(`機括「${instance.material.name}」${hook} 出錯：${err instanceof Error ? err.message : String(err)}`);
        return {};
    }
}

/** 對白按鈕：玩家點了某句對白，遞給信任例項的 dialogue 鉤子 */
export function sendMixTrustedDialogue(sessionId: string, materialId: string, event: MixTrustedDialogueEvent): void {
    const instance = instances.get(keyOf(sessionId, materialId));
    const fn = instance?.hooks.get("dialogue");
    if (!instance || !fn) return;
    try {
        void Promise.resolve(fn(event)).catch((err: unknown) => {
            instance.host.toast(`機括「${instance.material.name}」對白按鈕出錯：${err instanceof Error ? err.message : String(err)}`);
        });
    } catch (err) {
        instance.host.toast(`機括「${instance.material.name}」對白按鈕出錯：${err instanceof Error ? err.message : String(err)}`);
    }
}

/** 坑位元件用：訂閱某例項的登記變化 */
export function subscribeMixTrusted(sessionId: string, materialId: string, listener: () => void): () => void {
    const instance = instances.get(keyOf(sessionId, materialId));
    if (!instance) return () => undefined;
    instance.listeners.add(listener);
    return () => { instance.listeners.delete(listener); };
}

export function mixTrustedVersion(sessionId: string, materialId: string): number {
    return instances.get(keyOf(sessionId, materialId))?.version ?? 0;
}

export function mixTrustedMounts(sessionId: string, materialId: string, slot: MixTrustedSlotName): MixTrustedSlotMount[] {
    return instances.get(keyOf(sessionId, materialId))?.slots.get(slot) ?? [];
}
