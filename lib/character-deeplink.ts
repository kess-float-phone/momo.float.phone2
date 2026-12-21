// lib/character-deeplink.ts — 從角色頁跳到其他設定頁時，暫存「要開哪個角色」；目標頁掛載後讀一次就清掉。
export type CharacterDeepLinkTarget = "realworld" | "binding";

const keyOf = (target: CharacterDeepLinkTarget) => `float-open-character-${target}`;

export function setCharacterDeepLink(target: CharacterDeepLinkTarget, characterId: string): void {
  try { sessionStorage.setItem(keyOf(target), characterId); } catch { /* 無痕或停用儲存時略過 */ }
}

export function consumeCharacterDeepLink(target: CharacterDeepLinkTarget): string | null {
  try {
    const id = sessionStorage.getItem(keyOf(target));
    if (id) sessionStorage.removeItem(keyOf(target));
    return id || null;
  } catch {
    return null;
  }
}
