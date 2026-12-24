"use client";

import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";

import { loadCharacters } from "@/lib/character-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { loadApiConfigs } from "@/lib/settings-storage";

const NOTICE_KEY = "offline_push_revamp_notice_2026_08_v1";

export function OfflinePushRevampAnnouncement() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (kvGet(NOTICE_KEY) === "acknowledged") return;
    // 全新的手機沒用過舊的離線推送，不用看這則
    if (loadCharacters().length === 0 && loadApiConfigs().length === 0) {
      kvSet(NOTICE_KEY, "acknowledged");
      return;
    }
    const timer = window.setTimeout(() => setOpen(true), 420);
    return () => window.clearTimeout(timer);
  }, []);

  if (!open) return null;

  const acknowledge = () => {
    kvSet(NOTICE_KEY, "acknowledged");
    setOpen(false);
  };

  return (
    <div className="modal-overlay" data-ui="modal">
      <section
        className="modal-dialog offline-push-revamp-notice"
        data-ui="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="offline-push-revamp-title"
        aria-describedby="offline-push-revamp-description"
      >
        <div className="offline-push-revamp-icon" aria-hidden="true">
          <BellRing size={23} strokeWidth={1.8} />
        </div>
        <div className="modal-header">
          <h2 className="modal-title" id="offline-push-revamp-title">離線推送服務調整通知</h2>
        </div>
        <div className="modal-body" id="offline-push-revamp-description">
          <p>
            近期離線推送與定時訊息產生的伺服器呼叫量大幅增長，已經超出本站共享雲服務額度，可能造成離線回覆延遲或定時訊息無法按時送達。
          </p>
          <p>
            為恢復穩定並避免共享額度再次耗盡，離線推送正在改為支援部署到你自己的 Supabase。普通線上聊天和本地資料不受影響。
          </p>
        </div>
        <div className="modal-footer offline-push-revamp-actions">
          <button type="button" className="ui-btn ui-btn-primary" onClick={acknowledge} autoFocus>
            我知道了
          </button>
        </div>
      </section>
    </div>
  );
}
