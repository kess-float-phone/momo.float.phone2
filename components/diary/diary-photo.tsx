"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, ImagePlus, Sparkles, UserRound } from "lucide-react";

import type { DiaryEntry } from "@/lib/diary-entry-types";
import { isDiaryImageReady, resetDiaryPhoto, uploadDiaryPhoto, generateDiaryPhoto, useDiaryPhotoJob, useDiaryPhotoSrc } from "@/lib/diary-photo";
import { mascotNavigate } from "@/lib/mascot-events";
import { describeAssetSaveError } from "@/lib/theme-storage";

/** 迴紋針夾著的照片：照片在最下面，相紙挖空的地方露出來，迴紋針在最上面。大小和角度跟著素材走 */
export function DiaryPhoto({ entry, avatar, onOpen }: { entry: DiaryEntry; avatar: string; onOpen: (anchor: DOMRect) => void }) {
  const src = useDiaryPhotoSrc(entry, avatar);
  const busy = useDiaryPhotoJob(entry.id)?.status === "generating";
  return (
    <button
      type="button"
      className="diary-photo"
      aria-label={busy ? "照片生成中" : "這篇的照片，點一下可以換"}
      aria-haspopup="dialog"
      onClick={event => { event.stopPropagation(); onOpen(event.currentTarget.getBoundingClientRect()); }}
    >
      <span className="diary-photo-pic">
        {src ? <img key={src.length > 200 ? src.slice(-80) : src} src={src} alt="" draggable={false} /> : null}
        {busy ? <em>生成中</em> : null}
      </span>
      <i className="diary-photo-frame" />
      <i className="diary-photo-clip" />
    </button>
  );
}

/** 點照片開的小選單，貼在照片下面 */
export function DiaryPhotoMenu({ entry, anchor, onClose, onNotice }: {
  entry: DiaryEntry;
  anchor: DOMRect;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const [askSettings, setAskSettings] = useState(false);
  const [saving, setSaving] = useState(false);
  const job = useDiaryPhotoJob(entry.id);
  const generating = job?.status === "generating";
  const locked = generating || saving;

  useEffect(() => {
    const host = boxRef.current?.parentElement?.getBoundingClientRect();
    if (!host) return;
    const scale = host.width / (boxRef.current?.parentElement?.offsetWidth || host.width);
    setPlace({
      top: Math.min((anchor.bottom - host.top) / scale - 4, host.height / scale - 330),
      right: Math.max(12, (host.right - anchor.right) / scale),
    });
  }, [anchor]);

  const pick = async (file: File | undefined) => {
    if (!file || saving) return;
    setSaving(true);
    try {
      await uploadDiaryPhoto(entry.id, file);
      onClose();
    } catch (error) {
      onNotice(describeAssetSaveError(error));
      setSaving(false);
    }
  };

  const generate = () => {
    if (!isDiaryImageReady(entry.characterId)) { setAskSettings(true); return; }
    onClose();
    onNotice("開始生成照片，可以先去別的地方");
    void generateDiaryPhoto(entry).then(error => onNotice(error ? `照片沒有生成：${error}。原本的照片還在` : "照片夾好了"));
  };

  return (
    <div className="nw-modal-backdrop diary-photo-backdrop" role="dialog" aria-modal="true" aria-label="這篇的照片" onClick={onClose}>
      <div ref={boxRef} className="diary-photo-menu" style={place} onClick={event => event.stopPropagation()}>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void pick(file); }} />
        <button type="button" disabled={locked} onClick={() => fileRef.current?.click()}>
          <ImagePlus size={19} strokeWidth={1.2} aria-hidden="true" />
          <span>自己放<small>{saving ? "正在存照片" : "從相簿選一張"}</small></span>
          {entry.photo?.source === "upload" ? <Check size={16} strokeWidth={1.4} aria-label="目前使用" /> : null}
        </button>
        <button type="button" disabled={locked} onClick={generate}>
          <Sparkles size={19} strokeWidth={1.2} aria-hidden="true" />
          <span>生成<small>{generating ? "生成中，好了會自動換上" : "照這篇畫一張，用一次生圖 API"}</small></span>
          {entry.photo?.source === "generated" ? <Check size={16} strokeWidth={1.4} aria-label="目前使用" /> : null}
        </button>
        <button type="button" data-current={entry.photo ? undefined : ""} disabled={locked || !entry.photo} onClick={() => { resetDiaryPhoto(entry.id); onClose(); }}>
          <UserRound size={19} strokeWidth={1.2} aria-hidden="true" />
          <span>{entry.photo ? "換回角色頭像" : "角色頭像"}</span>
          {entry.photo ? null : <Check size={16} strokeWidth={1.4} aria-label="目前使用" />}
        </button>
        {askSettings ? (
          <p role="status">還沒設定生圖。到「設定」的「影像生成 API」填好並開啟，再回來按生成。
            <button type="button" onClick={() => mascotNavigate("settings", "imageGeneration")}>去設定</button>
          </p>
        ) : job?.status === "failed" ? <p role="status">上次沒有生成：{job.error}</p> : null}
      </div>
    </div>
  );
}
