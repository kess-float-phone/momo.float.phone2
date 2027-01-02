import { isAutoApiPaused } from "./auto-api-pause";
import { bgSetInterval } from "./bg-timer";
import { loadCharacters } from "./character-storage";
import { isDiaryGenerating } from "./diary-generating-tracker";
import { generateDiaryEntryForCharacter } from "./diary-entry-engine";
import {
  createDiaryEntry,
  loadDiaryEntries,
  loadDiaryEntryTimerSettings,
  saveDiaryEntryTimerSettings,
} from "./diary-entry-storage";
import { isCharacterGone, isCharacterGoneError } from "./gone";
import { planDiaryTimer, stampDiaryTimer } from "./diary-entry-timer-plan";
import { runNotePeekCheck } from "./note-peek";

const CHECK_INTERVAL_MS = 60_000;

export const DIARY_ENTRIES_UPDATED_EVENT = "diary-entries-updated";
export const DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT = "diary-entry-timer-settings-updated";

let stopInterval: (() => void) | null = null;
let running = false;

function dispatchGlobalNotice(message: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("global-notice", { detail: message }));
}

function dispatchEntriesUpdated(createdCount: number, failedCount: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DIARY_ENTRIES_UPDATED_EVENT, {
    detail: { source: "timer", createdCount, failedCount },
  }));
}

export async function runDiaryEntryTimerCheck(): Promise<void> {
  if (typeof window === "undefined" || running || isAutoApiPaused()) return;

  const characters = loadCharacters();
  const allIds = characters.map(character => character.id);
  const now = Date.now();
  const settings = loadDiaryEntryTimerSettings();
  const { due, unstarted } = planDiaryTimer(settings, allIds, now);
  if (unstarted.length > 0) saveDiaryEntryTimerSettings(stampDiaryTimer(settings, unstarted, now));
  if (due.length === 0) return;

  running = true;
  let createdCount = 0;
  const createdNames: string[] = [];
  const failedNames: string[] = [];
  const cutNames: string[] = [];

  try {
    for (const character of characters.filter(item => due.includes(item.id))) {
      if (isAutoApiPaused()) break;
      if (isCharacterGone(character.id)) continue;
      // 寫到一半關掉定時或取消這位角色：後面的不寫
      const latest = loadDiaryEntryTimerSettings();
      if (!planDiaryTimer(latest, allIds, now).due.includes(character.id)) continue;
      // 呼叫前就記下時間：寫到一半離開，下次開啟不會再替同一位呼叫一次
      saveDiaryEntryTimerSettings(stampDiaryTimer(latest, [character.id], now));
      // 她正好手動在寫這位的：那篇就算這次的
      if (isDiaryGenerating(character.id)) continue;
      try {
        const draft = await generateDiaryEntryForCharacter(character.id, loadDiaryEntries(), "timer");
        createDiaryEntry({
          characterId: character.id,
          characterName: character.name,
          title: draft.title,
          mood: draft.mood,
          weather: draft.weather,
          tags: draft.tags,
          body: draft.body,
          blocks: draft.blocks,
          trigger: "timer",
          cut: draft.cut,
        });
        createdCount += 1;
        if (draft.cut) cutNames.push(character.name);
        createdNames.push(character.name);
      } catch (error) {
        if (isCharacterGoneError(error)) continue; // 等的時候他被刪了：不寫、不通知
        failedNames.push(character.name);
        console.warn("[DiaryEntryTimer] failed to generate diary entry:", character.name, error);
      }
    }

    if (createdCount > 0 || failedNames.length > 0) {
      dispatchEntriesUpdated(createdCount, failedNames.length);
    }
    if (createdCount === 1 && failedNames.length === 0) {
      dispatchGlobalNotice(cutNames.length ? `${cutNames[0]}的日記沒寫完，先留著半篇。` : `${createdNames[0] ?? "角色"} 寫了一篇日記。`);
    } else if (createdCount > 0) {
      dispatchGlobalNotice(`已生成 ${createdCount} 篇定時日記${cutNames.length ? `，${cutNames.join("、")}的沒寫完` : ""}${failedNames.length ? `，${failedNames.length} 個失敗` : ""}。`);
    } else if (failedNames.length > 0) {
      dispatchGlobalNotice(`定時日記生成失敗：${failedNames.join("、")}`);
    }
  } finally {
    running = false;
  }
}

/** 手記的兩件定時的事：角色寫日記、偷看我的手記 */
function runChecks(): void {
  void runDiaryEntryTimerCheck();
  void runNotePeekCheck();
}

function handleVisibilityChange(): void {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return;
  runChecks();
}

function handleSettingsUpdated(): void {
  void runDiaryEntryTimerCheck();
}

export function startDiaryEntryTimerService(): void {
  if (typeof window === "undefined" || stopInterval) return;
  stopInterval = bgSetInterval(runChecks, CHECK_INTERVAL_MS);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
  runChecks();
}

export function stopDiaryEntryTimerService(): void {
  if (stopInterval) {
    stopInterval();
    stopInterval = null;
  }
  if (typeof window === "undefined") return;
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  window.removeEventListener(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
}
