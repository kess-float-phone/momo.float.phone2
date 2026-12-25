import type { CSSProperties } from "react";

import { CharacterSignature } from "@/components/ui/character-signature";
import { loadCharacters } from "@/lib/character-storage";
import { characterHandwritingFamily, handwritingFontFamily } from "@/lib/handwriting";
import type { NoteWallAuthorType } from "@/lib/notewall-types";
import { readSignatureImage } from "@/lib/signature-image";

/** 手記的內文筆跡和署名都從這裡拿：日記（首頁、單本目錄、讀全文）和便籤（牆、詳情、評論）共用。 */

/** 這位作者的內文字族；使用者自己寫的、匿名的不傳 characterId，用預設筆跡 */
export function authorHandFont(characterId?: string): string {
  return characterId ? characterHandwritingFamily(characterId) : handwritingFontFamily();
}

/** 掛在一篇日記、一張評論的最外層（同時要有 data-hand），裡面的字就用這位作者的筆跡 */
export function authorHandStyle(characterId?: string): CSSProperties {
  return { "--dy-hand": authorHandFont(characterId) } as CSSProperties;
}

/** 署名：角色有簽名圖就用圖（height 是圖的高度），沒有就照旁邊的字級寫名字。
 *  名字用當時存下的落款，不換成角色現在的名字；不傳 characterId（使用者、匿名）只會是文字 */
export function AuthorSignature({ characterId, name, height }: { characterId?: string; name: string; height: number }) {
  const character = characterId ? loadCharacters().find(item => item.id === characterId) : undefined;
  if (!character || !readSignatureImage(character.signatureImage)) return <>{name}</>;
  return <CharacterSignature character={{ ...character, name }} height={height} />;
}

type NoteAuthor = { authorType?: NoteWallAuthorType; authorId: string; isAnonymous?: boolean };

/** 作者是角色才有自己的筆跡；匿名的不能從筆跡或簽名認出來。評論沒記作者種類，照 authorId 查，查不到就用預設 */
export function noteCharacterId(item: NoteAuthor): string | undefined {
  return item.authorType !== "user" && !item.isAnonymous ? item.authorId : undefined;
}

/** 喜脈、小紙條缺不少常用繁體字（妳、風、燈…），缺的字用筆跡補 */
const NOTE_FONTS: Record<string, string> = {
  huangyou: '"NoteWall Ximai"',
  shangshangqian: '"NoteWall Xiaozhitiao"',
  huiwen: '"NoteWall Huiwen"',
};

/** 給 CSS 配字級用：角色的便籤一律是筆跡，不看他選了哪種 */
export function noteFontKey(note: NoteAuthor & { font: string }): string {
  return note.authorType === "character" ? "default" : note.font;
}

/** 便籤的字型：使用者自己寫的照他選的，角色寫的一律用角色的筆跡 */
export function noteFontStyle(font: string, author?: NoteAuthor): CSSProperties {
  const hand = authorHandFont(author ? noteCharacterId(author) : undefined);
  const picked = NOTE_FONTS[author ? noteFontKey({ ...author, font }) : font];
  const fontFamily = picked ? `${picked}, ${hand}` : hand;
  return { "--nw-font-family": fontFamily, fontFamily } as CSSProperties;
}
