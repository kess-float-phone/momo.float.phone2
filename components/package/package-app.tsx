// components/package/package-app.tsx — 包裹追蹤 App（只做查詢，不下單）。
// 使用者從淘寶 / 蝦皮 App 複製「物流單號」貼進來（訂單編號查不到物流），
// 以自己填的免費 Ship24 金鑰查詢（每月 10 件）；Ship24 查不到的再用
// 17TRACK 金鑰補查（新帳號一次性 200 個單號）。跨境包裹可再填一組
// 台灣最後一哩單號。所有狀態都來自官方 API 回傳，不編造事件；
// 畫面永遠標示「上次查詢」時間，不把舊快照當成即時狀態。
"use client";

import { useEffect, useId, useMemo, useReducer, useState } from "react";
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  PackageCheck,
  PackageSearch,
  ScanBarcode,
  Store,
  TriangleAlert,
  Truck,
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
  PARCELS_CHANGED_EVENT,
  createPackageId,
  isFullyDelivered,
  isPlausibleTrackingNumber,
  latestSnapshot,
  loadPackageApiKeys,
  loadParcels,
  normalizeTrackingNumber,
  patchParcel,
  savePackageApiKeys,
  saveParcels,
  type PackageApiKeys,
  type PackageParcel,
  type PackagePlatform,
  type PackageProvider,
  type PackageStatus,
  type PackageTrackingSnapshot,
} from "@/lib/package-storage";
import { isGenerationRunning, runGenerationOnce, subscribeGenerationRuns } from "@/lib/generation-runs";
import {
  PACKAGE_PLATFORM_LABELS,
  PACKAGE_PROVIDER_LABELS,
  PACKAGE_PROVIDER_NOTES,
  PACKAGE_STATUS_LABELS,
  defaultProvider,
  providerTrackingUrl,
  trackParcel,
} from "@/lib/package-tracking";

/** 查詢放在畫面外面跑：離開再回來還看得到「查詢中」，同一個單號不會同時查兩次（額度有限）。 */
const numberRunKey = (trackingNumber: string) => `package:${trackingNumber}`;
const REFRESH_ALL_KEY = "package:*";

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

/** 快照只決定目前階段。自取與宅配共用第三格，異常或未知時不推測進度。 */
function ParcelProgress({ status }: { status: PackageStatus }) {
  const steps: PackageStatus[] = ["pending", "in_transit", status === "pickup" ? "pickup" : "out_for_delivery", "delivered"];
  const current = steps.indexOf(status);
  if (current < 0) return null;
  return (
    <span className="pkg-progress" aria-hidden="true">
      {steps.map((step, index) => (
        <span key={step} data-step={index === current ? "current" : index < current ? "past" : "next"}>
          <span className="pkg-stop" />
          {index === 2 && current !== 2 ? "待收件" : PACKAGE_STATUS_LABELS[step]}
        </span>
      ))}
    </span>
  );
}

function ParcelStamp({ status }: { status: PackageStatus }) {
  const Symbol = {
    pending: Package, in_transit: Truck, out_for_delivery: Truck,
    pickup: Store, delivered: PackageCheck, unknown: PackageSearch,
    exception: TriangleAlert, expired: Clock3, not_found: PackageSearch,
  }[status];
  return <span className="pkg-stamp" aria-hidden><Symbol size={25} /></span>;
}

function ParcelSky() {
  const id = useId();
  return (
    <svg className="pkg-sky" viewBox="0 0 190 128" fill="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0.85" y2="1">
          <stop stopColor="var(--ui-sky)" />
          <stop offset="1" stopColor="var(--ui-iris)" />
        </linearGradient>
      </defs>
      <circle cx="106" cy="66" r="55" fill={`url(#${id})`} opacity=".2" />
      <path d="M10 86c1-7 7-12 15-11a16 16 0 0 1 31 2q10-1 12 9zm112-27q3-9 12-8a15 15 0 0 1 29-3q14-2 17 11z"
        fill="var(--ui-light)" opacity=".47" />
      <path d="M16 55c-5-22 39-39 57-8s-39 22-19-7c13-20 72-4 91-20"
        stroke="var(--c-icon-active)" strokeDasharray="2 4" strokeLinecap="round" opacity=".75" />
      <path d="m142 18 29-9-11 24-5-10-13-5Z" fill="var(--ui-light)" />
      <path d="m155 23 16-14-20 12v9z" fill="var(--ui-sky)" />
      <ellipse cx="102" cy="113" rx="44" ry="6" fill="var(--ui-iris)" opacity=".18" />
      <g transform="rotate(-9 102 72)" strokeLinejoin="round">
        <path d="m63 51 40-19 40 19v44l-40 19-40-19Z" fill={`url(#${id})`} />
        <path d="m63 51 40-19 40 19-40 20Z" fill="var(--ui-light)" opacity=".55" />
        <path d="m103 71 40-20v44l-40 19Z" fill="var(--ui-depth)" opacity=".17" />
        <path d="m78 44 10-5 40 19v16l-5-1-5 6V63Z" fill="var(--ui-light)" opacity=".86" />
        <path d="m63 51 40 20 40-20m-40 20v43" stroke="var(--ui-light)" opacity=".6" />
        <path d="m70 72 21 10v15L70 87Z" fill="var(--ui-light)" opacity=".87" />
        <path d="m75 78 12 6m-12-2 7 3" stroke="var(--ui-sky)" strokeWidth="1.8" strokeLinecap="round" />
      </g>
      <path d="M43 91q1 7 7 8-6 1-7 8-1-7-7-8 6-1 7-8zm122-22q1 9 8 10-7 1-8 10-1-9-8-10 7-1 8-10Z"
        fill="var(--ui-iris)" />
    </svg>
  );
}

/** 確認區出現時捲到看得見 */
function scrollConfirmIntoView(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "center" });
}

export function PackageApp({ onClose }: { onClose: () => void }) {
  const [parcels, setParcels] = useState<PackageParcel[]>(() => loadParcels());
  const [keys, setKeys] = useState<PackageApiKeys>(() => loadPackageApiKeys());
  const [view, setView] = useState<View>("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<FormDraft>(EMPTY_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const refreshingAll = isGenerationRunning(REFRESH_ALL_KEY);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "pickup" | "delivered" | "archived">("all");
  const [keyDraft, setKeyDraft] = useState<PackageApiKeys>(() => loadPackageApiKeys());
  const [showShip24Key, setShowShip24Key] = useState(false);
  const [show17Key, setShow17Key] = useState(false);
  const [keysFrom, setKeysFrom] = useState<"list" | "detail">("list");

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // 查詢中的狀態與查完的結果都在畫面外面；離開再回來、或查到一半又改了別的，都以存檔為準
  useEffect(() => {
    const reload = () => setParcels(loadParcels());
    const unsubscribe = subscribeGenerationRuns(redraw);
    window.addEventListener(PARCELS_CHANGED_EVENT, reload);
    reload();
    return () => {
      unsubscribe();
      window.removeEventListener(PARCELS_CHANGED_EVENT, reload);
    };
  }, []);

  const activeParcels = useMemo(
    () => parcels.filter(p => !p.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [parcels],
  );
  const archivedParcels = useMemo(
    () => parcels.filter(p => p.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [parcels],
  );
  const summary = useMemo(() => {
    const pickup: PackageParcel[] = [];
    const delivered: PackageParcel[] = [];
    let moving = 0;
    for (const parcel of activeParcels) {
      const status = latestSnapshot(parcel)?.status;
      if (status === "pickup") pickup.push(parcel);
      if (status === "delivered") delivered.push(parcel);
      if (status === "in_transit" || status === "out_for_delivery") moving++;
    }
    return { pickup, delivered, moving };
  }, [activeParcels]);
  const visibleParcels = filter === "archived" ? archivedParcels : filter === "all" ? activeParcels : summary[filter];
  const filters = [
    ["all", "全部", activeParcels.length],
    ["pickup", "待取件", summary.pickup.length],
    ["delivered", "已完成", summary.delivered.length],
    ["archived", "已封存", archivedParcels.length],
  ] as const;
  const selected = parcels.find(p => p.id === selectedId) ?? null;
  const provider = defaultProvider(keys);

  function persist(next: PackageParcel[]) {
    setParcels(next);
    saveParcels(next);
  }

  function updateParcel(id: string, patch: Partial<PackageParcel>) {
    setParcels(patchParcel(id, p => ({ ...p, ...patch })));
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
    if (isGenerationRunning(numberRunKey(trackingNumber))) return false;
    try {
      const result = await runGenerationOnce(numberRunKey(trackingNumber), () => trackParcel(useProvider, trackingNumber, apiKey));
      if (!result.ok) {
        updateParcel(parcel.id, { lastError: result.error });
        setNotice(result.error);
        return false;
      }
      const snapshot = result.snapshot;
      patchParcel(parcel.id, p => ({
        ...p,
        // 查到一半單號被改掉：這份快照不屬於新的單號
        snapshots: p.trackingNumber === trackingNumber || p.lastMileNumber === trackingNumber
          ? { ...p.snapshots, [trackingNumber]: snapshot }
          : p.snapshots,
        lastError: undefined,
      }));
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "查詢失敗，請稍後再試。");
      return false;
    }
  }

  /** 回傳這個包裹有沒有哪個單號沒更新到 */
  async function refreshParcel(parcel: PackageParcel, useProvider?: PackageProvider): Promise<boolean> {
    const use = useProvider ?? provider;
    if (!use) {
      setNotice("尚未設定任何金鑰，請先到「設定金鑰」填入免費的 Ship24 金鑰。");
      setKeysFrom(view === "detail" ? "detail" : "list");
      setView("keys");
      return false;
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
    // 有一個沒查到時，讓失敗原因留在畫面上
    if (okCount === numbers.length) setNotice("已更新物流狀態。");
    return okCount === numbers.length;
  }

  async function refreshAll() {
    if (refreshingAll) return;
    if (!provider) {
      setNotice("尚未設定任何金鑰，請先到「設定金鑰」填入免費的 Ship24 金鑰。");
      setKeysFrom("list");
      setView("keys");
      return;
    }
    // 已送達的不會再變，跳過省查詢額度；要重查可以點進去單獨更新
    const targets = activeParcels.filter((parcel) => !isFullyDelivered(parcel));
    if (targets.length === 0) {
      setNotice("包裹都已送達，不用再查。要重查可以點進去單獨更新。");
      return;
    }
    const skipped = activeParcels.length - targets.length;
    let failed = 0;
    try {
      await runGenerationOnce(REFRESH_ALL_KEY, async () => {
        for (const parcel of targets) {
          // eslint-disable-next-line no-await-in-loop
          if (!(await refreshParcel(parcel, provider))) failed += 1;
        }
      });
      setNotice(
        (failed === 0 ? `${targets.length} 個包裹已更新。` : `${targets.length - failed} 個已更新，${failed} 個沒更新到，點進去看原因。`)
        + (skipped > 0 ? `已送達的 ${skipped} 個跳過。` : ""),
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "更新失敗，請稍後再試。");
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
      setFilter("all");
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

  function renderSnapshotLine(snap: PackageTrackingSnapshot | null) {
    if (!snap) {
      return <span className="pkg-card-sub">尚無物流資訊，點進包裹即可查詢。</span>;
    }
    return (
      <>
        <span className="pkg-card-sub">
          {snap.latestEvent?.time && <time>{formatTime(snap.latestEvent.time)}</time>}
          {snap.latestEvent?.description || (snap.status === "not_found"
            ? "查無此單號，請確認貼的是物流單號。"
            : "官方尚未回傳物流事件。")}
        </span>
        <span className="pkg-card-time">
          <Clock3 size={12} aria-hidden /> 上次查詢 {formatCheckedAt(snap.checkedAt)}
        </span>
      </>
    );
  }

  function renderNumberBlock(parcel: PackageParcel, trackingNumber: string, label: string) {
    const snap: PackageTrackingSnapshot | null = parcel.snapshots[trackingNumber] ?? null;
    const busy = isGenerationRunning(numberRunKey(trackingNumber));
    return (
      <section className="pkg-number-block" key={trackingNumber} data-status={snap?.status}>
        <ParcelProgress status={snap?.status ?? "unknown"} />
        <div className="pkg-number-head">
          <div>
            <p className="pkg-number-label"><ScanBarcode size={16} />{label}</p>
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
          {provider ? (
            <button
              type="button"
              className="pkg-btn pkg-btn-primary"
              disabled={busy}
              onClick={() => void refreshNumber(parcel, trackingNumber, provider)}
            >
              <RefreshCw size={16} className={busy ? "pkg-spin" : undefined} /> {busy ? "查詢中…" : `以 ${PACKAGE_PROVIDER_LABELS[provider]} 更新`}
            </button>
          ) : (
            <button
              type="button"
              className="pkg-btn pkg-btn-primary"
              onClick={() => {
                setKeysFrom("detail");
                setView("keys");
              }}
            >
              <KeyRound size={16} /> 先設定查詢金鑰
            </button>
          )}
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
          <ol className="pkg-timeline motion-stack" aria-label="物流紀錄">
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
          <RefreshCw size={19} className={refreshingAll ? "pkg-spin" : undefined} />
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
          <KeyRound size={19} />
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
        <div className="pkg-body" key={view}>
          {view === "list" && (
            <div className="pkg-hero">
              <ParcelSky />
              <h2>我的包裹</h2>
              <p><span>配送中 {summary.moving} 件</span><span>待取件 {summary.pickup.length} 件</span></p>
              <button type="button" className="pkg-btn pkg-btn-primary" onClick={openAddForm}>
                <Plus size={17} /> 新增包裹
              </button>
            </div>
          )}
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
              <span>設定查詢金鑰<small>Ship24 免費版每月可查 10 件</small></span>
              <ChevronRight size={16} />
            </button>
          ) : null}

          {view === "list" ? (
            <>
              <div className="pkg-list-tools">
                <div className="pkg-tabs" role="group" aria-label="篩選包裹">
                  {filters.map(([key, label, count]) => (
                    <button key={key} type="button" className="pkg-tab" aria-pressed={filter === key}
                      data-active={filter === key ? "true" : undefined} onClick={() => setFilter(key)}>
                      {label} <span>{count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {visibleParcels.length === 0 ? (
                <div className="pkg-empty" role="status">
                  <PackageSearch size={38} />
                  <p>{{
                    all: "還沒有包裹",
                    pickup: "目前沒有待取件的包裹",
                    delivered: "目前沒有已完成的包裹",
                    archived: "沒有已封存的包裹",
                  }[filter]}</p>
                  {filter === "all" ? (
                    <p className="pkg-empty-note">從淘寶或蝦皮複製物流單號，再點「新增包裹」。訂單編號無法用來查詢物流。</p>
                  ) : (
                    <button type="button" className="pkg-btn" onClick={() => setFilter("all")}>查看全部</button>
                  )}
                </div>
              ) : (
                <ul className="pkg-list motion-stack">
                  {visibleParcels.map(parcel => {
                    const snap = latestSnapshot(parcel);
                    const status = snap?.status ?? "unknown";
                    return (
                      <li key={parcel.id}>
                        <button
                          type="button"
                          className="pkg-card"
                          data-status={status}
                          onClick={() => {
                            setSelectedId(parcel.id);
                            setView("detail");
                          }}
                        >
                          <span className="pkg-card-top">
                            <ParcelStamp status={status} />
                            <span className="pkg-caption">
                              <strong className="pkg-card-title">
                                {parcel.nickname || `${PACKAGE_PLATFORM_LABELS[parcel.platform]}包裹`}
                              </strong>
                              <span className="pkg-card-platform">
                                {PACKAGE_PLATFORM_LABELS[parcel.platform]}
                                {parcel.courierHint ? ` · ${parcel.courierHint}` : ""}
                                {parcel.lastMileNumber ? " · 含最後一哩單號" : ""}
                              </span>
                            </span>
                            <span className="pkg-status" data-status={status}>{PACKAGE_STATUS_LABELS[status]}</span>
                            <ChevronRight size={16} aria-hidden />
                          </span>
                          <ParcelProgress status={status} />
                          <span className="pkg-ticket">
                            <span className="pkg-card-number"><ScanBarcode size={16} />{parcel.trackingNumber}</span>
                            {renderSnapshotLine(snap)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="pkg-footnote">
                畫面顯示上次向 Ship24 或 17TRACK 查詢的結果。跨境包裹抵台後若換了單號，可以在「編輯」加填第二組。
              </p>
            </>
          ) : null}

          {view === "detail" && selected ? (
            <>
              <button type="button" className="pkg-back-link" onClick={() => setView("list")}>
                <ChevronLeft size={15} /> 返回包裹列表
              </button>
              <div className="pkg-heading" data-status={latestSnapshot(selected)?.status}>
                <ParcelStamp status={latestSnapshot(selected)?.status ?? "unknown"} />
                <div>
                  <h2 className="pkg-detail-title">
                    {selected.nickname || `${PACKAGE_PLATFORM_LABELS[selected.platform]}包裹`}
                  </h2>
                  <p className="pkg-detail-sub">
                    {PACKAGE_PLATFORM_LABELS[selected.platform]}
                    {selected.courierHint ? ` · ${selected.courierHint}` : ""}
                    {` · 加入於 ${formatTime(selected.createdAt)}`}
                  </p>
                </div>
              </div>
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
                  <span className="pkg-delete-confirm" ref={scrollConfirmIntoView}>
                    <strong>刪除後無法復原，確定要刪除此包裹？</strong>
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
              <section className="pkg-group">
                <h3><Package size={17} />包裹資料</h3>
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
                  <span>暱稱（選填）</span>
                  <input
                    type="text"
                    value={draft.nickname}
                    maxLength={40}
                    placeholder="不填就顯示平台名稱"
                    onChange={e => setDraft({ ...draft, nickname: e.target.value })}
                  />
                </label>
              </section>
              <section className="pkg-group">
                <h3><ScanBarcode size={17} />物流資訊</h3>
                <label className="pkg-field">
                  <span>物流單號（必填）</span>
                  <input
                    type="text"
                    value={draft.trackingNumber}
                    placeholder="貼上物流單號"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    onChange={e => setDraft({ ...draft, trackingNumber: e.target.value })}
                  />
                </label>
                <p className="pkg-hint">
                  訂單編號無法查詢。請開啟訂單詳情，在淘寶的「查看物流」或蝦皮的「出貨資訊」複製單號。
                </p>
                <label className="pkg-field">
                  <span>台灣最後一哩單號（選填）</span>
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
                  <span>物流商提示（選填）</span>
                  <input
                    type="text"
                    value={draft.courierHint}
                    maxLength={30}
                    placeholder="只供自己辨認，不影響查詢"
                    onChange={e => setDraft({ ...draft, courierHint: e.target.value })}
                  />
                </label>
              </section>
              {formError ? <p role="alert" className="pkg-error">{formError}</p> : null}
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
                自行申請一組金鑰即可開始查詢。金鑰只存在這支手機上，查詢時才會隨請求送往對應的物流服務。
              </p>

              <section className="pkg-key-block">
                <h3><KeyRound size={17} />Ship24（建議優先使用）</h3>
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
                <h3><KeyRound size={17} />17TRACK（備用）</h3>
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
