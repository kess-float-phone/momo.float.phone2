"use client";

// 獨家特調 · 信任模式機括的坑位宿主：給一塊 React 不管轄的裸 DOM，
// 把例項登記在這個坑位上的回撥依次掛上去；解除安裝或例項要求重掛時清掉重來。
// 與聊天外掛的 ChatPluginSlot 同一思路。

import { memo, useEffect, useRef, useSyncExternalStore } from "react";
import type { MixState } from "@/lib/mixology/types";
import type { MixMechanismStore } from "@/lib/mixology/mechanism-protocol";
import { mixTrustedMounts, mixTrustedVersion, subscribeMixTrusted, type MixTrustedSlotName } from "@/lib/mixology/trusted-runtime";

type Props = {
    sessionId: string;
    materialId: string;
    slot: MixTrustedSlotName;
    turnId?: string;
    text?: string;
    index?: number;
    state: MixState;
    store: MixMechanismStore;
    charName: string;
    userName: string;
    /** prose 坑位：不自己建容器，把這個函式返回的元素（正文容器）交給回撥 */
    target?: () => HTMLElement | null;
    className?: string;
};

export const MixTrustedSlot = memo(function MixTrustedSlot({ sessionId, materialId, slot, turnId, text, index, state, store, charName, userName, target, className }: Props) {
    const containerRef = useRef<HTMLDivElement>(null);
    const version = useSyncExternalStore(
        (listener) => subscribeMixTrusted(sessionId, materialId, listener),
        () => mixTrustedVersion(sessionId, materialId),
        () => 0,
    );
    const mounts = mixTrustedMounts(sessionId, materialId, slot);
    const hasMounts = mounts.length > 0;
    // state/store 按內容參與依賴：值沒變不重掛，免得每次渲染都把機括畫的東西抹掉重畫
    const stateKey = JSON.stringify(state);
    const storeKey = JSON.stringify(store);

    useEffect(() => {
        const el = target ? target() : containerRef.current;
        if (!el || !hasMounts) return;
        const disposers: (() => void)[] = [];
        for (const mount of mixTrustedMounts(sessionId, materialId, slot)) {
            try {
                const dispose = mount(el, { turnId, text, index, state: JSON.parse(stateKey), store: JSON.parse(storeKey), charName, userName });
                if (typeof dispose === "function") disposers.push(dispose);
            } catch {
                // 機括畫壞了不該拖垮對局頁，靜默略過這一處
            }
        }
        return () => {
            for (const dispose of disposers) { try { dispose(); } catch { /* ignore */ } }
            if (!target) el.replaceChildren();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionId, materialId, slot, version, hasMounts, turnId, text, index, stateKey, storeKey, charName, userName]);

    if (target) return null;
    if (!hasMounts) return null;
    return <div ref={containerRef} className={className ?? "mix-trusted-slot"} data-slot={slot} data-material={materialId} />;
});
