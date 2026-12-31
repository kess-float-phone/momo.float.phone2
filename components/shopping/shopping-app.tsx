"use client";

import { firstChar } from "@/lib/first-char";
import type { CSSProperties } from "react";
import "@/styles/shopping.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ClipboardList,
  CreditCard,
  Heart,
  HeartHandshake,
  Home,
  Minus,
  MoreHorizontal,
  Plus,
  Search,
  ShoppingCart,
  Settings2,
  Trash2,
  Truck,
  WalletCards,
  X,
  type LucideIcon,
} from "lucide-react";
import { LineIcon } from "@/components/ui/feedback";

import { CheckPhoneBilingualText, normalizeCheckPhoneText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { BlackMarketApp } from "@/components/shopping/black-market-app";
import { buildShoppingArtIndex, findShoppingArt, shoppingArtCrop, type ShoppingArt } from "@/components/shopping/shopping-art";
import { ConfirmDialog } from "@/components/ui";
import { PageShell } from "@/components/ui/page-shell";
import { displayShoppingAmount, displayShoppingPrice, shoppingQuantityOf, shoppingTotal, unpayableItemNote } from "@/lib/shopping-price-display";
import { SHOPPING_CURRENCY_PATTERN } from "@/lib/shopping-currency";
import { splitBilingualText } from "@/lib/bilingual-text";
import { loadCharacters } from "@/lib/character-storage";
import { isCharacterGone } from "@/lib/gone";
import { visibleCharacters } from "@/lib/character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import type { Character } from "@/lib/character-types";
import { createOrGetSession, pushChatMessage } from "@/lib/chat-storage";
import {
  DEFAULT_SHOPPING_REFRESH_PROMPT,
  DEFAULT_SHOPPING_SEARCH_PROMPT,
  generateShoppingCatalog,
  generateShoppingSearchResults,
  SHOPPING_RECOMMENDATION_CATEGORIES,
} from "@/lib/shopping-engine";
import {
  buildShoppingPaymentRequestItems,
  createShoppingPaymentRequestId,
  formatShoppingPaymentAmountForHistory,
  formatShoppingPaymentRequestItems,
  type ShoppingPaymentStatus,
} from "@/lib/shopping-payment-request";
import { createDefaultShoppingState, loadShoppingState, saveShoppingState, SHOPPING_STATE_UPDATED_EVENT } from "@/lib/shopping-storage";
import type { ShoppingCartItem, ShoppingCategory, ShoppingOrder, ShoppingProduct, ShoppingShippingEvent, ShoppingState } from "@/lib/shopping-types";
import {
  getWalletBalance,
  loadWalletState,
  PAY_SHORT_HELP,
  payErrorHelp,
  payWithWalletAccount,
  WALLET_BALANCE_ACCOUNT_ID,
  WALLET_UPDATED_EVENT,
} from "@/lib/wallet-storage";
import type { WalletState } from "@/lib/wallet-types";

type ShoppingAppProps = {
  onClose: (isBusy?: boolean) => void;
  visible?: boolean;
  onIdle?: () => void;
  onBusyChange?: (isBusy: boolean) => void;
};

type ShoppingTabId = "home" | "orders" | "cart" | "account";
type ShoppingSectionSearchTabId = Exclude<ShoppingTabId, "home">;

type ShoppingProductDetail = ShoppingProduct & {
  quantityLabel?: string;
  detailLabel?: string;
};

type ShoppingTranslationPreview = {
  original: string;
  translated: string;
};

type ShoppingPromptTab = "refresh" | "search";
type ShoppingSettingsTab = "prompts" | "shipping";

type ShoppingPromptDrafts = {
  refreshPrompt: string;
  searchPrompt: string;
  /** 正在清空重打時是空的 */
  deliveryMinMinutes: number | "";
  deliveryMaxMinutes: number | "";
};

type ShoppingCartFeedback = {
  id: number;
};

type ResolvedShoppingShipping = {
  statusLabel: string;
  currentStage?: ShoppingShippingEvent["status"];
  timeline: ShoppingShippingEvent[];
};

const DEFAULT_DELIVERY_MIN_MINUTES = 60;
const DEFAULT_DELIVERY_MAX_MINUTES = 180;

const SHOPPING_TABS: Array<{ id: ShoppingTabId; label: string; icon: LucideIcon }> = [
  { id: "home", label: "首頁", icon: Home },
  { id: "orders", label: "訂單", icon: ClipboardList },
  { id: "cart", label: "購物車", icon: ShoppingCart },
  { id: "account", label: "收藏", icon: Heart },
];

const SHOPPING_SECTION_SEARCH_PLACEHOLDERS: Record<ShoppingSectionSearchTabId, string> = {
  orders: "搜尋訂單",
  cart: "搜尋購物車",
  account: "搜尋收藏",
};

function isShoppingSectionSearchTab(tab: ShoppingTabId): tab is ShoppingSectionSearchTabId {
  return tab !== "home";
}

function formatShoppingAmount(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  return `¥${Number.isInteger(safeAmount) ? safeAmount : safeAmount.toFixed(2).replace(/\.00$/, "")}`;
}

function formatShoppingDateTime(date: Date): string {
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getWalletCardDisplayNumber(value: string): string {
  const tail = value.replace(/\D/g, "").slice(-4);
  return tail ? `尾號 ${tail}` : value;
}

function getStableShoppingHash(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function normalizeDeliveryMinutes(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(10080, Math.max(1, Math.round(value)));
}

function normalizeShoppingSearchValue(value: string): string {
  return normalizeCheckPhoneText(value).trim().toLowerCase();
}

function isBlackMarketSearchTrigger(value: string): boolean {
  return normalizeShoppingSearchValue(value).replace(/\s+/g, " ") === "black market";
}

function shoppingFieldsMatchSearch(fields: Array<string | undefined>, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  return fields
    .map(field => normalizeShoppingSearchValue(field ?? ""))
    .join(" ")
    .includes(normalizedQuery);
}

function productMatchesSearch(
  item: ShoppingProduct | ShoppingCartItem | ShoppingOrder["items"][number],
  normalizedQuery: string,
): boolean {
  return shoppingFieldsMatchSearch([
    item.title,
    item.merchantLabel,
    item.priceLabel,
    item.subtitle,
    item.detail,
    item.previewIcon,
    "tagLabel" in item ? item.tagLabel : undefined,
    "quantityLabel" in item ? item.quantityLabel : undefined,
  ], normalizedQuery);
}

function orderMatchesSearch(order: ShoppingOrder, normalizedQuery: string, nowMs: number): boolean {
  const shipping = resolveOrderShipping(order, nowMs);
  return shoppingFieldsMatchSearch([
    order.id,
    order.statusLabel,
    shipping.statusLabel,
    order.timeLabel,
    order.totalLabel,
    order.merchantLabel,
    order.summary,
    order.note,
    order.paymentCardLabel,
    order.paidAt,
    // 還沒走到的那幾步不算：搜「已到貨」不該找到還在路上的
    ...shipping.timeline.flatMap(event => [new Date(event.timestamp).getTime() <= nowMs ? event.label : "", event.timeLabel]),
    ...order.items.flatMap(item => [
      item.title,
      item.merchantLabel,
      item.priceLabel,
      item.quantityLabel,
      item.subtitle,
      item.detail,
      item.previewIcon,
    ]),
  ], normalizedQuery);
}

function normalizeDeliverySettings(settings: Pick<ShoppingState["settings"], "deliveryMinMinutes" | "deliveryMaxMinutes">) {
  const min = normalizeDeliveryMinutes(settings.deliveryMinMinutes, DEFAULT_DELIVERY_MIN_MINUTES);
  const max = normalizeDeliveryMinutes(settings.deliveryMaxMinutes, DEFAULT_DELIVERY_MAX_MINUTES);
  return {
    deliveryMinMinutes: Math.min(min, max),
    deliveryMaxMinutes: Math.max(min, max),
  };
}

function pickShoppingDurationMinutes(orderId: string, minMinutes: number, maxMinutes: number): number {
  const range = Math.max(0, maxMinutes - minMinutes);
  if (range === 0) return minMinutes;
  return minMinutes + (getStableShoppingHash(`${orderId}:delivery`) % (range + 1));
}

function addShoppingMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

function buildShippingTimeline(orderId: string, orderedAt: Date, settings: ShoppingState["settings"]): ShoppingShippingEvent[] {
  const deliverySettings = normalizeDeliverySettings(settings);
  const totalMinutes = pickShoppingDurationMinutes(
    orderId,
    deliverySettings.deliveryMinMinutes,
    deliverySettings.deliveryMaxMinutes,
  );
  const shippedOffset = Math.max(1, Math.floor(totalMinutes * 0.18));
  const deliveringOffset = Math.max(shippedOffset, Math.floor(totalMinutes * 0.55));
  const timeline = [
    { status: "ordered" as const, label: "已下單", date: orderedAt },
    { status: "shipped" as const, label: "已發貨", date: addShoppingMinutes(orderedAt, Math.min(shippedOffset, totalMinutes)) },
    { status: "delivering" as const, label: "配送中", date: addShoppingMinutes(orderedAt, Math.min(deliveringOffset, totalMinutes)) },
    { status: "delivered" as const, label: "已到貨", date: addShoppingMinutes(orderedAt, totalMinutes) },
  ];
  return timeline.map(event => ({
    status: event.status,
    label: event.label,
    timeLabel: formatShoppingDateTime(event.date),
    timestamp: event.date.toISOString(),
  }));
}

function resolveOrderShipping(order: ShoppingOrder, nowMs: number): ResolvedShoppingShipping {
  const timeline = Array.isArray(order.shippingTimeline) ? order.shippingTimeline : [];
  if (timeline.length === 0) {
    return { statusLabel: order.statusLabel, timeline: [] };
  }
  const reached = timeline
    .filter(event => !Number.isNaN(new Date(event.timestamp).getTime()) && new Date(event.timestamp).getTime() <= nowMs)
    .slice(-1)[0];
  if (!reached || reached.status === "ordered") {
    return { statusLabel: "待發貨", currentStage: "ordered", timeline };
  }
  return {
    statusLabel: reached.label,
    currentStage: reached.status,
    timeline,
  };
}

function getShoppingRating(product: ShoppingProductDetail): string {
  const seed = `${product.title}:${product.merchantLabel}:${product.priceLabel}`;
  return (4.5 + (getStableShoppingHash(seed) % 6) / 10).toFixed(1);
}

function cartQuantityLabel(quantity: number): string {
  return `× ${Math.max(0, Math.round(quantity))}`;
}

function toProductDetail(
  item: ShoppingProduct | ShoppingCartItem | ShoppingOrder["items"][number],
  defaults?: { tagLabel?: string; quantityLabel?: string; detailLabel?: string },
): ShoppingProductDetail {
  return {
    id: item.id,
    title: item.title,
    merchantLabel: item.merchantLabel,
    priceLabel: item.priceLabel,
    tagLabel: "tagLabel" in item ? item.tagLabel : defaults?.tagLabel ?? "商品",
    subtitle: item.subtitle,
    detail: item.detail,
    previewIcon: item.previewIcon,
    tone: item.tone,
    quantityLabel: "quantityLabel" in item ? item.quantityLabel : defaults?.quantityLabel,
    detailLabel: defaults?.detailLabel ?? "商品說明",
  };
}

function baseProduct(product: ShoppingProductDetail | ShoppingProduct): ShoppingProduct {
  return {
    id: product.id,
    title: product.title,
    merchantLabel: product.merchantLabel,
    priceLabel: product.priceLabel,
    tagLabel: product.tagLabel,
    subtitle: product.subtitle,
    detail: product.detail,
    previewIcon: product.previewIcon,
    tone: product.tone,
  };
}

function mergeShoppingProducts(...groups: ShoppingProduct[][]): ShoppingProduct[] {
  const seen = new Set<string>();
  const merged: ShoppingProduct[] = [];

  for (const product of groups.flat()) {
    const key = product.id || `${product.title}|${product.merchantLabel}|${product.priceLabel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(product);
  }

  return merged;
}

function productAsCartItem(product: ShoppingProductDetail | ShoppingProduct, quantity = 1): ShoppingCartItem {
  return {
    ...baseProduct(product),
    tagLabel: "購物車",
    quantityLabel: cartQuantityLabel(quantity),
  };
}

/** 買了幾件：同一款買三件算三件 */
function pieceCount(items: readonly { quantityLabel?: string }[]): number {
  return items.reduce((sum, item) => sum + shoppingQuantityOf(item.quantityLabel), 0);
}

function buildOrderFromCart(
  cartItems: ShoppingCartItem[],
  totalLabel: string,
  settings: ShoppingState["settings"],
  options: {
    statusLabel?: string;
    note?: string;
    skipShipping?: boolean;
    paymentStatus?: ShoppingPaymentStatus;
    paymentRequestId?: string;
    payerCharacterId?: string;
    payerCharacterName?: string;
    paymentRequestedAt?: string;
  } = {},
): ShoppingOrder {
  const now = new Date();
  const id = `shop_order_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`;
  const summaryTitles = cartItems.slice(0, 3).map(item => normalizeCheckPhoneText(item.title));
  const summary = summaryTitles.join("、") + (cartItems.length > 3 ? ` 等 ${cartItems.length} 件商品` : "");
  const merchantLabel = cartItems.length === 1 ? cartItems[0]?.merchantLabel ?? "SHOP" : `${cartItems.length} 件商品`;
  return {
    id,
    statusLabel: options.statusLabel ?? "待發貨",
    timeLabel: formatShoppingDateTime(now),
    totalLabel,
    merchantLabel,
    summary,
    note: options.note ?? `已結算購物車中的 ${pieceCount(cartItems)} 件商品。`,
    shippingTimeline: options.skipShipping ? [] : buildShippingTimeline(id, now, settings),
    paymentStatus: options.paymentStatus,
    paymentRequestId: options.paymentRequestId,
    payerCharacterId: options.payerCharacterId,
    payerCharacterName: options.payerCharacterName,
    paymentRequestedAt: options.paymentRequestedAt,
    items: cartItems.map((item, index) => ({
      id: `${id}_item_${index + 1}`,
      title: item.title,
      merchantLabel: item.merchantLabel,
      priceLabel: item.priceLabel,
      quantityLabel: item.quantityLabel,
      subtitle: item.subtitle,
      detail: item.detail,
      previewIcon: item.previewIcon,
      tone: item.tone,
    })),
  };
}

// 已經浮現過的商品牆
const seenWalls = new Set<string>();
// 看過的圖留一份參照，切換頁籤重新掛載時直接顯示，不會先閃一下空底
const keptPhotos = new Map<string, HTMLImageElement>();

function keepPhoto(src: string) {
  if (keptPhotos.has(src)) return;
  const image = new Image();
  image.src = src;
  keptPhotos.set(src, image);
}

/** 商品沒有自己的照片，用分類情境圖；同一張圖靠裁切位置做變化。 */
function ShopPhoto({ art, eager }: { art: ShoppingArt; eager?: boolean }) {
  const crop = shoppingArtCrop(art);
  const focus = `${crop.x}% ${crop.y}%`;
  const src = `/art/shopping/${art.key}.webp`;
  return (
    <span className="shop-study" aria-hidden="true">
      <span data-flip={crop.flip}>
        <img
          src={src}
          ref={node => { if (node?.complete && node.naturalWidth) node.dataset.ready = ""; }}
          onLoad={event => { event.currentTarget.dataset.ready = ""; keepPhoto(src); }}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          style={{ objectPosition: focus, transformOrigin: focus, transform: crop.zoom === 1 ? undefined : `scale(${crop.zoom})` }}
        />
      </span>
    </span>
  );
}

function ShopRefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" style={{ strokeWidth: 1.15 }} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={spinning ? "cp-spin" : ""}>
      <path d="M19.500 13.700A8.700 8.700 0 1 1 18.500 7M18.700 3.400V7.200H14.600" />
    </svg>
  );
}

function ShopTabIcon({ id, active, icon: Icon }: { id: ShoppingTabId; active: boolean; icon: LucideIcon }) {
  if (id === "home" && active) {
    return (
      <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M10.7 2.7a2 2 0 0 1 2.600 0l7.600 6.500a2 2 0 0 1 .7 1.500V20a1.600 1.600 0 0 1-1.600 1.600h-4.800V15a1.200 1.200 0 0 0-1.200-1.200h-4A1.200 1.200 0 0 0 8.800 15v6.600H4A1.600 1.600 0 0 1 2.400 20v-9.300a2 2 0 0 1 .7-1.500z" />
      </svg>
    );
  }
  if (id === "orders") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? 1.4 : 1.22} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="8.300" y="2" width="7.400" height="4.200" rx="1.200" /><path d="M15.700 4H18.600a2.300 2.300 0 0 1 2.300 2.300v13a2.300 2.300 0 0 1-2.300 2.300H5.400a2.300 2.300 0 0 1-2.300-2.300v-13A2.300 2.300 0 0 1 5.400 4H8.300M8 10.800h8M8 15.300h5" />
      </svg>
    );
  }
  if (id === "cart") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={active ? 1.4 : 1.22} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M1.500 2.600h2.400a.8.8 0 0 1 .8.6l2.800 12.600a.9.9 0 0 0 .9.7h11.500a.9.9 0 0 0 .9-.7l1.800-8.100a.7.7 0 0 0-.7-.9H5.500" /><circle cx="8.700" cy="20.200" r="1.500" /><circle cx="18.900" cy="20.200" r="1.500" />
      </svg>
    );
  }
  return <Icon size={20} strokeWidth={active ? 1.4 : 1.22} fill={active && id === "account" ? "currentColor" : "none"} />;
}

function ShopSheet({ title, label = title, centered, onClose, children }: {
  title: string;
  label?: string;
  centered?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="cp-shopping-translation-overlay" data-centered={centered} role="presentation" onClick={onClose}>
      <div className="cp-shopping-translation-sheet" role="dialog" aria-modal="true" aria-label={label} onClick={event => event.stopPropagation()}>
        <div className="shop-sheet-head">
          <h2>{title}</h2>
          <button type="button" className="shop-icon-btn" aria-label="關閉" onClick={onClose}><X size={18} strokeWidth={1.4} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** 「全部」把各分類輪流排，牆上才不會連續好幾件同一類。只影響顯示順序。 */
function interleaveCategories(categories: ShoppingCategory[]): ShoppingProduct[] {
  const longest = Math.max(0, ...categories.map(category => category.items.length));
  return Array.from({ length: longest }, (_, index) => categories.flatMap(category => category.items[index] ?? [])).flat();
}

function priceInItemsCurrency(total: string, items: readonly { priceLabel: string }[]) {
  const currencies = new Set(items.map(item => (
    displayShoppingPrice(item.priceLabel).match(SHOPPING_CURRENCY_PATTERN)?.[0]?.replace(/\s/g, "")
  )).filter(Boolean));
  if (currencies.size > 1) return total.replace(/^NT\$/, "") + "（多幣別，未換算）";
  const [currency] = currencies;
  return currency ? total.replace(/^NT\$/, () => currency) : total;
}

// 從原商品位置變換到目標位置，實際按鈕從第一幀就可以使用。
function positionArtwork(node: HTMLElement, box: DOMRect, target: DOMRect, kind: "open" | "cart") {
  const dx = box.left + box.width / 2 - target.left - target.width / 2;
  const dy = box.top + box.height / 2 - target.top - target.height / 2;
  node.style.setProperty("--item-x", dx + "px");
  node.style.setProperty("--item-y", dy + "px");
  node.style.setProperty("--item-scale", String(box.width / Math.max(1, target.width)));
  node.dataset.move = kind;
}

export function ShoppingApp({ onClose, visible = true, onIdle, onBusyChange }: ShoppingAppProps) {
  const [state, setState] = useState<ShoppingState>(() => createDefaultShoppingState());
  const [loaded, setLoaded] = useState(false);
  const [loadingTask, setLoadingTask] = useState<"refresh" | "search" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [selectedTab, setSelectedTab] = useState<ShoppingTabId>("home");
  const [selectedProduct, setSelectedProduct] = useState<ShoppingProductDetail | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [translationPreview, setTranslationPreview] = useState<ShoppingTranslationPreview | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [leaveSettingsOpen, setLeaveSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<ShoppingSettingsTab>("prompts");
  const [expandedPrompts, setExpandedPrompts] = useState<Set<ShoppingPromptTab>>(new Set());
  const [promptDrafts, setPromptDrafts] = useState<ShoppingPromptDrafts>({
    refreshPrompt: DEFAULT_SHOPPING_REFRESH_PROMPT,
    searchPrompt: DEFAULT_SHOPPING_SEARCH_PROMPT,
    deliveryMinMinutes: DEFAULT_DELIVERY_MIN_MINUTES,
    deliveryMaxMinutes: DEFAULT_DELIVERY_MAX_MINUTES,
  });
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [searchInput, setSearchInput] = useState("");
  const [sectionSearchInputs, setSectionSearchInputs] = useState<Record<ShoppingSectionSearchTabId, string>>({
    orders: "",
    cart: "",
    account: "",
  });
  const [selectedCategoryId, setSelectedCategoryId] = useState("all");
  const [recentlyAddedProductId, setRecentlyAddedProductId] = useState<string | null>(null);
  const [savedPulseId, setSavedPulseId] = useState<string | null>(null);
  const [cartFeedback, setCartFeedback] = useState<ShoppingCartFeedback | null>(null);
  const [confirmRefreshOpen, setConfirmRefreshOpen] = useState(false);
  const [confirmCheckoutOpen, setConfirmCheckoutOpen] = useState(false);
  const [paymentRequestOpen, setPaymentRequestOpen] = useState(false);
  const [paymentRequestTargets, setPaymentRequestTargets] = useState<Character[]>([]);
  const [selectedPaymentRequestTargetId, setSelectedPaymentRequestTargetId] = useState("");
  const [paymentRequestError, setPaymentRequestError] = useState<string | null>(null);
  const [confirmCartDeleteItemId, setConfirmCartDeleteItemId] = useState<string | null>(null);
  const [walletState, setWalletState] = useState<WalletState>(() => loadWalletState());
  const [selectedPaymentSourceId, setSelectedPaymentSourceId] = useState<string>(WALLET_BALANCE_ACCOUNT_ID);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [blackMarketOpen, setBlackMarketOpen] = useState(false);
  const [blackMarketTransition, setBlackMarketTransition] = useState(false);
  const cartFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cartPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blackMarketTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shoppingScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollRestoreFrameRef = useRef<number | null>(null);
  const wasVisibleRef = useRef(visible);
  /** 清空過幾次：等的時候清空了，晚到的商品就不寫回來 */
  const clearedRef = useRef(0);

  useEffect(() => {
    const loadedState = loadShoppingState();
    setState(loadedState);
    setPromptDrafts({
      refreshPrompt: loadedState.settings.refreshPrompt,
      searchPrompt: loadedState.settings.searchPrompt,
      deliveryMinMinutes: loadedState.settings.deliveryMinMinutes,
      deliveryMaxMinutes: loadedState.settings.deliveryMaxMinutes,
    });
    setSearchInput("");
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!savedPulseId) return;
    const timer = setTimeout(() => setSavedPulseId(null), 400);
    return () => clearTimeout(timer);
  }, [savedPulseId]);

  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setSearchInput("");
    }
    wasVisibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    const handleShoppingStateUpdated = () => {
      setState(loadShoppingState());
    };
    window.addEventListener(SHOPPING_STATE_UPDATED_EVENT, handleShoppingStateUpdated);
    return () => window.removeEventListener(SHOPPING_STATE_UPDATED_EVENT, handleShoppingStateUpdated);
  }, []);

  useEffect(() => () => {
    if (cartFeedbackTimerRef.current) {
      clearTimeout(cartFeedbackTimerRef.current);
    }
    if (cartPulseTimerRef.current) {
      clearTimeout(cartPulseTimerRef.current);
    }
    if (blackMarketTransitionTimerRef.current) {
      clearTimeout(blackMarketTransitionTimerRef.current);
    }
    if (scrollRestoreFrameRef.current !== null) {
      window.cancelAnimationFrame(scrollRestoreFrameRef.current);
    }
  }, []);

  useEffect(() => {
    const syncWallet = () => {
      const next = loadWalletState();
      setWalletState(next);
      setSelectedPaymentSourceId(current => current === WALLET_BALANCE_ACCOUNT_ID || next.cards.some(card => card.id === current)
        ? current
        : WALLET_BALANCE_ACCOUNT_ID);
    };
    syncWallet();
    window.addEventListener(WALLET_UPDATED_EVENT, syncWallet);
    return () => window.removeEventListener(WALLET_UPDATED_EVENT, syncWallet);
  }, []);

  useEffect(() => {
    if (state.orders.length === 0) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [state.orders.length]);

  function persist(updater: (current: ShoppingState) => ShoppingState) {
    setState(current => saveShoppingState(updater(current)));
  }

  const activeOrder = useMemo(
    () => state.orders.find(order => order.id === selectedOrderId) ?? null,
    [selectedOrderId, state.orders],
  );

  const cartTotals = useMemo(() => {
    const orderAmount = shoppingTotal(state.cartItems);
    return { orderAmount, totalPayment: orderAmount };
  }, [state.cartItems]);
  const selectedPaymentSource = useMemo(
    () => selectedPaymentSourceId === WALLET_BALANCE_ACCOUNT_ID
      ? {
          id: WALLET_BALANCE_ACCOUNT_ID,
          title: "餘額支付",
          balance: getWalletBalance(walletState),
          description: "紅包、轉帳也預設使用餘額",
        }
      : (() => {
          const card = walletState.cards.find(item => item.id === selectedPaymentSourceId) ?? walletState.cards[0];
          return card
            ? {
                id: card.id,
                title: card.title,
                balance: card.balance,
                description: `${getWalletCardDisplayNumber(card.maskedNumber)} · 銀行卡`,
              }
            : null;
        })(),
    [selectedPaymentSourceId, walletState],
  );
  const selectedPaymentSourceCanPay = Boolean(selectedPaymentSource && selectedPaymentSource.balance >= cartTotals.totalPayment);

  const savedIds = useMemo(() => new Set(state.savedItems.map(item => item.id)), [state.savedItems]);
  const cartIds = useMemo(() => new Set(state.cartItems.map(item => item.id)), [state.cartItems]);
  const loading = loadingTask !== null;
  const loadingLabel = loadingTask === "search" ? "正在搜尋新物品" : "正在重新整理商品";
  const catalogCategories: ShoppingCategory[] = state.catalog.categories.length > 0
    ? state.catalog.categories
    : state.catalog.recommendations.length > 0
      ? [{ id: "featured", title: "精選推薦", subtitle: "為你推薦", items: state.catalog.recommendations }]
      : [];
  const normalizedHomeSearchQuery = normalizeShoppingSearchValue(searchInput);
  const pickedCategories = selectedCategoryId === "all"
    ? catalogCategories
    : catalogCategories.filter(category => category.id === selectedCategoryId || category.title === selectedCategoryId);
  // 搜尋框裡有字：每一類都照那幾個字篩
  const visibleCatalogCategories = normalizedHomeSearchQuery
    ? pickedCategories.map(category => ({ ...category, items: category.items.filter(item => productMatchesSearch(item, normalizedHomeSearchQuery)) }))
    : pickedCategories;
  const nothingMatchesHere = Boolean(normalizedHomeSearchQuery) && pickedCategories.some(category => category.items.length > 0);
  const searchResultProducts = state.searchResult?.items ?? [];
  const allCatalogProducts = mergeShoppingProducts(searchResultProducts, interleaveCategories(catalogCategories));
  const artIndex = useMemo(
    () => buildShoppingArtIndex(state.catalog.categories, mergeShoppingProducts(
      interleaveCategories(state.catalog.categories), state.catalog.recommendations, state.searchResult?.items ?? [],
    )),
    [state.catalog, state.searchResult],
  );
  const artOf = (product: Parameters<typeof findShoppingArt>[1]) => findShoppingArt(artIndex, product);
  const filteredAllCatalogProducts = normalizedHomeSearchQuery
    ? allCatalogProducts.filter(item => productMatchesSearch(item, normalizedHomeSearchQuery))
    : allCatalogProducts;
  const hasSearchResults = Boolean(state.searchResult?.items.length);
  const hasVisibleSearchResults = selectedCategoryId === "search" && hasSearchResults;
  const hasVisibleHomeProducts = selectedCategoryId === "all"
    ? filteredAllCatalogProducts.length > 0
    : visibleCatalogCategories.some(category => category.items.length > 0);
  const hasVisibleHomeContent = hasVisibleSearchResults || hasVisibleHomeProducts;
  const selectedCategoryLabel = selectedCategoryId === "all"
    ? "全部"
    : selectedCategoryId === "search"
      ? `搜尋：${state.searchResult?.query ?? ""}`
      : SHOPPING_RECOMMENDATION_CATEGORIES.find(category => category.id === selectedCategoryId)?.title ?? "該分類";
  const emptyHomeTitle = selectedCategoryId === "all"
    ? normalizedHomeSearchQuery
      ? `沒有「${searchInput.trim()}」相關的商品`
      : "還沒有商品"
    : selectedCategoryId === "search"
      ? `沒有「${state.searchResult?.query ?? searchInput.trim()}」相關商品`
      : nothingMatchesHere
        ? `${selectedCategoryLabel}裡沒有「${searchInput.trim()}」相關的商品`
        : `還沒有${selectedCategoryLabel}商品`;
  const emptyHomeHint = selectedCategoryId === "search"
    ? "可換個關鍵詞搜尋，或點重新整理生成分類推薦"
    : selectedCategoryId === "all"
      ? normalizedHomeSearchQuery
        ? "可點選搜尋新物品生成相關商品，或換個關鍵詞"
        : "可搜尋商品，或點重新整理生成分類推薦"
      : nothingMatchesHere
        ? "可切回全部，或換個關鍵詞"
        : "可切回全部，或點重新整理生成分類推薦";
  const activeOrderShipping = activeOrder ? resolveOrderShipping(activeOrder, nowTick) : null;
  const normalizedCartSearchQuery = normalizeShoppingSearchValue(sectionSearchInputs.cart);
  const normalizedOrderSearchQuery = normalizeShoppingSearchValue(sectionSearchInputs.orders);
  const normalizedSavedSearchQuery = normalizeShoppingSearchValue(sectionSearchInputs.account);
  const filteredCartItems = useMemo(
    () => state.cartItems.filter(item => productMatchesSearch(item, normalizedCartSearchQuery)),
    [normalizedCartSearchQuery, state.cartItems],
  );
  const filteredOrders = useMemo(
    () => state.orders.filter(order => orderMatchesSearch(order, normalizedOrderSearchQuery, nowTick)),
    [normalizedOrderSearchQuery, nowTick, state.orders],
  );
  const filteredSavedItems = useMemo(
    () => state.savedItems.filter(item => productMatchesSearch(item, normalizedSavedSearchQuery)),
    [normalizedSavedSearchQuery, state.savedItems],
  );

  useEffect(() => {
    onBusyChange?.(loading);
    if (!visible && !loading) {
      onIdle?.();
    }
  }, [loading, visible, onBusyChange, onIdle]);

  function resetShoppingScroll() {
    const scrollEl = shoppingScrollRef.current;
    if (!scrollEl) return;
    if (scrollRestoreFrameRef.current !== null) {
      window.cancelAnimationFrame(scrollRestoreFrameRef.current);
      scrollRestoreFrameRef.current = null;
    }
    scrollEl.style.overflowY = "hidden";
    scrollEl.scrollTop = 0;
    scrollRestoreFrameRef.current = window.requestAnimationFrame(() => {
      scrollRestoreFrameRef.current = null;
      scrollEl.style.removeProperty("overflow-y");
    });
  }

  useLayoutEffect(() => {
    resetShoppingScroll();
  }, [selectedTab, selectedCategoryId]);

  function selectShoppingTab(tabId: ShoppingTabId) {
    resetShoppingScroll();
    setTranslationPreview(null);
    setSelectedTab(tabId);
  }

  const viewRef = useRef("");
  viewRef.current = [selectedTab, selectedCategoryId, selectedOrderId, selectedProduct?.id].join("|");

  async function handleRefresh() {
    if (loading) return;
    setLoadingTask("refresh");
    setError(null);
    setDebugRawOutput(null);
    const cleared = clearedRef.current, view = viewRef.current;
    const result = await generateShoppingCatalog(state.settings.refreshPrompt);
    if (cleared !== clearedRef.current) {
      setLoadingTask(null);
      return;
    }
    if (result.catalog) {
      persist(current => ({
        ...current,
        catalog: result.catalog!,
        generatedAt: new Date().toISOString(),
      }));
      // 等的時候她去看訂單、商品：不關掉她正在看的
      if (viewRef.current === view) {
        setSelectedProduct(null);
        setSelectedOrderId(null);
        setTranslationPreview(null);
      }
    }
    setError(result.error ?? null);
    setDebugRawOutput(result.rawOutput ?? null);
    setLoadingTask(null);
    setLoaded(true);
  }

  function enterBlackMarketFromSearch() {
    if (blackMarketTransition) return;
    if (blackMarketTransitionTimerRef.current) {
      clearTimeout(blackMarketTransitionTimerRef.current);
    }
    setBlackMarketTransition(true);
    setSelectedCategoryId("all");
    setSelectedProduct(null);
    setSelectedOrderId(null);
    setTranslationPreview(null);
    setError(null);
    setDebugRawOutput(null);
    blackMarketTransitionTimerRef.current = setTimeout(() => {
      setSearchInput("");
      setBlackMarketTransition(false);
      setBlackMarketOpen(true);
      blackMarketTransitionTimerRef.current = null;
    }, 920);
  }

  async function handleSearch(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const query = searchInput.trim();
    if (!query || loading || blackMarketTransition) return;
    if (isBlackMarketSearchTrigger(query)) {
      enterBlackMarketFromSearch();
      return;
    }
    setLoadingTask("search");
    setError(null);
    setDebugRawOutput(null);
    const cleared = clearedRef.current, view = viewRef.current;
    const result = await generateShoppingSearchResults(query, state.settings.searchPrompt);
    if (cleared !== clearedRef.current) {
      setLoadingTask(null);
      return;
    }
    if (result.result) {
      persist(current => ({
        ...current,
        searchResult: result.result!,
      }));
      if (viewRef.current === view) {
        setSelectedCategoryId("search");
        setSelectedProduct(null);
        setSelectedOrderId(null);
        setTranslationPreview(null);
      }
    }
    setError(result.error ?? null);
    setDebugRawOutput(result.rawOutput ?? null);
    setLoadingTask(null);
    setLoaded(true);
  }

  function handleSavePrompt() {
    // 空著就存的，照原本的
    const { deliveryMinMinutes, deliveryMaxMinutes } = promptDrafts;
    const deliverySettings = normalizeDeliverySettings({
      deliveryMinMinutes: deliveryMinMinutes === "" ? state.settings.deliveryMinMinutes : deliveryMinMinutes,
      deliveryMaxMinutes: deliveryMaxMinutes === "" ? state.settings.deliveryMaxMinutes : deliveryMaxMinutes,
    });
    persist(current => ({
      ...current,
      settings: {
        ...current.settings,
        refreshPrompt: promptDrafts.refreshPrompt.trim() || DEFAULT_SHOPPING_REFRESH_PROMPT,
        searchPrompt: promptDrafts.searchPrompt.trim() || DEFAULT_SHOPPING_SEARCH_PROMPT,
        ...deliverySettings,
      },
    }));
    setPromptOpen(false);
  }

  function clearAllShoppingTraces() {
    clearedRef.current += 1;
    // 保留設定（提示詞/配送時間），其餘全部重置：商城目錄、搜尋結果、收藏與喜歡、購物車、訂單
    persist(current => ({ ...createDefaultShoppingState(), settings: current.settings }));
    setSelectedProduct(null);
    setSelectedOrderId(null);
    setSelectedTab("home");
    setSelectedCategoryId("all");
    setSectionSearchInputs({ orders: "", cart: "", account: "" });
    setSearchInput("");
    setClearConfirmOpen(false);
  }

  function openPromptSettings() {
    setSettingsTab("prompts");
    setExpandedPrompts(new Set());
    setPromptDrafts({
      refreshPrompt: state.settings.refreshPrompt,
      searchPrompt: state.settings.searchPrompt,
      deliveryMinMinutes: state.settings.deliveryMinMinutes,
      deliveryMaxMinutes: state.settings.deliveryMaxMinutes,
    });
    setPromptOpen(true);
  }

  // 改過還沒存就關：先問，直接關掉內容會不見
  function closePromptSettings() {
    const dirty = (Object.keys(promptDrafts) as (keyof ShoppingPromptDrafts)[]).some(key => promptDrafts[key] !== state.settings[key]);
    if (dirty) setLeaveSettingsOpen(true);
    else setPromptOpen(false);
  }

  function updatePromptDraft(tab: ShoppingPromptTab, value: string) {
    const key = tab === "refresh" ? "refreshPrompt" : "searchPrompt";
    setPromptDrafts(current => ({ ...current, [key]: value }));
  }

  function resetPromptDraft() {
    setPromptDrafts(current => ({
      ...current,
      refreshPrompt: DEFAULT_SHOPPING_REFRESH_PROMPT,
      searchPrompt: DEFAULT_SHOPPING_SEARCH_PROMPT,
    }));
  }

  function updateDeliveryDraft(key: "deliveryMinMinutes" | "deliveryMaxMinutes", value: string) {
    const amount = Number(value);
    setPromptDrafts(current => ({
      ...current,
      [key]: value.trim() === "" ? "" : normalizeDeliveryMinutes(amount, key === "deliveryMinMinutes" ? DEFAULT_DELIVERY_MIN_MINUTES : DEFAULT_DELIVERY_MAX_MINUTES),
    }));
  }

  function resetDeliveryDraft() {
    setPromptDrafts(current => ({
      ...current,
      deliveryMinMinutes: DEFAULT_DELIVERY_MIN_MINUTES,
      deliveryMaxMinutes: DEFAULT_DELIVERY_MAX_MINUTES,
    }));
  }

  function toggleSave(product: ShoppingProductDetail | ShoppingProduct) {
    const item = baseProduct(product);
    setSavedPulseId(savedIds.has(item.id) ? null : item.id);
    persist(current => {
      const exists = current.savedItems.some(saved => saved.id === item.id);
      return {
        ...current,
        savedItems: exists
          ? current.savedItems.filter(saved => saved.id !== item.id)
          : [{ ...item, tagLabel: "收藏" }, ...current.savedItems],
      };
    });
  }

  function addToCart(product: ShoppingProductDetail | ShoppingProduct) {
    const item = baseProduct(product);
    persist(current => {
      const exists = current.cartItems.find(cartItem => cartItem.id === item.id);
      return {
        ...current,
        cartItems: exists
          ? current.cartItems.map(cartItem => cartItem.id === item.id
            ? { ...cartItem, quantityLabel: cartQuantityLabel(shoppingQuantityOf(cartItem.quantityLabel) + 1) }
            : cartItem)
          : [productAsCartItem(item), ...current.cartItems],
      };
    });
    if (cartFeedbackTimerRef.current) {
      clearTimeout(cartFeedbackTimerRef.current);
    }
    if (cartPulseTimerRef.current) {
      clearTimeout(cartPulseTimerRef.current);
    }
    setRecentlyAddedProductId(item.id);
    setCartFeedback({
      id: Date.now(),
    });
    cartPulseTimerRef.current = setTimeout(() => {
      setRecentlyAddedProductId(current => current === item.id ? null : current);
    }, 650);
    cartFeedbackTimerRef.current = setTimeout(() => {
      setCartFeedback(null);
    }, 1700);
  }

  function changeCartQuantity(itemId: string, delta: number) {
    persist(current => ({
      ...current,
      cartItems: current.cartItems
        .map(item => {
          if (item.id !== itemId) return item;
          const quantity = shoppingQuantityOf(item.quantityLabel) + delta;
          return { ...item, quantityLabel: cartQuantityLabel(quantity) };
        })
        .filter(item => shoppingQuantityOf(item.quantityLabel) > 0),
    }));
  }

  function removeCartItem(itemId: string) {
    persist(current => ({
      ...current,
      cartItems: current.cartItems.filter(item => item.id !== itemId),
    }));
  }

  function confirmRemoveCartItem() {
    if (!confirmCartDeleteItemId) return;
    removeCartItem(confirmCartDeleteItemId);
    setConfirmCartDeleteItemId(null);
  }

  function openCheckoutSheet() {
    if (state.cartItems.length === 0) return;
    const nextWalletState = loadWalletState();
    setWalletState(nextWalletState);
    setSelectedPaymentSourceId(WALLET_BALANCE_ACCOUNT_ID);
    setPaymentError(null);
    setConfirmCheckoutOpen(true);
  }

  function openPaymentRequestSheet() {
    if (state.cartItems.length === 0) return;
    const targets = visibleCharacters("shopping", loadCharacters());
    setPaymentRequestTargets(targets);
    setSelectedPaymentRequestTargetId(targets[0]?.id ?? "");
    setPaymentRequestError(null);
    setPaymentRequestOpen(true);
  }

  function sendPaymentRequest() {
    if (state.cartItems.length === 0) return;
    const target = paymentRequestTargets.find(item => item.id === selectedPaymentRequestTargetId);
    if (!target) {
      setPaymentRequestError("請選擇代付物件。");
      return;
    }
    // 選單開著的時候角色被刪了：不重新開他的私聊
    if (isCharacterGone(target.id) || !loadCharacters().some(item => item.id === target.id)) {
      setPaymentRequestError("這個角色已經刪掉了，請選別人。");
      return;
    }
    const unpayable = unpayableItemNote(state.cartItems);
    if (unpayable) {
      setPaymentRequestError(unpayable);
      return;
    }
    const paymentRequestedAt = new Date().toISOString();
    const paymentRequestId = createShoppingPaymentRequestId();
    const order = buildOrderFromCart(
      state.cartItems,
      formatShoppingAmount(cartTotals.totalPayment),
      state.settings,
      {
        statusLabel: "待代付",
        note: `已向 ${target.name} 發起代付請求。`,
        skipShipping: true,
        paymentStatus: "payment_requested",
        paymentRequestId,
        payerCharacterId: target.id,
        payerCharacterName: target.name,
        paymentRequestedAt,
      },
    );
    const requestItems = buildShoppingPaymentRequestItems(order.items);
    const requestItemsText = formatShoppingPaymentRequestItems(requestItems);
    const amountLabel = formatShoppingPaymentAmountForHistory(cartTotals.totalPayment);
    const chatSession = createOrGetSession(target.id);
    pushChatMessage({
      sessionId: chatSession.id,
      role: "user",
      content: "",
      mediaType: "payment_request",
      mediaData: {
        amount: cartTotals.totalPayment,
        paymentRequestAmountLabel: amountLabel,
        paymentRequestId,
        shoppingOrderId: order.id,
        paymentRequestItems: requestItems,
        paymentRequestItemsText: requestItemsText,
        paymentRequestSummary: order.summary,
        paymentPayerId: target.id,
        paymentPayerName: target.name,
        paymentRequestedAt,
        label: "代付請求",
        status: "pending",
      },
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: chatSession.id } }));
    }
    persist(current => ({
      ...current,
      orders: [order, ...current.orders],
      cartItems: [],
    }));
    setSelectedTab("orders");
    setSelectedOrderId(order.id);
    setPaymentRequestOpen(false);
    setPaymentRequestError(null);
  }

  function handleCheckout() {
    if (state.cartItems.length === 0) return;
    const unpayable = unpayableItemNote(state.cartItems);
    if (unpayable) {
      setPaymentError(unpayable);
      return;
    }
    const order = buildOrderFromCart(state.cartItems, formatShoppingAmount(cartTotals.totalPayment), state.settings);
    const paymentSource = selectedPaymentSource;
    if (!paymentSource) {
      setPaymentError("請選擇付款方式。");
      return;
    }
    const paymentResult = payWithWalletAccount({
      accountId: paymentSource.id,
      amount: cartTotals.totalPayment,
      title: "購物付款",
      detail: `購物訂單：${order.summary}`,
      category: "購物",
      relatedOrderId: order.id,
    });
    if (!paymentResult.ok || !paymentResult.transaction) {
      setWalletState(paymentResult.state);
      setPaymentError(payErrorHelp(paymentResult.error) ?? "付款失敗。");
      return;
    }
    setWalletState(paymentResult.state);
    const paidOrder: ShoppingOrder = {
      ...order,
      paymentStatus: "paid_by_user",
      paymentCardId: paymentSource.id,
      paymentCardLabel: paymentSource.id === WALLET_BALANCE_ACCOUNT_ID ? "餘額支付" : `${paymentSource.title}（${paymentSource.description.replace(" · 銀行卡", "")}）`,
      paymentTransactionId: paymentResult.transaction.id,
      paidAt: paymentResult.transaction.createdAt,
    };
    persist(current => ({
      ...current,
      orders: [paidOrder, ...current.orders],
      cartItems: [],
    }));
    setSelectedTab("orders");
    setSelectedOrderId(paidOrder.id);
    setPaymentError(null);
    setConfirmCheckoutOpen(false);
  }

  const store = useRef<HTMLDivElement>(null);
  const origin = useRef<DOMRect | null>(null);
  const [flight, setFlight] = useState<{ art: ShoppingArt; from: DOMRect } | null>(null);

  useLayoutEffect(() => {
    const picture = store.current?.querySelector<HTMLElement>(".shop-detail-art .shop-study");
    if (picture && origin.current) positionArtwork(picture, origin.current, picture.getBoundingClientRect(), "open");
    origin.current = null;
  }, [selectedProduct]);

  useLayoutEffect(() => {
    const root = store.current;
    if (!root || !flight) return;
    const target = root.querySelector(".shop-price-summary svg") ?? root.querySelector(".shop-main:not(.is-covered) [data-cart-target] svg");
    const ghost = root.querySelector<HTMLElement>(".shop-flight");
    if (!target || !ghost) return;
    const rect = root.getBoundingClientRect();
    const end = target.getBoundingClientRect();
    ghost.style.left = (end.x - rect.x) + "px";
    ghost.style.top = (end.y - rect.y) + "px";
    ghost.style.width = end.width + "px";
    ghost.style.height = end.height + "px";
    positionArtwork(ghost, flight.from, end, "cart");
  }, [flight]);

  function addFrom(button: HTMLButtonElement, product: ShoppingProduct) {
    const art = button.closest(".shop-card, .shop-product-sheet")?.querySelector(".shop-study");
    if (art) setFlight({ art: artOf(product), from: art.getBoundingClientRect() });
    addToCart(product);
  }

  function rememberItem(target: EventTarget) {
    if (!(target instanceof Element)) return;
    const item = target.closest(".shop-card, .shop-cart-row, .shop-ordered-item");
    origin.current = item?.querySelector(".shop-study")?.getBoundingClientRect() ?? null;
  }

  function openProduct(product: ShoppingProduct | ShoppingCartItem | ShoppingOrder["items"][number], defaults?: { tagLabel?: string; detailLabel?: string }) {
    setTranslationPreview(null);
    setSelectedProduct(toProductDetail(product, defaults));
  }

  function renderShoppingCardText(text: string) {
    const normalized = normalizeCheckPhoneText(text);
    const bilingual = splitBilingualText(normalized);
    if (!bilingual) return <span className="cp-shopping-card-title-original">{normalized}</span>;
    const openTranslation = () => setTranslationPreview(bilingual);
    return (
      <span className="cp-shopping-card-title-line">
        <span className="cp-shopping-card-title-original">{bilingual.original}</span>
        <span
          className="cp-shopping-card-title-translate"
          role="button"
          tabIndex={0}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openTranslation();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.stopPropagation();
            openTranslation();
          }}
        >
          中文
        </span>
      </span>
    );
  }

  const selectedCartItem = selectedProduct ? state.cartItems.find(item => item.id === selectedProduct.id) : undefined;
  const selectedProductRecentlyAdded = Boolean(selectedProduct && recentlyAddedProductId === selectedProduct.id);

  const visibleProductCount = selectedCategoryId === "all"
    ? filteredAllCatalogProducts.length
    : hasVisibleSearchResults
      ? searchResultProducts.length
      : visibleCatalogCategories.reduce((sum, category) => sum + category.items.length, 0);

  // 每面牆只在第一次看到時依序浮現；重進頁面、切回來都不重播。
  const wallKey = `${selectedCategoryId}|${selectedCategoryId === "search" ? state.searchResult?.generatedAt : state.generatedAt}`;
  const revealWall = seenWalls.has(wallKey) ? undefined : "";
  useEffect(() => {
    if (!loaded || selectedTab !== "home") return;
    const timer = setTimeout(() => seenWalls.add(wallKey), 1000);
    return () => clearTimeout(timer);
  }, [loaded, selectedTab, wallKey]);

  // 直接產生元素（不是元件）：在這裡宣告元件的話，每次更新整面商品牆的圖都會重新掛載。
  function renderProductCard(item: ShoppingProduct) {
    const isSaved = savedIds.has(item.id);
    const inCart = cartIds.has(item.id);
    const recentlyAdded = recentlyAddedProductId === item.id;
    const handleOpen = () => openProduct(item);
    return (
      <div
        key={item.id}
        className="shop-card"
        role="button"
        tabIndex={0}
        onClick={handleOpen}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          handleOpen();
        }}
        data-adding={recentlyAdded}
      >
        <div className="shop-preview">
          <ShopPhoto art={artOf(item)} />
          <button
            type="button"
            aria-label={isSaved ? "取消收藏" : "收藏"}
            aria-pressed={isSaved}
            data-pop={savedPulseId === item.id ? "" : undefined}
            onClick={(event) => {
              event.stopPropagation();
              toggleSave(item);
            }}
          >
            <Heart size={19} strokeWidth={1.65} fill={isSaved ? "currentColor" : "none"} />
          </button>
        </div>
        <span className="shop-title">
          <strong className="shop-name">{renderShoppingCardText(item.title)}</strong>
          <span className="shop-merchant">{item.merchantLabel}</span>
        </span>
        <span className="shop-price">{displayShoppingPrice(item.priceLabel)}</span>
        <button
          type="button"
          className="shop-add"
          aria-label={recentlyAdded ? "已加入購物車" : inCart ? "再次加入購物車" : "加入購物車"}
          onClick={(event) => {
            event.stopPropagation();
            addFrom(event.currentTarget, item);
          }}
          data-in-cart={inCart}
        >
          <i>{recentlyAdded ? <Check size={12} strokeWidth={1.4} /> : inCart ? <ShoppingCart size={11} strokeWidth={1.4} /> : <Plus size={13} strokeWidth={2} />}</i>
        </button>
      </div>
    );
  }

  function renderEmpty(Icon: LucideIcon | null, text: string) {
    return (
      <div className="shop-empty">
        {Icon ? <Icon aria-hidden="true" size={40} strokeWidth={0.9} /> : null}
        <p>{text}</p>
        {Icon ? <button type="button" className="shop-link" onClick={() => selectShoppingTab("home")}>回去逛逛</button> : null}
      </div>
    );
  }

  if (blackMarketOpen) {
    return <BlackMarketApp onClose={() => setBlackMarketOpen(false)} />;
  }

  const covered = Boolean(selectedProduct || activeOrder);
  const sectionCount = selectedTab === "cart" ? filteredCartItems.length : selectedTab === "orders" ? filteredOrders.length : filteredSavedItems.length;
  const cartTotalLabel = priceInItemsCurrency(displayShoppingAmount(cartTotals.totalPayment), state.cartItems);

  return (
    <div className="cp-shopping-module shop-store" ref={store}
      onClickCapture={event => rememberItem(event.target)}
      onKeyDownCapture={event => rememberItem(event.target)}>
      {flight && cartFeedback && (
        <div className="shop-flight" aria-hidden="true" key={`flight-${cartFeedback.id}`}>
          <ShopPhoto art={flight.art} eager />
        </div>
      )}

      {/* 內頁蓋上來時只隱藏、不卸載，返回時才會停在原本的商品 */}
      <PageShell
        className={`shop-page shop-main${covered ? " is-covered" : ""}`}
        title={selectedTab === "home"
          ? <span className="shop-heading" aria-label="購物">Shopping</span>
          : <span className="shop-heading">{SHOPPING_TABS.find(tab => tab.id === selectedTab)?.label}<small>{sectionCount}</small></span>}
        onBack={() => onClose(loading)}
        rightAction={(
          <>
            {selectedTab === "home" ? (
              <button type="button" className="page-back-btn" aria-label="重新整理首頁推薦" onClick={() => setConfirmRefreshOpen(true)} disabled={loading}>
                <ShopRefreshIcon spinning={loadingTask === "refresh"} />
              </button>
            ) : null}
            <button type="button" className="page-back-btn" aria-label="更多" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
              <MoreHorizontal size={22} />
            </button>
          </>
        )}
        footer={(
          <>
            {selectedTab === "cart" && state.cartItems.length > 0 && !normalizedCartSearchQuery ? (
              <div className="shop-bar shop-cart-bar">
                <div className="shop-total"><span>應付總額</span><strong>{cartTotalLabel}</strong></div>
                <div className="shop-actions">
                  <button type="button" className="shop-btn" onClick={openPaymentRequestSheet}>
                    <HeartHandshake size={16} strokeWidth={1.5} />
                    請TA代付
                  </button>
                  <button type="button" className="shop-btn is-solid" onClick={openCheckoutSheet}>結帳</button>
                </div>
              </div>
            ) : null}
            <nav className="shop-nav">
              {SHOPPING_TABS.map(tab => {
                const active = selectedTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onPointerDown={resetShoppingScroll}
                    onClick={() => {
                      selectShoppingTab(tab.id);
                    }}
                  >
                    <span
                      data-cart-target={tab.id === "cart" ? "" : undefined}
                      key={tab.id === "cart" && cartFeedback ? cartFeedback.id : "icon"}
                      className={tab.id === "cart" && cartFeedback ? "shop-cart-drop" : undefined}
                    >
                      <ShopTabIcon id={tab.id} active={active} icon={tab.icon} />
                    </span>
                    <span>{tab.label}{tab.id === "cart" && state.cartItems.length > 0
                      ? <small>{state.cartItems.length}</small>
                      : tab.id === "account" && state.savedItems.length > 0 ? <small>{state.savedItems.length}</small> : null}</span>
                  </button>
                );
              })}
            </nav>
          </>
        )}
      >
        {!loaded && <div className="shop-empty"><p>同步中…</p></div>}

        {error ? <CheckPhoneDebugErrorCard error={error} debugRawOutput={debugRawOutput} /> : null}

        {isShoppingSectionSearchTab(selectedTab) ? (
          <div className="shop-catalog">
            <div className="shop-search">
              <label>
                <Search size={19} strokeWidth={1.42} />
                <input
                  aria-label={SHOPPING_SECTION_SEARCH_PLACEHOLDERS[selectedTab]}
                  value={sectionSearchInputs[selectedTab]}
                  onChange={event => setSectionSearchInputs(current => ({
                    ...current,
                    [selectedTab]: event.target.value,
                  }))}
                  placeholder={SHOPPING_SECTION_SEARCH_PLACEHOLDERS[selectedTab]}
                />
              </label>
            </div>
          </div>
        ) : (
          <div className="shop-catalog">
            <form className="shop-search" onSubmit={handleSearch}>
              <label>
                <Search size={19} strokeWidth={1.42} />
                <input
                  aria-label="搜尋商品"
                  value={searchInput}
                  onChange={event => {
                    const nextValue = event.target.value;
                    setSearchInput(nextValue);
                    if (selectedCategoryId !== "all") {
                      setSelectedCategoryId("all");
                    }
                  }}
                  placeholder="搜尋商品"
                  disabled={loading || blackMarketTransition}
                />
              </label>
              <button type="submit" disabled={!searchInput.trim() || loading || blackMarketTransition}>
                搜尋新物品
              </button>
            </form>
            <div className="shop-tabs" role="tablist" aria-label="商品分類">
              {[
                { id: "all", title: "全部" },
                ...(state.searchResult?.items.length ? [{ id: "search", title: `搜尋：${state.searchResult.query}` }] : []),
                ...SHOPPING_RECOMMENDATION_CATEGORIES,
              ].map(category => (
                <button
                  key={category.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedCategoryId === category.id}
                  onClick={() => setSelectedCategoryId(category.id)}
                  title={category.title}
                >
                  {category.title}
                  {selectedCategoryId === category.id && (category.id === "all" || category.id === "search") && visibleProductCount > 0 ? <small>{visibleProductCount}</small> : null}
                </button>
              ))}
            </div>
          </div>
        )}

        <div key={selectedTab} ref={shoppingScrollRef} className="shop-scroll" data-section={selectedTab}>
          {loaded && selectedTab === "home" && !hasVisibleHomeContent && !loading && !error ? (
            <div className="shop-empty">
              {allCatalogProducts.length === 0
                ? <div className="shop-empty-photo"><ShopPhoto art={{ key: "home", variant: 0 }} eager /></div>
                : <Search aria-hidden="true" size={36} strokeWidth={0.9} />}
              <p>{emptyHomeTitle}</p>
              <span>{emptyHomeHint}</span>
              <button type="button" className="shop-link" onClick={() => setConfirmRefreshOpen(true)}>重新整理推薦</button>
            </div>
          ) : null}

          {selectedTab === "home" && hasVisibleHomeContent ? (
            <>
              {hasVisibleSearchResults && state.searchResult?.items.length ? (
                <div className="shop-grid" data-reveal={revealWall}>{state.searchResult.items.map(renderProductCard)}</div>
              ) : null}

              {selectedCategoryId === "all" && filteredAllCatalogProducts.length > 0 ? (
                <div className="shop-grid" data-reveal={revealWall}>{filteredAllCatalogProducts.map(renderProductCard)}</div>
              ) : null}

              {selectedCategoryId !== "all" && selectedCategoryId !== "search" ? visibleCatalogCategories.filter(category => category.items.length > 0).map(category => (
                <section key={category.id} aria-label={category.title}>
                  <p className="shop-note"><span><strong>{category.title}</strong>{category.subtitle}</span><span>{category.items.length} 款</span></p>
                  <div className="shop-grid" data-reveal={revealWall}>{category.items.map(renderProductCard)}</div>
                </section>
              )) : null}
            </>
          ) : null}

          {selectedTab === "cart" && (
            <>
              {state.cartItems.length === 0 ? renderEmpty(ShoppingCart, "購物車是空的") : null}
              {state.cartItems.length > 0 && filteredCartItems.length === 0 ? renderEmpty(null, "沒有找到相關購物車商品") : null}
              {filteredCartItems.map(item => {
                const quantity = shoppingQuantityOf(item.quantityLabel);
                return (
                  <div
                    key={item.id}
                    className="shop-row shop-cart-row"
                    onClick={() => openProduct(item, { detailLabel: "商品說明" })}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                      event.preventDefault();
                      openProduct(item, { detailLabel: "商品說明" });
                    }}
                    role="button"
                    tabIndex={0}
                  >
                    <ShopPhoto art={artOf(item)} />
                    <div className="shop-row-copy">
                      <div className="shop-row-head">
                        <strong className="shop-name">{renderShoppingCardText(item.title)}</strong>
                        <button type="button" className="shop-icon-btn" aria-label="移出購物車" onClick={(event) => {
                          event.stopPropagation();
                          setConfirmCartDeleteItemId(item.id);
                        }}>
                          <Trash2 size={16} strokeWidth={1.4} />
                        </button>
                      </div>
                      <span className="shop-sub">{item.merchantLabel}</span>
                      <div className="shop-row-foot">
                        <span className="shop-price">{displayShoppingPrice(item.priceLabel)}</span>
                        <div className="shop-stepper">
                          <button type="button" className="shop-icon-btn" aria-label={quantity > 1 ? "減少數量" : "刪除商品"} onClick={(event) => {
                            event.stopPropagation();
                            if (quantity > 1) {
                              changeCartQuantity(item.id, -1);
                            } else {
                              setConfirmCartDeleteItemId(item.id);
                            }
                          }}>
                            <Minus size={14} strokeWidth={1.3} />
                          </button>
                          <span>{quantity}</span>
                          <button type="button" className="shop-icon-btn" aria-label="增加數量" onClick={(event) => {
                            event.stopPropagation();
                            changeCartQuantity(item.id, 1);
                          }}>
                            <Plus size={14} strokeWidth={1.3} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              {state.cartItems.length > 0 && !normalizedCartSearchQuery ? (
                <div className="shop-line"><span>商品金額</span><span>{priceInItemsCurrency(displayShoppingAmount(cartTotals.orderAmount), state.cartItems)}</span></div>
              ) : null}
            </>
          )}

          {selectedTab === "orders" && (
            <>
              {state.orders.length === 0 ? renderEmpty(Truck, "暫無訂單") : null}
              {state.orders.length > 0 && filteredOrders.length === 0 ? renderEmpty(null, "沒有找到相關訂單") : null}
              {filteredOrders.map(order => {
                const shipping = resolveOrderShipping(order, nowTick);
                return (
                  <button
                    key={order.id}
                    className="shop-row shop-order"
                    type="button"
                    onClick={() => {
                      setTranslationPreview(null);
                      setSelectedOrderId(order.id);
                    }}
                  >
                    <ShopPhoto art={artOf(order.items[0] ?? { title: order.summary, merchantLabel: order.merchantLabel })} />
                    <span className="shop-row-copy">
                      <span className="shop-row-head">
                        <strong className="shop-name">{renderShoppingCardText(order.summary)}</strong>
                        <em>{shipping.statusLabel}</em>
                      </span>
                      <span className="shop-sub">{order.merchantLabel}</span>
                      <span className="shop-sub">{order.timeLabel} · {pieceCount(order.items)} 件</span>
                      <span className="shop-price">{priceInItemsCurrency(displayShoppingPrice(order.totalLabel), order.items)}</span>
                    </span>
                    {shipping.timeline.length > 0 && (
                      <span className="shop-progress">
                        {shipping.timeline.map(event => (
                          <span key={event.timestamp + event.status}
                            aria-current={event.status === shipping.currentStage ? "step" : undefined}
                            data-reached={Date.parse(event.timestamp) <= nowTick}>
                            {event.label}
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                );
              })}
            </>
          )}

          {selectedTab === "account" && (
            <>
              {state.savedItems.length === 0 ? renderEmpty(Heart, "暫無收藏") : null}
              {state.savedItems.length > 0 && filteredSavedItems.length === 0 ? renderEmpty(null, "沒有找到相關收藏") : null}
              <div className="shop-grid">{filteredSavedItems.map(renderProductCard)}</div>
            </>
          )}
        </div>
      </PageShell>

      {activeOrder && (
        <PageShell className="shop-page shop-sheet" title={<span className="shop-heading">訂單詳情</span>} onBack={() => {
          setTranslationPreview(null);
          setSelectedOrderId(null);
        }}>
          <div className="shop-scroll shop-order-detail">
            <section className="shop-block">
              <h2>{activeOrderShipping?.statusLabel ?? activeOrder.statusLabel}</h2>
              <div className="shop-line"><span>商家</span><span>{activeOrder.merchantLabel}</span></div>
              <div className="shop-line"><span>訂購日期</span><span>{activeOrder.timeLabel}</span></div>
              <div className="shop-line">
                <span>付款方式</span>
                <span>
                  {activeOrder.paymentStatus === "payment_requested"
                    ? `等待${activeOrder.payerCharacterName || "TA"}代付`
                    : activeOrder.paymentStatus === "payment_declined"
                      ? `${activeOrder.payerCharacterName || "TA"}已拒絕代付`
                      : activeOrder.paymentStatus === "payment_canceled"
                        ? "已收回代付請求"
                        : activeOrder.paymentCardLabel ?? "未記錄付款方式"}
                </span>
              </div>
            </section>

            {activeOrderShipping?.timeline.length ? (
              <section className="shop-block">
                <h3>物流進度</h3>
                <ol className="shop-timeline">
                  {activeOrderShipping.timeline.map(event => {
                    const eventTime = new Date(event.timestamp).getTime();
                    const completed = !Number.isNaN(eventTime) && eventTime <= nowTick;
                    return (
                      <li key={`${event.status}-${event.timestamp}`} data-reached={completed} aria-current={event.status === activeOrderShipping.currentStage ? "step" : undefined}>
                        <span>{event.label}</span>
                        <span>{completed ? event.timeLabel : `預計 ${event.timeLabel}`}</span>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ) : null}

            <section className="shop-block">
              <h3>商品明細</h3>
              {activeOrder.items.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className="shop-row shop-ordered-item"
                  onClick={() => openProduct(item, { tagLabel: activeOrderShipping?.statusLabel ?? activeOrder.statusLabel })}
                >
                  <ShopPhoto art={artOf(item)} />
                  <span className="shop-row-copy">
                    <strong className="shop-name"><CheckPhoneBilingualText text={item.title} tone="shopping" /></strong>
                    <span className="shop-row-foot">
                      <span className="shop-price">{displayShoppingPrice(item.priceLabel)}</span>
                      <span className="shop-sub">x {shoppingQuantityOf(item.quantityLabel)}</span>
                    </span>
                  </span>
                </button>
              ))}
            </section>

            <section className="shop-block">
              <h3>訂單備註</h3>
              <p className="shop-text"><CheckPhoneBilingualText text={activeOrder.note} tone="shopping" /></p>
            </section>

            <section className="shop-block">
              <div className="shop-line"><span>商品總數</span><span>{pieceCount(activeOrder.items)}</span></div>
              <div className="shop-total"><span>{activeOrder.paymentStatus === "payment_requested" ? "待付金額" : activeOrder.paymentStatus === "payment_declined" || activeOrder.paymentStatus === "payment_canceled" ? "未付金額" : "實付金額"}</span><strong>{priceInItemsCurrency(displayShoppingPrice(activeOrder.totalLabel), activeOrder.items)}</strong></div>
            </section>
          </div>
        </PageShell>
      )}

      {selectedProduct && (
        <PageShell
          className="shop-page shop-sheet shop-product-sheet"
          title={<span className="shop-heading">商品詳情</span>}
          onBack={() => {
            setTranslationPreview(null);
            setSelectedProduct(null);
          }}
          rightAction={(
            <button type="button" className="page-back-btn" data-pop={savedPulseId === selectedProduct.id ? "" : undefined} aria-pressed={savedIds.has(selectedProduct.id)} aria-label={savedIds.has(selectedProduct.id) ? "取消收藏" : "收藏"} onClick={() => toggleSave(selectedProduct)}>
              <Heart size={20} strokeWidth={1.4} fill={savedIds.has(selectedProduct.id) ? "currentColor" : "none"} />
            </button>
          )}
          footer={(
            <div className="shop-bar shop-product-price">
              <div className="shop-total"><span>價格</span><strong>{displayShoppingPrice(selectedProduct.priceLabel)}</strong></div>
              <button
                type="button"
                className="shop-btn is-solid"
                onClick={event => addFrom(event.currentTarget, selectedProduct)}
              >
                {selectedProductRecentlyAdded ? <Check size={16} strokeWidth={1.4} /> : <ShoppingCart size={16} strokeWidth={1.3} />}
                {selectedProductRecentlyAdded ? "已加入" : cartIds.has(selectedProduct.id) ? "再次加入" : "加入購物車"}
              </button>
            </div>
          )}
        >
          <div className="shop-scroll">
            <div className="shop-detail-art">
              <ShopPhoto art={artOf(selectedProduct)} eager />
            </div>
            <div className="shop-detail-copy">
              <h1><CheckPhoneBilingualText text={selectedProduct.title} tone="shopping" /></h1>
              <p className="shop-note"><span>{selectedProduct.merchantLabel}</span><span>評分 {getShoppingRating(selectedProduct)}</span></p>
              <p className="shop-price-summary shop-note">
                <span>{selectedProduct.tagLabel}</span>
                {selectedCartItem && (
                  <span aria-live="polite"><ShoppingCart size={14} strokeWidth={1.3} />購物車內 {shoppingQuantityOf(selectedCartItem.quantityLabel)} 件</span>
                )}
              </p>
              <h3>{selectedProduct.detailLabel || "商品說明"}</h3>
              <p className="shop-text">
                <CheckPhoneBilingualText text={selectedProduct.detail || selectedProduct.subtitle} tone="shopping" />
              </p>
            </div>
          </div>
        </PageShell>
      )}

      {loading && (
        <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
          <span className="cp-refresh-indicator-text">{loadingLabel}</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true"><i></i><i></i><i></i></span>
        </div>
      )}

      {cartFeedback ? (
        <div key={cartFeedback.id} className="cp-shopping-cart-toast" role="status" aria-live="polite">
          <ShoppingCart size={16} strokeWidth={1.3} />
          <span>已加入購物車</span>
        </div>
      ) : null}

      {blackMarketTransition ? (
        <div className="cp-shopping-black-market-gate" role="status" aria-live="polite">
          <div className="cp-shopping-black-market-gate-noise" />
          <div className="cp-shopping-black-market-gate-panel">
            <span>SEARCH QUERY ACCEPTED</span>
            <strong data-text="BLACK MARKET">BLACK MARKET</strong>
            <em>&gt; routing through night channel...</em>
          </div>
        </div>
      ) : null}

      {menuOpen && (
        <div className="shop-menu-layer" role="presentation" onClick={() => setMenuOpen(false)}>
          <div className="shop-menu" role="menu" aria-label="更多" onClick={event => event.stopPropagation()}>
            <p>{visibleProductCount} 款商品 · 收藏 {state.savedItems.length} 款 · 購物車 {state.cartItems.length} 款</p>
            <button type="button" role="menuitem" onClick={() => {
              setMenuOpen(false);
              openPromptSettings();
            }}>
              <Settings2 size={17} strokeWidth={1.4} />購物設定
            </button>
            <button type="button" role="menuitem" onClick={() => {
              setMenuOpen(false);
              setClearConfirmOpen(true);
            }}>
              <Trash2 size={17} strokeWidth={1.4} />清空購物痕跡
            </button>
          </div>
        </div>
      )}

      {translationPreview && (
        <ShopSheet title="中文翻譯" centered onClose={() => setTranslationPreview(null)}>
          <p className="cp-shopping-translation-original">{translationPreview.original}</p>
          <div className="cp-shopping-translation-divider" />
          <p className="cp-shopping-translation-text">{translationPreview.translated}</p>
        </ShopSheet>
      )}

      {promptOpen && (
        <ShopSheet title="購物設定" centered onClose={closePromptSettings}>
          <div className="shop-tabs shop-settings-tabs" role="tablist">
            {([
              { id: "prompts" as const, label: "提示詞" },
              { id: "shipping" as const, label: "物流時間" },
            ]).map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={settingsTab === tab.id}
                onClick={() => {
                  setSettingsTab(tab.id);
                  if (tab.id !== "prompts") {
                    setExpandedPrompts(new Set());
                  }
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {settingsTab === "prompts" ? (
            <>
              <p className="shop-note">點選條目展開編輯</p>
              {([
                { id: "refresh" as const, label: "首頁重新整理", value: promptDrafts.refreshPrompt },
                { id: "search" as const, label: "搜尋結果", value: promptDrafts.searchPrompt },
              ]).map(promptItem => {
                const isOpen = expandedPrompts.has(promptItem.id);
                return (
                  <div key={promptItem.id} className={`cp-shopping-settings-prompt${isOpen ? " is-open" : ""}`}>
                    <button
                      type="button"
                      className="cp-shopping-settings-prompt-head"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedPrompts(current => {
                        const next = new Set(current);
                        if (next.has(promptItem.id)) next.delete(promptItem.id);
                        else next.add(promptItem.id);
                        return next;
                      })}
                    >
                      <span>{promptItem.label}</span>
                      <ChevronDown size={16} strokeWidth={1.4} />
                    </button>
                    {isOpen ? (
                      <textarea
                        className="cp-shopping-settings-prompt-textarea"
                        aria-label={`${promptItem.label}提示詞`}
                        value={promptItem.value}
                        onChange={event => updatePromptDraft(promptItem.id, event.target.value)}
                      />
                    ) : null}
                  </div>
                );
              })}
            </>
          ) : (
            <>
              <p className="shop-note">新訂單會在該範圍內自動到貨，可填 1 到 10080 分鐘</p>
              <div className="shop-fields">
                <label>
                  <span>最短到貨（分鐘）</span>
                  <input
                    className="num-field"
                    style={{ "--num-digits": 5 } as CSSProperties}
                    type="number"
                    min={1}
                    max={10080}
                    value={promptDrafts.deliveryMinMinutes}
                    onChange={event => updateDeliveryDraft("deliveryMinMinutes", event.target.value)}
                  />
                </label>
                <label>
                  <span>最長到貨（分鐘）</span>
                  <input
                    className="num-field"
                    style={{ "--num-digits": 5 } as CSSProperties}
                    type="number"
                    min={1}
                    max={10080}
                    value={promptDrafts.deliveryMaxMinutes}
                    onChange={event => updateDeliveryDraft("deliveryMaxMinutes", event.target.value)}
                  />
                </label>
              </div>
            </>
          )}
          <div className="shop-actions">
            <button type="button" className="shop-btn" onClick={settingsTab === "prompts" ? resetPromptDraft : resetDeliveryDraft}>
              {settingsTab === "prompts" ? "恢復預設提示詞" : "恢復預設時間"}
            </button>
            <button type="button" className="shop-btn is-solid" onClick={handleSavePrompt}>儲存</button>
          </div>
        </ShopSheet>
      )}

      {confirmCheckoutOpen && (
        <ShopSheet title="選擇付款方式" onClose={() => {
          setConfirmCheckoutOpen(false);
          setPaymentError(null);
        }}>
          <div className="shop-total"><span>應付金額</span><strong>{cartTotalLabel}</strong></div>

          <div className="shop-choices">
            {[
              {
                id: WALLET_BALANCE_ACCOUNT_ID,
                title: "餘額支付",
                description: "紅包、轉帳預設使用餘額",
                balance: getWalletBalance(walletState),
                icon: <WalletCards size={20} strokeWidth={1.3} />,
              },
              ...walletState.cards.map(card => ({
                id: card.id,
                title: card.title,
                description: `${getWalletCardDisplayNumber(card.maskedNumber)} · 銀行卡`,
                balance: card.balance,
                icon: <CreditCard size={20} strokeWidth={1.3} />,
              })),
            ].map(source => {
              const active = selectedPaymentSource?.id === source.id;
              const insufficient = source.balance < cartTotals.totalPayment;
              return (
                <button
                  key={source.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedPaymentSourceId(source.id);
                    setPaymentError(null);
                  }}
                >
                  <span className="shop-choice-icon">{source.icon}</span>
                  <span className="shop-choice-copy">
                    <strong>{source.title}</strong>
                    <span className="shop-sub">{source.description} · 可用 {displayShoppingAmount(source.balance)}</span>
                  </span>
                  {insufficient ? <em>餘額不足</em> : active ? <Check size={17} strokeWidth={1.3} /> : null}
                </button>
              );
            })}
          </div>

          {paymentError || (selectedPaymentSource && !selectedPaymentSourceCanPay) ? (
            <p className="shop-error">
              <LineIcon icon={AlertCircle} strokeWidth={1.3} />
              <span>{paymentError ?? PAY_SHORT_HELP[selectedPaymentSource?.id === WALLET_BALANCE_ACCOUNT_ID ? "balance" : "card"]}</span>
            </p>
          ) : null}

          <div className="shop-actions">
            <button type="button" className="shop-btn" onClick={() => {
              setConfirmCheckoutOpen(false);
              setPaymentError(null);
            }}>取消</button>
            <button type="button" className="shop-btn is-solid" disabled={!selectedPaymentSource || !selectedPaymentSourceCanPay} onClick={handleCheckout}>確認付款</button>
          </div>
        </ShopSheet>
      )}

      {paymentRequestOpen && (
        <ShopSheet title="請TA代付" label="選擇代付物件" onClose={() => {
          setPaymentRequestOpen(false);
          setPaymentRequestError(null);
        }}>
          <div className="shop-total"><span>代付金額</span><strong>{cartTotalLabel}</strong></div>

          {paymentRequestTargets.length === 0 ? (
            <div className="shop-empty"><p><NoOneHere hidden={loadCharacters().length > 0}>暫無可選擇的角色</NoOneHere></p></div>
          ) : (
            <div className="shop-choices">
              {paymentRequestTargets.map(target => {
                const active = selectedPaymentRequestTargetId === target.id;
                return (
                  <button
                    key={target.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedPaymentRequestTargetId(target.id);
                      setPaymentRequestError(null);
                    }}
                  >
                    <span className="shop-choice-icon">
                      {target.avatar ? <img src={target.avatar} alt="" /> : firstChar(target.name)}
                    </span>
                    <span className="shop-choice-copy">
                      <strong>{target.name}</strong>
                      <span className="shop-sub">傳送代付請求到聊天</span>
                    </span>
                    {active ? <Check size={17} strokeWidth={1.3} /> : null}
                  </button>
                );
              })}
            </div>
          )}

          {paymentRequestError ? (
            <p className="shop-error">
              <LineIcon icon={AlertCircle} strokeWidth={1.3} />
              <span>{paymentRequestError}</span>
            </p>
          ) : null}

          <div className="shop-actions">
            <button type="button" className="shop-btn" onClick={() => {
              setPaymentRequestOpen(false);
              setPaymentRequestError(null);
            }}>取消</button>
            <button type="button" className="shop-btn is-solid" disabled={!selectedPaymentRequestTargetId} onClick={sendPaymentRequest}>傳送請求</button>
          </div>
        </ShopSheet>
      )}

      {clearConfirmOpen && (
        <ConfirmDialog
          title="清空購物痕跡"
          message="是否確定清除所有購物頁面痕跡？將清空商城、訂單、收藏與喜歡，且無法恢復。"
          variant="danger"
          confirmLabel="確認清空"
          cancelLabel="取消"
          onConfirm={clearAllShoppingTraces}
          onCancel={() => setClearConfirmOpen(false)}
        />
      )}

      {leaveSettingsOpen && (
        <ConfirmDialog
          title="還沒儲存，要離開嗎？"
          message="這次改的內容會不見。"
          variant="danger"
          confirmLabel="不存，離開"
          cancelLabel="繼續編輯"
          onConfirm={() => {
            setLeaveSettingsOpen(false);
            setPromptOpen(false);
          }}
          onCancel={() => setLeaveSettingsOpen(false)}
        />
      )}

      {confirmCartDeleteItemId && (
        <ConfirmDialog
          title="確認刪除商品？"
          message="該商品會從購物車中刪除。"
          variant="danger"
          confirmLabel="刪除"
          cancelLabel="取消"
          onConfirm={confirmRemoveCartItem}
          onCancel={() => setConfirmCartDeleteItemId(null)}
        />
      )}

      {confirmRefreshOpen && (
        <ConfirmDialog
          title="重新整理首頁推薦？"
          message="將重新生成首頁分類推薦。收藏、購物車和訂單不會受影響。"
          variant="action"
          confirmLabel="重新整理"
          cancelLabel="取消"
          onConfirm={() => {
            setConfirmRefreshOpen(false);
            void handleRefresh();
          }}
          onCancel={() => setConfirmRefreshOpen(false)}
        />
      )}
    </div>
  );
}
