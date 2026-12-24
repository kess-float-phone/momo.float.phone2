// components/package/package-app.tsx — 包裹追蹤 App（只做查詢，不下單）。
// 使用者從淘寶 / 蝦皮 App 複製「物流單號」貼進來（訂單編號查不到物流），
// 以自己填的免費 Ship24 金鑰查詢（每月 10 件）；Ship24 查不到的再用
// 17TRACK 金鑰補查（新帳號一次性 200 個單號）。跨境包裹可再填一組
// 台灣最後一哩單號。所有狀態都來自官方 API 回傳，不編造事件；
// 畫面永遠標示「上次查詢」時間，不把舊快照當成即時狀態。
"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  ChevronLeft,
  ExternalLink,
  KeyRound,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import {
  createPackageId,
  isPlausibleTrackingNumber,
  latestSnapshot,
  loadPackageApiKeys,
  loadParcels,
  normalizeTrackingNumber,
  savePackageApiKeys,
  saveParcels,
  type PackageApiKeys,
  type PackageParcel,
  type PackagePlatform,
  type PackageProvider,
  type PackageTrackingSnapshot,
} from "@/lib/package-storage";
import {
  PACKAGE_PLATFORM_LABELS,
  PACKAGE_PROVIDER_LABELS,
  PACKAGE_PROVIDER_NOTES,
  PACKAGE_STATUS_LABELS,
  defaultProvider,
  providerTrackingUrl,
  trackParcel,
} from "@/lib/package-tracking";

type View = "list" | "detail" | "form" | "keys";

type FormDraft = {
  nickname: string;
  platform: PackagePlatform;
  trackingNumber: string;
  lastMileNumber: string;
  courierHint: string;
};

const EMPTY_DRAFT: FormDraft = {
  nickname: "",
  platform: "taobao",
  trackingNumber: "",
  lastMileNumber: "",
  courierHint: "",
};

function formatTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatCheckedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "時間未知";
  return d.toLocaleString("zh-TW", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function PackageApp({ onClose }: { onClose: () => void }) {
  const [parcels, setParcels] = useState<PackageParcel[]>(() => loadParcels());
  const [keys, setKeys] = useState<PackageApiKeys>(() => loadPackageApiKeys());
  const [view, setView] = useState<View>("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<FormDraft>(EMPTY_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyNumbers, setBusyNumbers] = useState<Set<string>>(new Set());
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [keyDraft, setKeyDraft] = useState<PackageApiKeys>(() => loadPackageApiKeys());
  const [showShip24Key, setShowShip24Key] = useState(false);
  const [show17Key, setShow17Key] = useState(false);
  const [keysFrom, setKeysFrom] = useState<"list" | "detail">("list");

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const activeParcels = useMemo(
    () => parcels.filter(p => !p.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [parcels],
  );
  const archivedParcels = useMemo(
    () => parcels.filter(p => p.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [parcels],
  );
  const visibleParcels = showArchived ? archivedParcels : activeParcels;
  const selected = parcels.find(p => p.id === selectedId) ?? null;
  const provider = defaultProvider(keys);

  function persist(next: PackageParcel[]) {
    setParcels(next);
    saveParcels(next);
  }

  function updateParcel(id: string, patch: Partial<PackageParcel>) {
    persist(parcels.map(p => (p.id === id ? { ...p, ...patch } : p)));
  }

  async function refreshNumber(
    parcel: PackageParcel,
    trackingNumber: string,
    useProvider: PackageProvider,
  ): Promise<boolean> {
    const apiKey = useProvider === "ship24" ? keys.ship24 : keys.track17;
    if (!apiKey.trim()) {
      setNotice(
        useProvider === "ship24"
          ? "尚未設定 Ship24 金鑰，請先到「設定金鑰」填入免費金鑰。"
          : "尚未設定 17TRACK 金鑰，請先到「設定金鑰」填入免費金鑰。",
      );
      setKeysFrom(view === "detail" ? "detail" : "list");
      setView("keys");
      return false;
    }
    setBusyNumbers(prev => new Set(prev).add(trackingNumber));
    try {
      const result = await trackParcel(useProvider, trackingNumber, apiKey);
      if (!result.ok) {
        updateParcel(parcel.id, { lastError: result.error });
        setNotice(result.error);
        return false;
      }
      const snapshot = result.snapshot;
      const next = parcels.map(p => {
        if (p.id !== parcel.id) return p;
        return {
          ...p,
          snapshots: { ...p.snapshots, [trackingNumber]: snapshot },
          lastError: undefined,
        };
      });
      persist(next);
      return true;
    } finally {
      setBusyNumbers(prev => {
        const nextSet = new Set(prev);
        nextSet.delete(trackingNumber);
        return nextSet;
      });
    }
  }

  async function refreshParcel(parcel: PackageParcel, useProvider?: PackageProvider) {
    const use = useProvider ?? provider;
    if (!use) {
      setNotice("尚未設定任何金鑰，請先到「設定金鑰」填入免費的 Ship24 金鑰。");
      setKeysFrom(view === "detail" ? "detail" : "list");
      setView("keys");
      return;
    }
    const numbers = [parcel.trackingNumber, parcel.lastMileNumber].filter(
      (n): n is string => Boolean(n),
    );
    let okCount = 0;
    for (const n of numbers) {
      // eslint-disable-next-line no-await-in-loop
      const ok = await refreshNumber(parcel, n, use);
      if (ok) okCount += 1;
    }
    if (okCount > 0) setNotice("已更新物流狀態。");
  }

  async function refreshAll() {
    if (refreshingAll) return;
    if (!provider) {
      setNotice("尚未設定任何金鑰，請先到「設定金鑰」填入免費的 Ship24 金鑰。");
      setKeysFrom("list");
      setView("keys");
      return;
    }
    setRefreshingAll(true);
    try {
      for (const parcel of activeParcels) {
        // eslint-disable-next-line no-await-in-loop
        await refreshParcel(parcel, provider);
      }
      setNotice("全部包裹已更新。");
    } finally {
      setRefreshingAll(false);
    }
  }

  function openAddForm() {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setFormError(null);
    setView("form");
  }

  function openEditForm(parcel: PackageParcel) {
    setEditingId(parcel.id);
    setDraft({
      nickname: parcel.nickname,
      platform: parcel.platform,
      trackingNumber: parcel.trackingNumber,
      lastMileNumber: parcel.lastMileNumber ?? "",
      courierHint: parcel.courierHint ?? "",
    });
    setFormError(null);
    setView("form");
  }

  function submitForm() {
    const trackingNumber = normalizeTrackingNumber(draft.trackingNumber);
    if (!isPlausibleTrackingNumber(trackingNumber)) {
      setFormError("物流單號格式不正確。請貼上淘寶 / 蝦皮 App 裡的「物流單號」（不是訂單編號）。");
      return;
    }
    const lastMileNumber = normalizeTrackingNumber(draft.lastMileNumber);
    if (lastMileNumber && !isPlausibleTrackingNumber(lastMileNumber)) {
      setFormError("第二組物流單號格式不正確，請檢查後再儲存。");
      return;
    }
    if (editingId) {
      const target = parcels.find(p => p.id === editingId);
      if (!target) return;
      // 單號改了，舊快照不再適用，清空後重新查詢
      const snapshots =
        trackingNumber === target.trackingNumber && lastMileNumber === (target.lastMileNumber ?? "")
          ? target.snapshots
          : {};
      updateParcel(editingId, {
        nickname: draft.nickname.trim(),
        platform: draft.platform,
        trackingNumber,
        lastMileNumber: lastMileNumber || undefined,
        courierHint: draft.courierHint.trim() || undefined,
        snapshots,
        lastError: undefined,
      });
      setNotice("已儲存修改。");
    } else {
      const parcel: PackageParcel = {
        id: createPackageId(),
        nickname: draft.nickname.trim(),
        platform: draft.platform,
        trackingNumber,
        lastMileNumber: lastMileNumber || undefined,
        courierHint: draft.courierHint.trim() || undefined,
        createdAt: new Date().toISOString(),
        archived: false,
        snapshots: {},
      };
      persist([parcel, ...parcels]);
      setNotice("已新增包裹，點進去按「更新狀態」即可查詢。");
    }
    setView("list");
  }

  function saveKeys() {
    const next = { ship24: keyDraft.ship24.trim(), track17: keyDraft.track17.trim() };
    setKeys(next);
    savePackageApiKeys(next);
    setNotice("金鑰已儲存在本機。");
    setView(keysFrom === "detail" && selectedId ? "detail" : "list");
  }

  function renderSnapshotLine(parcel: PackageParcel) {
    const snap = latestSnapshot(parcel);
    if (!snap) {
      return <p className="pkg-card-sub">尚未查詢到物流資訊，點進去按「更新狀態」。</p>;
    }
    return (
      <>
        <p className="pkg-card-sub">
          {snap.latestEvent
            ? snap.latestEvent.description
            : snap.status === "not_found"
              ? "官方查無此單號，請確認貼的是物流單號。"
              : "官方尚未回傳物流事件。"}
        </p>
        <p className="pkg-card-time">
          {snap.latestEvent?.time ? `${formatTime(snap.latestEvent.time)} · ` : ""}
          上次查詢：{formatCheckedAt(snap.checkedAt)}
        </p>
      </>
    );
  }

  function renderNumberBlock(parcel: PackageParcel, trackingNumber: string, label: string) {
    const snap: PackageTrackingSnapshot | null = parcel.snapshots[trackingNumber] ?? null;
    const busy = busyNumbers.has(trackingNumber);
    return (
      <section className="pkg-number-block" key={trackingNumber}>
        <div className="pkg-number-head">
          <div>
            <p className="pkg-number-label">{label}</p>
            <p className="pkg-number-value">{trackingNumber}</p>
          </div>
          <span className="pkg-status" data-status={snap?.status ?? "unknown"}>
            {PACKAGE_STATUS_LABELS[snap?.status ?? "unknown"]}
          </span>
        </div>
        {snap?.courierName ? <p className="pkg-courier">物流商：{snap.courierName}</p> : null}
        {snap ? (
          <p className="pkg-checked">上次查詢：{formatCheckedAt(snap.checkedAt)}</p>
        ) : (
          <p className="pkg-checked">尚未查詢過此單號。</p>
        )}
        <div className="pkg-number-actions">
          <button
            type="button"
            className="pkg-btn pkg-btn-primary"
            disabled={busy || !provider}
            onClick={() => void refreshNumber(parcel, trackingNumber, provider ?? "ship24")}
          >
            <RefreshCw size={14} /> {busy ? "查詢中…" : `以 ${provider ? PACKAGE_PROVIDER_LABELS[provider] : "—"} 更新`}
          </button>
          {keys.ship24.trim() && keys.track17.trim() && provider === "ship24" ? (
            <button
              type="button"
              className="pkg-btn"
              disabled={busy}
              onClick={() => void refreshNumber(parcel, trackingNumber, "17track")}
            >
              改用 17TRACK 查
            </button>
          ) : null}
          {keys.ship24.trim() && keys.track17.trim() && provider === "17track" ? (
            <button
              type="button"
              className="pkg-btn"
              disabled={busy}
              onClick={() => void refreshNumber(parcel, trackingNumber, "ship24")}
            >
              改用 Ship24 查
            </button>
          ) : null}
        </div>
        <div className="pkg-number-actions">
          <a
            className="pkg-link"
            href={providerTrackingUrl("ship24", trackingNumber)}
            target="_blank"
            rel="noreferrer"
          >
            Ship24 官網查詢 <ExternalLink size={12} />
          </a>
          <a
            className="pkg-link"
            href={providerTrackingUrl("17track", trackingNumber)}
            target="_blank"
            rel="noreferrer"
          >
            17TRACK 官網查詢 <ExternalLink size={12} />
          </a>
        </div>
        {snap && snap.events.length > 0 ? (
          <ol className="pkg-timeline motion-stack">
            {snap.events.map((ev, i) => (
              <li key={`${ev.time ?? ""}-${i}`} className="pkg-timeline-item">
                <span className="pkg-timeline-dot" />
                <div>
                  <p className="pkg-timeline-desc">{ev.description}</p>
                  <p className="pkg-timeline-meta">
                    {ev.location ? `${ev.location} · ` : ""}
                    {ev.time ? formatTime(ev.time) : "時間未提供"}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        ) : snap ? (
          <p className="pkg-empty-note">官方尚未回傳物流事件，請稍後再查詢一次。</p>
        ) : null}
      </section>
    );
  }

  const headerRight =
    view === "list" ? (
      <span className="pkg-header-actions">
        <button
          type="button"
          className="pkg-icon-btn"
          aria-label="全部更新"
          disabled={refreshingAll || activeParcels.length === 0}
          onClick={() => void refreshAll()}
        >
          <RefreshCw size={18} />
        </button>
        <button
          type="button"
          className="pkg-icon-btn"
          aria-label="設定金鑰"
          onClick={() => {
            setKeyDraft(keys);
            setKeysFrom("list");
            setView("keys");
          }}
        >
          <KeyRound size={18} />
        </button>
      </span>
    ) : undefined;

  return (
    <div className="package-app-shell">
      <PageShell
        title="包裹"
        onBack={
          view === "list"
            ? onClose
            : view === "detail"
              ? () => setView("list")
              : view === "form"
                ? () => setView(editingId ? "detail" : "list")
                : () => setView(keysFrom === "detail" && selected ? "detail" : "list")
        }
        rightAction={headerRight}
      >
        <div className="pkg-body">
          {!provider && view === "list" ? (
            <button
              type="button"
              className="pkg-key-banner"
              onClick={() => {
                setKeysFrom("list");
                setView("keys");
              }}
            >
              <KeyRound size={16} />
              <span>尚未設定查詢金鑰。免費的 Ship24 金鑰每月可查 10 件，點此設定。</span>
            </button>
          ) : null}

          {view === "list" ? (
            <>
              <div className="pkg-list-tools">
                <div className="pkg-tabs" role="tablist">
                  <button
                    type="button"
                    className="pkg-tab"
                    data-active={!showArchived ? "true" : undefined}
                    onClick={() => setShowArchived(false)}
                  >
                    進行中（{activeParcels.length}）
                  </button>
                  <button
                    type="button"
                    className="pkg-tab"
                    data-active={showArchived ? "true" : undefined}
                    onClick={() => setShowArchived(true)}
                  >
                    已封存（{archivedParcels.length}）
                  </button>
                </div>
                <button type="button" className="pkg-btn pkg-btn-primary" onClick={openAddForm}>
                  <Plus size={15} /> 新增包裹
                </button>
              </div>

              {visibleParcels.length === 0 ? (
                <div className="pkg-empty">
                  <Package size={36} />
                  <p>{showArchived ? "沒有已封存的包裹。" : "還沒有包裹。"}</p>
                  {!showArchived ? (
                    <p className="pkg-empty-note">
                      從淘寶 / 蝦皮 App 複製「物流單號」貼進來即可查詢。
                      訂單編號查不到物流，請務必貼物流單號。
                    </p>
                  ) : null}
                </div>
              ) : (
                <ul className="pkg-list motion-stack">
                  {visibleParcels.map(parcel => {
                    const snap = latestSnapshot(parcel);
                    return (
                      <li key={parcel.id}>
                        <button
                          type="button"
                          className="pkg-card"
                          onClick={() => {
                            setSelectedId(parcel.id);
                            setView("detail");
                          }}
                        >
                          <span className="pkg-card-top">
                            <strong className="pkg-card-title">
                              {parcel.nickname || `${PACKAGE_PLATFORM_LABELS[parcel.platform]}包裹`}
                            </strong>
                            <span className="pkg-status" data-status={snap?.status ?? "unknown"}>
                              {PACKAGE_STATUS_LABELS[snap?.status ?? "unknown"]}
                            </span>
                          </span>
                          <span className="pkg-card-platform">
                            {PACKAGE_PLATFORM_LABELS[parcel.platform]}
                            {parcel.courierHint ? ` · ${parcel.courierHint}` : ""}
                            {parcel.lastMileNumber ? " · 含最後一哩單號" : ""}
                          </span>
                          <span className="pkg-card-number">{parcel.trackingNumber}</span>
                          {renderSnapshotLine(parcel)}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="pkg-footnote">
                物流狀態來自 Ship24 / 17TRACK 官方 API；畫面顯示的是上次查詢的快照，
                不是即時推播。跨境包裹到台灣後的最後一哩常換一組單號，可在包裹裡加填第二組單號。
              </p>
            </>
          ) : null}

          {view === "detail" && selected ? (
            <>
              <button type="button" className="pkg-back-link" onClick={() => setView("list")}>
                <ChevronLeft size={15} /> 返回包裹列表
              </button>
              <h2 className="pkg-detail-title">
                {selected.nickname || `${PACKAGE_PLATFORM_LABELS[selected.platform]}包裹`}
              </h2>
              <p className="pkg-detail-sub">
                {PACKAGE_PLATFORM_LABELS[selected.platform]}
                {selected.courierHint ? ` · ${selected.courierHint}` : ""}
                {` · 加入於 ${formatTime(selected.createdAt)}`}
              </p>
              {selected.lastError ? <p className="pkg-error">{selected.lastError}</p> : null}
              {renderNumberBlock(selected, selected.trackingNumber, "主要物流單號")}
              {selected.lastMileNumber
                ? renderNumberBlock(selected, selected.lastMileNumber, "最後一哩單號（台灣段）")
                : null}
              <div className="pkg-detail-actions">
                <button type="button" className="pkg-btn" onClick={() => openEditForm(selected)}>
                  <Pencil size={14} /> 編輯
                </button>
                <button
                  type="button"
                  className="pkg-btn"
                  onClick={() => {
                    updateParcel(selected.id, { archived: !selected.archived });
                    setNotice(selected.archived ? "已移回進行中。" : "已封存。");
                    setView("list");
                  }}
                >
                  <Archive size={14} /> {selected.archived ? "移回進行中" : "封存"}
                </button>
                {confirmDeleteId === selected.id ? (
                  <span className="pkg-delete-confirm">
                    <button
                      type="button"
                      className="pkg-btn pkg-btn-danger"
                      onClick={() => {
                        persist(parcels.filter(p => p.id !== selected.id));
                        setConfirmDeleteId(null);
                        setSelectedId(null);
                        setView("list");
                        setNotice("已刪除包裹。");
                      }}
                    >
                      <Check size={14} /> 確定刪除
                    </button>
                    <button
                      type="button"
                      className="pkg-btn"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      <X size={14} /> 取消
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="pkg-btn pkg-btn-danger"
                    onClick={() => setConfirmDeleteId(selected.id)}
                  >
                    <Trash2 size={14} /> 刪除
                  </button>
                )}
              </div>
            </>
          ) : null}

          {view === "form" ? (
            <form
              className="pkg-form"
              onSubmit={e => {
                e.preventDefault();
                submitForm();
              }}
            >
              <h2 className="pkg-detail-title">{editingId ? "編輯包裹" : "新增包裹"}</h2>
              <label className="pkg-field">
                <span>平台</span>
                <select
                  value={draft.platform}
                  onChange={e => setDraft({ ...draft, platform: e.target.value as PackagePlatform })}
                >
                  <option value="taobao">淘寶</option>
                  <option value="shopee">蝦皮</option>
                  <option value="other">其他</option>
                </select>
              </label>
              <label className="pkg-field">
                <span>暱稱（選填，例如：冬天外套）</span>
                <input
                  type="text"
                  value={draft.nickname}
                  maxLength={40}
                  placeholder="不填就顯示平台名稱"
                  onChange={e => setDraft({ ...draft, nickname: e.target.value })}
                />
              </label>
              <label className="pkg-field">
                <span>物流單號（必填）</span>
                <input
                  type="text"
                  value={draft.trackingNumber}
                  placeholder="從淘寶 / 蝦皮 App 複製物流單號貼上"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  onChange={e => setDraft({ ...draft, trackingNumber: e.target.value })}
                />
              </label>
              <p className="pkg-hint">
                請貼「物流單號」，不是訂單編號——訂單編號查不到物流。
                淘寶在訂單詳情 → 查看物流；蝦皮在訂單詳情 → 出貨資訊裡找物流單號。
              </p>
              <label className="pkg-field">
                <span>第二組單號（選填：台灣最後一哩）</span>
                <input
                  type="text"
                  value={draft.lastMileNumber}
                  placeholder="跨境包裹到台灣後常換一組單號"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  onChange={e => setDraft({ ...draft, lastMileNumber: e.target.value })}
                />
              </label>
              <label className="pkg-field">
                <span>物流商提示（選填，例如：菜鳥、新竹物流）</span>
                <input
                  type="text"
                  value={draft.courierHint}
                  maxLength={30}
                  placeholder="只供自己辨認，不影響查詢"
                  onChange={e => setDraft({ ...draft, courierHint: e.target.value })}
                />
              </label>
              {formError ? <p className="pkg-error">{formError}</p> : null}
              <div className="pkg-form-actions">
                <button type="button" className="pkg-btn" onClick={() => setView(editingId ? "detail" : "list")}>
                  取消
                </button>
                <button type="submit" className="pkg-btn pkg-btn-primary">
                  儲存
                </button>
              </div>
            </form>
          ) : null}

          {view === "keys" ? (
            <div className="pkg-keys">
              <h2 className="pkg-detail-title">設定查詢金鑰</h2>
              <p className="pkg-keys-intro">
                包裹查詢要靠第三方物流聚合商，沒有免費的淘寶 / 蝦皮官方查詢介面。
                金鑰由你自己申請、填在這裡（BYOK），只存在這支手機本機，
                查詢時才隨本次請求傳給官方 API，不會另外儲存或上傳。
              </p>

              <section className="pkg-key-block">
                <h3>Ship24（建議優先使用）</h3>
                <p className="pkg-hint">{PACKAGE_PROVIDER_NOTES.ship24}</p>
                <p className="pkg-hint">
                  申請方式：到 Ship24 官網註冊免費帳號，在 API Keys 頁複製金鑰。
                </p>
                <a
                  className="pkg-link"
                  href="https://dashboard.ship24.com/integrations/api-keys"
                  target="_blank"
                  rel="noreferrer"
                >
                  到 Ship24 申請免費金鑰 <ExternalLink size={12} />
                </a>
                <label className="pkg-field">
                  <span>Ship24 API 金鑰</span>
                  <span className="pkg-key-input-row">
                    <input
                      type={showShip24Key ? "text" : "password"}
                      value={keyDraft.ship24}
                      placeholder="貼上 Ship24 金鑰"
                      autoCapitalize="off"
                      autoCorrect="off"
                      onChange={e => setKeyDraft({ ...keyDraft, ship24: e.target.value })}
                    />
                    <button
                      type="button"
                      className="pkg-btn"
                      onClick={() => setShowShip24Key(v => !v)}
                    >
                      {showShip24Key ? "隱藏" : "顯示"}
                    </button>
                  </span>
                </label>
              </section>

              <section className="pkg-key-block">
                <h3>17TRACK（備用）</h3>
                <p className="pkg-hint">{PACKAGE_PROVIDER_NOTES["17track"]}</p>
                <p className="pkg-hint">
                  申請方式：到 17TRACK API 官網註冊，在設定頁複製 Security Key（17token）。
                  額度有限，請留給 Ship24 查不到的包裹。
                </p>
                <a
                  className="pkg-link"
                  href="https://api.17track.net"
                  target="_blank"
                  rel="noreferrer"
                >
                  到 17TRACK API 官網 <ExternalLink size={12} />
                </a>
                <label className="pkg-field">
                  <span>17TRACK 金鑰（17token）</span>
                  <span className="pkg-key-input-row">
                    <input
                      type={show17Key ? "text" : "password"}
                      value={keyDraft.track17}
                      placeholder="貼上 17TRACK 金鑰"
                      autoCapitalize="off"
                      autoCorrect="off"
                      onChange={e => setKeyDraft({ ...keyDraft, track17: e.target.value })}
                    />
                    <button type="button" className="pkg-btn" onClick={() => setShow17Key(v => !v)}>
                      {show17Key ? "隱藏" : "顯示"}
                    </button>
                  </span>
                </label>
              </section>

              <p className="pkg-hint">
                台灣超商（7-ELEVEN、全家）、中華郵政、新竹物流等沒有免費公開查詢介面，
                且有驗證機制無法直接抓取，一律走上面兩個聚合商查詢，不做爬蟲。
              </p>
              <div className="pkg-form-actions">
                <button type="button" className="pkg-btn" onClick={() => setView("list")}>
                  取消
                </button>
                <button type="button" className="pkg-btn pkg-btn-primary" onClick={saveKeys}>
                  儲存金鑰
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </PageShell>
      {notice ? <div className="pkg-notice" role="status">{notice}</div> : null}
    </div>
  );
}
