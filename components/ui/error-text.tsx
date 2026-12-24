"use client";

import { settingsPageForMessage } from "@/lib/provider-error-text";
import { mascotNavigate } from "@/lib/mascot-events";
import { STALE_BUILD_NOTICE } from "@/lib/stale-build";

/** 錯誤說明；句子提到「API 設定」或「API 套用規則」時，後面接一顆「去設定」直接過去。 */
export function ErrorText({ text }: { text: string }) {
  const page = settingsPageForMessage(text);
  return (
    <>
      {text}
      {text === STALE_BUILD_NOTICE && (
        <button
          type="button"
          className="error-settings-link"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); window.location.reload(); }}
        >
          重新整理
        </button>
      )}
      {page && (
        <button
          type="button"
          className="error-settings-link"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); mascotNavigate("settings", page); }}
        >
          去設定
        </button>
      )}
    </>
  );
}
