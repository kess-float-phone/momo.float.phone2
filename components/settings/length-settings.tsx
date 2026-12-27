"use client";

import { useState } from "react";
import { CharLimitInput } from "@/components/ui/char-limit-input";
import { LENGTH_APPS, loadLengthLimits, saveLengthLimit, type LengthApp, type LengthLimit } from "@/lib/length-limits";

/** 設定 › 生成字數：九個 App 的最低／最高字數放同一頁。留空就照原本的。 */
export function LengthSettings() {
  const [limits, setLimits] = useState(loadLengthLimits);
  const update = (app: LengthApp, patch: LengthLimit) => {
    saveLengthLimit(app, { ...limits[app], ...patch });
    setLimits(loadLengthLimits());
  };
  return (
    <div className="length-settings">
      <p className="menu-group-desc mx-2">留空就照原本的字數（淡色數字）。可填 50–10000。</p>
      <div className="menu-group settings-paper">
        {LENGTH_APPS.map(app => (
          <div key={app.id} className="length-row" role="group" aria-label={app.label}>
            <span className="length-copy">
              <span className="menu-label">{app.label}</span>
              <span className="menu-desc">{app.scope}</span>
            </span>
            <CharLimitInput optional label="最低" value={limits[app.id]?.minChars} placeholder={app.min ?? "不限"} onCommit={minChars => update(app.id, { minChars })} />
            <CharLimitInput optional label="最高" value={limits[app.id]?.maxChars} placeholder={app.max ?? "不限"} onCommit={maxChars => update(app.id, { maxChars })} />
          </div>
        ))}
      </div>
      <p className="menu-group-desc mx-2">劇情的字數每個角色分開，在「劇情 › 設定」裡改。</p>
    </div>
  );
}
