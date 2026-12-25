"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { CHARACTERS_UPDATED_EVENT, loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { resolveHandwriting, handwritingFontFamily } from "@/lib/handwriting";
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
};

function subscribe(onChange: () => void) {
  window.addEventListener(CHARACTERS_UPDATED_EVENT, onChange);
  return () => window.removeEventListener(CHARACTERS_UPDATED_EVENT, onChange);
}

/** 角色署名：有簽名圖用圖（去背的跟著文字顏色），沒有就用他的筆跡寫名字。 */
export function CharacterSignature({ characterId, character, name, height = 34, className = "" }: Props) {
  const stored = useSyncExternalStore(
    subscribe,
    () => (characterId ? loadCharacters().find(item => item.id === characterId) : undefined),
    () => undefined,
  );
  const signer = character ?? stored;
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
        role="img"
        aria-label={label}
        style={{ ...style, WebkitMaskImage: `url("${image}")`, maskImage: `url("${image}")` }}
      />
    );
  }
  return <HandwrittenName key={label} text={label} handwriting={signer?.handwriting} className={className} style={box} />;
}

/** 字型分片到了才現身，不會先閃一下別的字體；拿不到字型也只等一下就照樣顯示。 */
function HandwrittenName({ text, handwriting, className, style }: { text: string; handwriting?: string; className: string; style: CSSProperties }) {
  const font = `24px ${resolveHandwriting(handwriting).family}`;
  const [ready, setReady] = useState(() => typeof document === "undefined" || !document.fonts || document.fonts.check(font, text));
  useEffect(() => {
    if (ready) return;
    const show = () => setReady(true);
    const timer = window.setTimeout(show, 2500);
    document.fonts.load(font, text).then(show, show);
    return () => window.clearTimeout(timer);
  }, [ready, font, text]);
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
