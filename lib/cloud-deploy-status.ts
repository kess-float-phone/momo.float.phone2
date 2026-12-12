// 雲服務部署的本機狀態標記：三處入口（微信接入 / 離線推送 / 資料管理）
// 只顯示"已部署/未部署 + 一個按鈕"，不再各自鋪開表單。
// 微信雲函式沒有可靠的遠端探測介面，以「中央流程部署成功時打標 + 雲端
// 心跳」雙訊號判斷；輪詢開關同理記錄最後一次成功設定的狀態。

import { kvGet, kvSet } from "./kv-db";

const WEIXIN_DEPLOYED_KEY = "ai_phone_weixin_cloud_deployed_v1";
const WEIXIN_SCHEDULED_KEY = "ai_phone_weixin_cloud_scheduled_v1";

export function markWeixinCloudDeployed(): void {
    kvSet(WEIXIN_DEPLOYED_KEY, new Date().toISOString());
}

export function getWeixinCloudDeployedAt(): string | null {
    return kvGet(WEIXIN_DEPLOYED_KEY);
}

export function saveWeixinCloudScheduled(on: boolean): void {
    kvSet(WEIXIN_SCHEDULED_KEY, on ? "1" : "0");
}

export function loadWeixinCloudScheduled(): boolean {
    return kvGet(WEIXIN_SCHEDULED_KEY) === "1";
}

const PUSH_SCHEDULED_KEY = "ai_phone_push_cloud_scheduled_v1";

export function savePushCloudScheduled(on: boolean): void {
    kvSet(PUSH_SCHEDULED_KEY, on ? "1" : "0");
}

/** 部署指令碼預設就帶定時任務，所以預設視為開。 */
export function loadPushCloudScheduled(): boolean {
    return kvGet(PUSH_SCHEDULED_KEY) !== "0";
}
