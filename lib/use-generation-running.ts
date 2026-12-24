"use client";

import { useEffect, useState } from "react";
import { isGenerationRunning, subscribeGenerationRuns } from "./generation-runs";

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
