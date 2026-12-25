"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { CHARACTERS_UPDATED_EVENT, loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { HAND_FONTS_UPDATED_EVENT } from "@/lib/hand-fonts";
import { ensureHandwriting, handwritingFontFamily, isHandwritingReady, resolveHandwriting } from "@/lib/handwriting";
import { isSignatureMask, readSignatureImage, signatureAspect } from "@/lib/signature-image";

type Signer = Pick<Character, "name" | "signatureImage" | "handwriting">;

type Props = {
  /** 給 id 會跟著角色資料更新；給 character 就用傳進來的（例：編輯中的預覽） */
  characterId?: string;
  character?: Signer | null;
  /** 角色已經不在時寫這個名字 */
  name?: string;
  /** 高度（px，會乘字級）。寬度照圖或名字，最寬到外框 */
  height?: number;
  className?: string;
  /** 去背簽名的墨色。original（預設）：照原圖，藍筆紅筆都不變；
   *  text：改用當下文字色，深色底才看得到；auto：白天照原圖，深色模式用文字色（紙會跟著變深的頁面） */
  tone?: "original" | "text" | "auto";
};

function subscribe(onChange: () => void) {
  window.addEventListener(CHARACTERS_UPDATED_EVENT, onChange);
  return () => window.removeEventListener(CHARACTERS_UPDATED_EVENT, onChange);
}

function subscribeHands(onChange: () => void) {
  window.addEventListener(HAND_FONTS_UPDATED_EVENT, onChange);
  return () => window.removeEventListener(HAND_FONTS_UPDATED_EVENT, onChange);
}

/** 角色署名：有簽名圖用圖，沒有就用他的筆跡寫名字。只改顯示，存的圖不動。 */
export function CharacterSignature({ characterId, character, name, height = 34, className = "", tone = "original" }: Props) {
  const stored = useSyncExternalStore(
    subscribe,
    () => (characterId ? loadCharacters().find(item => item.id === characterId) : undefined),
    () => undefined,
  );
  const signer = character ?? stored;
  // 匯入的字型被移除時，當場換回預設筆跡
  const handId = useSyncExternalStore(subscribeHands, () => resolveHandwriting(signer?.handwriting).id, () => undefined);
  const label = signer?.name || name || "";
  const image = readSignatureImage(signer?.signatureImage);
  const box = { "--signature-height": `${height}px` } as CSSProperties;

  if (image) {
    const style: CSSProperties = { ...box, aspectRatio: String(signatureAspect(image) ?? 3) };
    if (!isSignatureMask(image)) return <img className={`char-signature ${className}`} data-kind="photo" src={image} alt={label} style={style} />;
    return (
      <span
        className={`char-signature ${className}`}
        data-kind="ink"
        data-tone={tone}
        role="img"
        aria-label={label}
        style={{ ...style, "--signature-image": `url("${image}")` } as CSSProperties}
      />
    );
  }
  return <HandwrittenName key={`${handId} ${label}`} text={label} handwriting={handId} className={className} style={box} />;
}

/** 字型分片到了才現身，不會先閃一下別的字體；拿不到字型也只等一下就照樣顯示。 */
function HandwrittenName({ text, handwriting, className, style }: { text: string; handwriting?: string; className: string; style: CSSProperties }) {
  const font = `24px ${resolveHandwriting(handwriting).family}`;
  const [ready, setReady] = useState(() => typeof document === "undefined" || !document.fonts || (isHandwritingReady(handwriting) && document.fonts.check(font, text)));
  useEffect(() => {
    if (ready) return;
    const show = () => setReady(true);
    const timer = window.setTimeout(show, 2500);
    ensureHandwriting(handwriting).then(() => document.fonts.load(font, text)).then(show, show);
    return () => window.clearTimeout(timer);
  }, [ready, font, text, handwriting]);
  return (
    <span
      className={`char-signature ${className}`}
      data-kind="name"
      style={{ ...style, fontFamily: handwritingFontFamily(handwriting), opacity: ready ? undefined : 0 }}
    >
      {text}
    </span>
  );
}
