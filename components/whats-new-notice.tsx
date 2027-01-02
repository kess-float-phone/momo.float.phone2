"use client";

// 更新後第一次打開：回到桌面、手上沒別的事時，跳一次「這次更新了什麼」。
import { useEffect, useState } from "react";
import { ContentDialog } from "@/components/ui/modal";
import { NewsList } from "@/components/settings/whats-new-page";
import { highlights, markNewsSeen, unseenNews } from "@/lib/whats-new";

const SETTLE = 800;

/** idle：停在桌面，沒開 App、小聊天窗、來電，也沒在編輯 */
export function WhatsNewNotice({ idle }: { idle: boolean }) {
  // 掛上時就看一次：第一次安裝的人在這裡記成看過
  const [news] = useState(() => highlights(unseenNews()));
  const [stage, setStage] = useState<"wait" | "open" | "done">(news.lines.length ? "wait" : "done");

  useEffect(() => {
    if (!idle || stage !== "wait") return;
    let timer = 0;
    // 桌面上已經有別的視窗，等它關掉
    const look = () => { if (document.querySelector(".modal-overlay")) timer = window.setTimeout(look, SETTLE); else setStage("open"); };
    timer = window.setTimeout(look, SETTLE);
    return () => window.clearTimeout(timer);
  }, [idle, stage]);

  if (stage !== "open" || !idle) return null;
  const close = () => { markNewsSeen(); setStage("done"); };
  return (
    <ContentDialog
      title="這次更新了什麼"
      cancelLabel="看全部"
      confirmLabel="知道了"
      onConfirm={close}
      onDismiss={close}
      onCancel={() => { close(); window.dispatchEvent(new CustomEvent("mascot-navigate", { detail: { app: "settings", mode: "whatsNew" } })); }}
    >
      <div className="float-update-news">
        <NewsList lines={news.lines} />
        {news.rest > 0 && <p className="menu-desc float-news-rest">還有 {news.rest} 項</p>}
      </div>
    </ContentDialog>
  );
}
