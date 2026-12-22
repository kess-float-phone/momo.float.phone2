// lib/couple-widget-visibility.ts — 「悄悄話」桌面元件：只有跟某個角色是曖昧、交往或伴侶時才顯示。
// 元件設定裡的「仍然顯示」（config.alwaysShow）打開就不管關係照樣顯示。
"use client";

import { useEffect, useState } from "react";
import { REAL_WORLD_UPDATED_EVENT, loadRealWorldSettings } from "@/lib/real-world/types";
import { isRomanticRelationship } from "@/lib/real-world/relationship";
import { loadCharacters } from "@/lib/character-storage";

function anyRomantic(): boolean {
  try {
    // 只算還在的角色：刪掉的角色留下的現實世界設定不算
    const alive = new Set(loadCharacters().map(c => c.id));
    return Object.keys(loadRealWorldSettings().characters).some(id => alive.has(id) && isRomanticRelationship(id));
  } catch {
    return false;
  }
}

/** 現實世界裡有沒有任何角色是曖昧、交往或伴侶；關係改了會跟著更新。 */
export function useAnyRomanticRelationship(): boolean {
  const [value, setValue] = useState(false);
  useEffect(() => {
    const sync = () => setValue(anyRomantic());
    sync();
    window.addEventListener(REAL_WORLD_UPDATED_EVENT, sync);
    return () => window.removeEventListener(REAL_WORLD_UPDATED_EVENT, sync);
  }, []);
  return value;
}

export function isCoupleWidgetVisible(config: Record<string, unknown> | undefined, romantic: boolean): boolean {
  return romantic || config?.alwaysShow === true;
}
