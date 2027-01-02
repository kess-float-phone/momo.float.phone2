// lib/character-delete-links.ts — 刪角色時一起拿掉「還會替他做事」的設定：冷場重連、定時日記、經期關心、專屬綁定，還有他說的語言、角色顯示裡他的位置、他還留在心裡的情緒。
// 日記、作品、行程這些寫好的內容一律留著。
import { loadCharLanguage, saveCharLanguage } from "./char-language";
import { forgetCharacterView } from "./character-view";
import { clearFeelingAftermath } from "./feeling-aftermath";
import { loadDiaryEntryTimerSettings, saveDiaryEntryTimerSettings } from "./diary-entry-storage";
import { revokeCharacterJobs } from "./cloud-jobs";
import { clearUnproven } from "./memory-proof";
import { loadPeekSettings, savePeekSettings } from "./my-notes-storage";
import { loadIdleReconnectRules, removeIdleReconnectRule } from "./idle-reconnect-storage";
import { loadMenstrualConfig, saveMenstrualConfig } from "./menstrual-storage";
import { loadBindingConfig, saveBindingConfig } from "./settings-storage";

export function clearDeletedCharacterRules(characterId: string): void {
  void revokeCharacterJobs(characterId); // 雲端排好的也撤掉
  clearUnproven(characterId);
  forgetCharacterView(characterId);
  clearFeelingAftermath(characterId);
  if (loadCharLanguage(characterId)) saveCharLanguage(characterId, "");
  for (const rule of loadIdleReconnectRules()) if (rule.characterId === characterId) removeIdleReconnectRule(rule.id);

  const timer = loadDiaryEntryTimerSettings();
  if (timer.characterIds.includes(characterId) || timer.skipIds?.includes(characterId) || characterId in timer.lastRunAtByCharacter) {
    const characterIds = timer.characterIds.filter(id => id !== characterId);
    timer.skipIds = timer.skipIds?.filter(id => id !== characterId);
    const { [characterId]: _gone, ...lastRunAtByCharacter } = timer.lastRunAtByCharacter;
    // 空名單會被當成全部角色：最後一位被刪時停掉排程、名單照舊，不替其他人開始寫
    if (timer.characterIds.length && !characterIds.length) saveDiaryEntryTimerSettings({ ...timer, enabled: false, lastRunAtByCharacter });
    else saveDiaryEntryTimerSettings({ ...timer, characterIds, lastRunAtByCharacter });
  }

  const peek = loadPeekSettings();
  if (peek.characterIds.includes(characterId)) savePeekSettings({ characterIds: peek.characterIds.filter(id => id !== characterId) });

  const care = loadMenstrualConfig();
  if (care.periodCareCharacterIds.includes(characterId)) {
    saveMenstrualConfig({ ...care, periodCareCharacterIds: care.periodCareCharacterIds.filter(id => id !== characterId) });
  }

  const bindings = loadBindingConfig();
  if (bindings.characterBindings.some(binding => binding.characterId === characterId)) {
    saveBindingConfig({ ...bindings, characterBindings: bindings.characterBindings.filter(binding => binding.characterId !== characterId) });
  }
}
