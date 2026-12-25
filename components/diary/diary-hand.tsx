import type { CSSProperties } from "react";

import type { NoteWallAuthorType } from "@/lib/notewall-types";

/** 手記的內文筆跡和署名都從這裡拿：日記（首頁、單本目錄、讀全文）和便籤（牆、詳情、評論）共用。
 *  之後每個角色有自己的筆跡、簽名圖時，只要改這個檔。 */

const HAND_FONT = '"Float Hand TC", var(--float-heading-light, var(--float-heading))';

/** 這位作者的內文字族；不是角色或匿名時不傳 characterId */
export function authorHandFont(characterId?: string): string {
  return HAND_FONT;
}

/** 掛在一篇日記、一張評論的最外層（同時要有 data-hand），裡面的字就用這位作者的筆跡 */
export function authorHandStyle(characterId?: string): CSSProperties {
  return { "--dy-hand": authorHandFont(characterId) } as CSSProperties;
}

/** 署名 */
export function AuthorSignature({ characterId, name }: { characterId?: string; name: string }) {
  return <>{name}</>;
}

/** 作者是角色才有自己的筆跡；匿名的不能從筆跡或簽名認出來。評論沒記作者種類，照 authorId 查，查不到就用預設 */
export function noteCharacterId(item: { authorType?: NoteWallAuthorType; authorId: string; isAnonymous?: boolean }): string | undefined {
  return item.authorType !== "user" && !item.isAnonymous ? item.authorId : undefined;
}

/** 喜脈、小紙條缺不少常用繁體字（妳、風、燈…），缺的字用筆跡補 */
const NOTE_FONTS: Record<string, string> = {
  huangyou: '"NoteWall Ximai"',
  shangshangqian: '"NoteWall Xiaozhitiao"',
  huiwen: '"NoteWall Huiwen"',
};

/** 便籤選的字型。角色自己挑到缺字的兩種時，直接用他的筆跡，不讓一張便籤混兩種字 */
export function noteFontStyle(font: string, author?: { authorType: NoteWallAuthorType; authorId: string; isAnonymous?: boolean }): CSSProperties {
  const hand = authorHandFont(author ? noteCharacterId(author) : undefined);
  const picked = author?.authorType === "character" && font !== "huiwen" ? undefined : NOTE_FONTS[font];
  const fontFamily = picked ? `${picked}, ${hand}` : hand;
  return { "--nw-font-family": fontFamily, fontFamily } as CSSProperties;
}
