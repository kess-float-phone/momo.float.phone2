// 現實橋的文字：套句式、找出 {{char}} 是誰。純函式。
import type { BridgeRule, BridgeRuleActions } from "./types";
export { clipText } from "../clip-text";

/** 只換句式裡寫的 {payload}、{type}；送進來的內容照原樣放，裡面剛好有 {type} 或 $& 也不動 */
export function fillBridgeTemplate(template: string, item: { type: string; payload: string }): string {
  return template.replace(/\{(payload|type)\}/g, (_, key: "payload" | "type") => item[key]);
}

/** 沒有寫明對象的動作（日曆、通知、回傳）裡，{{char}} 指哪位：選了就照選的；沒選，這條聯動只跟一位角色有關才用那位 */
export function bridgeCharacterId(actions: BridgeRuleActions): string | undefined {
  if (actions.calendar?.characterId) return actions.calendar.characterId;
  const ids = new Set([actions.chat, actions.memory, actions.timeline, actions.card].map(action => action?.characterId).filter(Boolean));
  return ids.size === 1 ? [...ids][0] : undefined;
}

/** 這條聯動的資料會交給哪幾位角色；用來認出「收到之後對象改過了」 */
export function bridgeTargets(actions: BridgeRuleActions | undefined): string {
  const { chat, memory, timeline, card, calendar } = actions ?? {};
  return [...new Set([chat, memory, timeline, card, calendar].map(action => action?.characterId).filter(Boolean))].sort().join(",");
}

/** at（毫秒）那時候這條聯動的對象 */
export function bridgeTargetsAt(rule: BridgeRule, at: number): string {
  const past = rule.targetHistory?.find(entry => at <= Date.parse(entry.until));
  return past ? past.targets : bridgeTargets(rule.actions);
}
