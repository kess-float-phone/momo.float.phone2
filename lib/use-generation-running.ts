"use client";

import { useEffect, useRef, useState } from "react";
import { isGenerationRunning, subscribeGenerationRuns, takeGenerationFailure } from "./generation-runs";

/** 這件事是不是正在生成；離開畫面再回來也對得上。 */
export function useGenerationRunning(key: string): boolean {
    const [running, setRunning] = useState(() => isGenerationRunning(key));
    useEffect(() => {
        const sync = () => setRunning(isGenerationRunning(key));
        sync();
        return subscribeGenerationRuns(sync);
    }, [key]);
    return running;
}

/** 這件事沒寫成的原因：不管是這個畫面送的、還是離開期間才失敗的，都會收到一次。 */
export function useGenerationFailure(key: string, onFailure: (message: string) => void): void {
    const handler = useRef(onFailure);
    handler.current = onFailure;
    useEffect(() => {
        const sync = () => {
            if (isGenerationRunning(key)) return;
            const message = takeGenerationFailure(key);
            if (message) handler.current(message);
        };
        sync();
        return subscribeGenerationRuns(sync);
    }, [key]);
}
