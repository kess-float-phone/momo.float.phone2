// lib/memory-maintenance.ts
// 背景整理房間：打開 App 時、之後每小時一次，把每個角色的房間整理一遍（近況搬進心裡、太多的沉下去、盼著變惦記）。
// 只算規則、只改 metadata，不呼叫模型；一次一個角色、角色之間讓出主執行緒，不擋畫面。
// 正在長期總結或消化的角色先跳過，下一輪再整理。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { consolidateRooms } from "./memory-consolidation";
import { isMemoryBusy } from "./memory-busy";
import { isExamRunning } from "./memory-exam/active";

export const MEMORY_MAINTENANCE_KEY = "float_memory_maintenance_v1";
registerKvMigration(MEMORY_MAINTENANCE_KEY);

/** 兩次背景整理至少隔這麼久 */
export const MAINTENANCE_INTERVAL_MS = 3_600_000;

/** 距離上次整理夠久了沒（純函式）。 */
export function maintenanceDue(lastAt: number | undefined, now: number, interval = MAINTENANCE_INTERVAL_MS): boolean {
    return !lastAt || !Number.isFinite(lastAt) || now - lastAt >= interval || now < lastAt;
}

function readLastAt(): number | undefined {
    const value = Number(kvGet(MEMORY_MAINTENANCE_KEY));
    return Number.isFinite(value) && value > 0 ? value : undefined;
}

let running = false;

const yieldToMain = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** 到時間就整理一輪；回傳這輪整理了幾個角色（沒到時間或正在跑回傳 0）。 */
export async function runMemoryMaintenanceIfDue(now = Date.now()): Promise<number> {
    if (typeof window === "undefined" || running || isExamRunning() || !maintenanceDue(readLastAt(), now)) return 0;
    running = true;
    // 先記時間：中途關掉也不會一直重跑
    kvSet(MEMORY_MAINTENANCE_KEY, String(now));
    let done = 0;
    try {
        for (const character of loadCharacters()) {
            if (isMemoryBusy(character.id)) continue;
            try {
                await consolidateRooms(character.id, undefined, { background: true });
                done++;
            } catch {
                // 這個角色下次再整理
            }
            await yieldToMain();
        }
    } finally {
        running = false;
    }
    return done;
}
