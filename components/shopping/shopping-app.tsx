"use client";

import "@/styles/shopping.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  CreditCard,
  Heart,
  HeartHandshake,
  Home,
  Minus,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  PackageOpen,
  Trash2,
  Truck,
  WalletCards,
  type LucideIcon,
} from "lucide-react";

import { CheckPhoneBilingualText, normalizeCheckPhoneText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { BlackMarketApp } from "@/components/shopping/black-market-app";
import { ConfirmDialog } from "@/components/ui";
import { displayShoppingAmount, displayShoppingPrice } from "@/lib/shopping-price-display";
import { splitBilingualText } from "@/lib/bilingual-text";
import { loadCharacters } from "@/lib/character-storage";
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
  deliveryMinMinutes: number;
  deliveryMaxMinutes: number;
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
  { id: "orders", label: "訂單", icon: Truck },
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

function parseShoppingAmount(label: string): number {
  const match = label.replace(/[¥￥元,\s]/g, "").match(/-?\d+(?:\.\d+)?/);
  const amount = match ? Number(match[0]) : 0;
  return Number.isFinite(amount) ? amount : 0;
}

function parseShoppingQuantity(label?: string): number {
  const match = label?.match(/\d+/);
  if (!match) return 1;
  const quantity = Number(match[0]);
  return Number.isFinite(quantity) && quantity >= 0 ? Math.round(quantity) : 1;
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
    ...shipping.timeline.flatMap(event => [event.label, event.timeLabel]),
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
    note: options.note ?? `已結算購物車中的 ${cartItems.length} 件商品。`,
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

// 商品來源只提供文字與符號。先以品名取線稿，其他用字樣陳列，不回寫商品。
function ProductArtwork({ title }: { title: string }) {
  const name = normalizeCheckPhoneText(title);
  let drawing;
  if (/濾杯|手沖/.test(name)) {
    drawing = <>
      <ellipse cx="78" cy="31" rx="45" ry="10" />
      <ellipse cx="78" cy="31" rx="41" ry="7" />
      <path d="M33 31 60 86Q76 93 96 86L123 31M119 40Q143 33 132 56Q125 69 101 76M116 46Q136 39 125 55Q119 63 104 69" />
      <path d="M57 80C12 85 23 99 78 99S143 85 99 80M30 89Q30 103 78 103T126 89" />
      {Array.from({length: 10}, (_, i) => <path key={i} opacity=".66" d={`M${42 + i*8} ${40 + 4*Math.sin(i/3)}q-1 18 ${19 - i*4} 41`} />)}
    </>;
  } else if (/玻璃杯|水杯/.test(name)) {
    drawing = <>
      <ellipse cx="80" cy="24" rx="34" ry="8" />
      <ellipse cx="80" cy="24" rx="31" ry="6" />
      <path d="M46 24 53 96C54 107 106 107 107 96L114 24M53 90C54 99 106 99 107 90M54 87C62 80 98 80 106 87M53 36 57 77M102 50 100 71M103 39 103 44"/>
      <path opacity=".5" d="M49 52Q80 64 111 52M49 52Q80 41 111 52M58 91Q80 98 102 91" />
    </>;
  } else if (/咖啡豆|咖啡粉/.test(name)) {
    drawing = <>
      <path d="M57 89 60 17H111L116 89Q87 93 57 89ZM60 24H111M58 81H115M65 27 62 78M71 42H104V66H71Z" />
      <path d="M81 51H95M83 56H93M59 24 48 42 44 89 57 89M52 77 46 88M102 93C92 80 75 94 86 101S109 102 102 93ZM86 100C89 93 96 99 100 91M121 94C111 86 104 102 109 105S126 102 121 94ZM110 104Q116 101 119 93" />
    </>;
  } else if (/茶壺|水壺/.test(name)) {
    drawing = <>
      <path d="M50 40Q83 45 111 40C137 65 122 99 84 99S23 70 50 40ZM54 40Q78 15 107 40M77 28V22H85V29M42 52Q29 48 24 39L14 40Q23 71 42 78M114 44C148 24 152 77 121 79M117 50C140 36 143 68 123 72M48 67Q50 80 61 85" />
    </>;
  } else if (/杯|咖啡|茶|壺/.test(name)) {
    drawing = <>
      <ellipse cx="73" cy="41" rx="37" ry="8" />
      <path d="M36 41C37 107 107 107 110 41M110 47C147 38 133 76 98 77M109 53C136 46 126 67 103 71M50 75Q45 65 44 56M56 79 54 76M47 80C3 87 31 101 78 101S150 86 101 80M31 94Q76 114 127 93" />
      <path d="M62 32C70 22 54 20 63 12M79 29C88 20 72 18 82 9" opacity=".55" />
    </>;
  } else if (/碗|盤|餐具/.test(name)) {
    drawing = <>
      <ellipse cx="80" cy="56" rx="60" ry="25" />
      <ellipse cx="80" cy="56" rx="53" ry="21" />
      <ellipse cx="80" cy="57" rx="39" ry="14" />
      <path d="M20 56Q21 90 80 90T140 56M28 69Q80 101 132 69M43 85Q80 102 117 85" />
    </>;
  } else {
    const initial = Array.from(name).find(c => /[\p{L}\p{N}]/u.test(c)) ?? "物";
    return <span className="shop-study shop-letter" aria-hidden="true">{initial}</span>;
  }
  return <svg className="shop-study" aria-hidden="true" viewBox="0 0 160 120" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">{drawing}</svg>;
}

function priceInItemsCurrency(total: string, items: readonly { priceLabel: string }[]) {
  const currencies = new Set(items.map(item => (
    displayShoppingPrice(item.priceLabel).match(/[A-Za-z]+\s*\$|[€£₩]/)?.[0]?.replace(/\s/g, "")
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
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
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
    const orderAmount = state.cartItems.reduce(
      (sum, item) => sum + parseShoppingAmount(item.priceLabel) * parseShoppingQuantity(item.quantityLabel),
      0,
    );
    return { orderAmount, totalPayment: orderAmount };
  }, [state.cartItems]);
  const selectedPaymentSource = useMemo(
    () => selectedPaymentSourceId === WALLET_BALANCE_ACCOUNT_ID
      ? {
          id: WALLET_BALANCE_ACCOUNT_ID,
          title: "餘額支付",
          balance: getWalletBalance(walletState),
          description: "紅包、轉賬也預設使用餘額",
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
  const visibleCatalogCategories = selectedCategoryId === "all"
    ? catalogCategories
    : catalogCategories.filter(category => category.id === selectedCategoryId || category.title === selectedCategoryId);
  const searchResultProducts = state.searchResult?.items ?? [];
  const allCatalogProducts = mergeShoppingProducts(searchResultProducts, catalogCategories.flatMap(category => category.items));
  const normalizedHomeSearchQuery = normalizeShoppingSearchValue(searchInput);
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
      : `還沒有${selectedCategoryLabel}商品`;
  const emptyHomeHint = selectedCategoryId === "search"
    ? "可換個關鍵詞搜尋，或點重新整理生成分類推薦"
    : selectedCategoryId === "all"
      ? normalizedHomeSearchQuery
        ? "可點選搜尋新物品生成相關商品，或換個關鍵詞"
        : "可搜尋商品，或點重新整理生成分類推薦"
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
  }, [selectedTab]);

  function selectShoppingTab(tabId: ShoppingTabId) {
    resetShoppingScroll();
    setTranslationPreview(null);
    setSelectedTab(tabId);
  }

  async function handleRefresh() {
    if (loading) return;
    setLoadingTask("refresh");
    setError(null);
    setDebugRawOutput(null);
    const result = await generateShoppingCatalog(state.settings.refreshPrompt);
    if (result.catalog) {
      persist(current => ({
        ...current,
        catalog: result.catalog!,
        generatedAt: new Date().toISOString(),
      }));
      setSelectedProduct(null);
      setSelectedOrderId(null);
      setTranslationPreview(null);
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
    const result = await generateShoppingSearchResults(query, state.settings.searchPrompt);
    if (result.result) {
      persist(current => ({
        ...current,
        searchResult: result.result!,
      }));
      setSelectedCategoryId("search");
      setSelectedProduct(null);
      setSelectedOrderId(null);
      setTranslationPreview(null);
    }
    setError(result.error ?? null);
    setDebugRawOutput(result.rawOutput ?? null);
    setLoadingTask(null);
    setLoaded(true);
  }

  function handleSavePrompt() {
    const deliverySettings = normalizeDeliverySettings(promptDrafts);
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
    // 保留設定（提示詞/配送時間），其餘全部重置：商城目錄、搜尋結果、收藏與喜歡、購物車、訂單
    persist(current => ({ ...createDefaultShoppingState(), settings: current.settings }));
    setSelectedProduct(null);
    setSelectedOrderId(null);
    setSelectedTab("home");
    setSelectedCategoryId("all");
    setSectionSearchInputs({ orders: "", cart: "", account: "" });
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
      [key]: normalizeDeliveryMinutes(amount, key === "deliveryMinMinutes" ? DEFAULT_DELIVERY_MIN_MINUTES : DEFAULT_DELIVERY_MAX_MINUTES),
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
            ? { ...cartItem, quantityLabel: cartQuantityLabel(parseShoppingQuantity(cartItem.quantityLabel) + 1) }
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
          const quantity = parseShoppingQuantity(item.quantityLabel) + delta;
          return { ...item, quantityLabel: cartQuantityLabel(quantity) };
        })
        .filter(item => parseShoppingQuantity(item.quantityLabel) > 0),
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
    const targets = loadCharacters();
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
      setPaymentError(paymentResult.error ?? "付款失敗。");
      return;
    }
    setWalletState(paymentResult.state);
    const paidOrder: ShoppingOrder = {
      ...order,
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
  const [flight, setFlight] = useState<{ name: string; from: DOMRect } | null>(null);

  useLayoutEffect(() => {
    const picture = store.current?.querySelector<HTMLElement>(".shop-detail-art .shop-study");
    if (picture && origin.current) positionArtwork(picture, origin.current, picture.getBoundingClientRect(), "open");
    origin.current = null;
  }, [selectedProduct]);

  useLayoutEffect(() => {
    const root = store.current;
    if (!root || !flight) return;
    const target = root.querySelector(".shop-price-summary svg, [data-cart-target] svg");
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
    if (art) setFlight({ name: product.title, from: art.getBoundingClientRect() });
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

  const topSubtitle = selectedProduct
    ? selectedProduct.tagLabel
    : activeOrder
      ? activeOrderShipping?.statusLabel ?? activeOrder.statusLabel
      : "分類推薦與心動清單";

  const backAction = selectedProduct
    ? () => {
      setTranslationPreview(null);
      setSelectedProduct(null);
    }
    : activeOrder
      ? () => {
        setTranslationPreview(null);
        setSelectedOrderId(null);
      }
      : () => onClose(loading);

  const selectedCartItem = selectedProduct ? state.cartItems.find(item => item.id === selectedProduct.id) : undefined;
  const selectedProductRecentlyAdded = Boolean(selectedProduct && recentlyAddedProductId === selectedProduct.id);

  const visibleProductCount = selectedCategoryId === "all"
    ? filteredAllCatalogProducts.length
    : hasVisibleSearchResults
      ? searchResultProducts.length
      : visibleCatalogCategories.reduce((sum, category) => sum + category.items.length, 0);

  function ProductCard({ item }: { item: ShoppingProduct }) {
    const isSaved = savedIds.has(item.id);
    const inCart = cartIds.has(item.id);
    const recentlyAdded = recentlyAddedProductId === item.id;
    const handleOpen = () => openProduct(item);
    return (
      <div
        className="shop-card"
        role="button"
        tabIndex={0}
        onClick={handleOpen}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          handleOpen();
        }}
        data-tone={item.tone}
        data-adding={recentlyAdded}
      >
        <div className="shop-preview">
          <ProductArtwork title={item.title} />
          <button
            type="button"
            aria-label={isSaved ? "取消收藏" : "收藏"}
            aria-pressed={isSaved}
            onClick={(event) => {
              event.stopPropagation();
              toggleSave(item);
            }}
          >
            <Heart size={17} fill={isSaved ? "currentColor" : "none"} />
          </button>
        </div>
        <strong>{renderShoppingCardText(item.title)}</strong>
        <div className="shop-merchant">{item.merchantLabel}</div>
        <div className="shop-buy">
          <span>{displayShoppingPrice(item.priceLabel)}</span>
          <button
            type="button"
            aria-label={recentlyAdded ? "已加入購物車" : inCart ? "再次加入購物車" : "加入購物車"}
            onClick={(event) => {
              event.stopPropagation();
              addFrom(event.currentTarget, item);
            }}
            data-in-cart={inCart}
          >
            {recentlyAdded ? <Check size={19} strokeWidth={3} /> : inCart ? <ShoppingCart size={18} /> : <Plus size={20} />}
          </button>
        </div>
      </div>
    );
  }

  if (blackMarketOpen) {
    return <BlackMarketApp onClose={() => setBlackMarketOpen(false)} />;
  }

  return (
    <div className="cp-shopping-module shop-store" ref={store}
      onClickCapture={event => rememberItem(event.target)}
      onKeyDownCapture={event => rememberItem(event.target)}>
      {flight && cartFeedback && (
        <div className="shop-flight" aria-hidden="true" key={cartFeedback.id}>
          <ProductArtwork title={flight.name} />
        </div>
      )}
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: "var(--page-header-content-height, 42px)", marginTop: "var(--page-header-safe-top, 48px)", padding: "1px 24px" }}>
        {!selectedProduct && !activeOrder && selectedTab === "home" ? (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <button type="button" aria-label="返回" onClick={backAction} style={{ width: "44px", height: "44px", borderRadius: "50%", border: "1px solid var(--c-card-border)", background: "var(--c-panel)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--c-text-title)" }}>
                <ChevronLeft size={22} strokeWidth={2.5} />
              </button>
              <strong className="shop-heading" aria-label="購物">Shopping</strong>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <button type="button" aria-label="重新整理首頁推薦" onClick={() => setConfirmRefreshOpen(true)} disabled={loading} style={{ width: "44px", height: "44px", borderRadius: "50%", border: "1px solid var(--c-card-border)", background: "var(--c-panel)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--shop-accent)" }}>
                <RefreshCw size={18} strokeWidth={2.4} className={loadingTask === "refresh" ? "cp-spin" : ""} />
              </button>
              <button type="button" aria-label="清空購物痕跡" onClick={() => setClearConfirmOpen(true)} style={{ width: "44px", height: "44px", borderRadius: "50%", border: "1px solid var(--c-card-border)", background: "var(--c-panel)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--c-text-title)" }}>
                <Trash2 color="#969696" size={18} strokeWidth={2.2} />
              </button>
              <button type="button" aria-label="提示詞設定" onClick={() => openPromptSettings()} style={{ width: "44px", height: "44px", borderRadius: "50%", border: "1px solid var(--c-card-border)", background: "var(--c-panel)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--c-text-title)" }}>
                <MoreHorizontal size={21} strokeWidth={2.35} />
              </button>
            </div>
          </>
        ) : (
          <>
            <button type="button" aria-label="返回" onClick={backAction} style={{ width: "44px", height: "44px", borderRadius: "50%", border: "1px solid var(--c-card-border)", background: "var(--c-panel)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--c-text-title)" }}>
              <ChevronLeft size={22} strokeWidth={2.5} />
            </button>
            <div style={{ flex: 1, minWidth: 0, marginLeft: "12px", display: "flex", alignItems: "center", background: "var(--c-panel)", border: "1px solid var(--c-card-border)", borderRadius: "20px", padding: "0 14px", height: "40px", color: "var(--c-text)", fontSize: "calc(13px*var(--app-text-scale,1))", gap: "10px", boxShadow: "0 3px 12px rgba(0,0,0,0.06)" }}>
              <Search size={17} />
              {!selectedProduct && !activeOrder && isShoppingSectionSearchTab(selectedTab) ? (
                <input
                  aria-label={SHOPPING_SECTION_SEARCH_PLACEHOLDERS[selectedTab]}
                  value={sectionSearchInputs[selectedTab]}
                  onChange={event => setSectionSearchInputs(current => ({
                    ...current,
                    [selectedTab]: event.target.value,
                  }))}
                  placeholder={SHOPPING_SECTION_SEARCH_PLACEHOLDERS[selectedTab]}
                  style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", color: "var(--c-text-title)", fontSize: "calc(13px*var(--app-text-scale,1))", height: "38px" }}
                />
              ) : (
                <span style={{ flex: 1 }}>{topSubtitle}</span>
              )}
            </div>
          </>
        )}
      </header>

      {loading && (
        <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
          <span className="cp-refresh-indicator-text">{loadingLabel}</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true"><i></i><i></i><i></i></span>
        </div>
      )}

      {cartFeedback ? (
        <div key={cartFeedback.id} className="cp-shopping-cart-toast" role="status" aria-live="polite">
          <ShoppingCart size={16} />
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

      <div className="cp-shopping-body">
        {!loaded && <div className="cp-shopping-status">同步中…</div>}

        {error ? <CheckPhoneDebugErrorCard error={error} debugRawOutput={debugRawOutput} /> : null}

        {!selectedProduct && !activeOrder && (
          <>
            {selectedTab === "home" ? (
              <div className="shop-catalog">
                <div className="shop-intro">
                  <div>

                    {loaded && <p aria-live="polite">{visibleProductCount} 款商品 · 收藏 {state.savedItems.length} 款 · 購物車 {state.cartItems.length} 款</p>}
                  </div>
                </div>
                <form onSubmit={handleSearch}>
                  <Search size={17} />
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
                    style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", color: "var(--c-text-title)", fontSize: "calc(13px*var(--app-text-scale,1))", height: "38px" }}
                  />
                  <button type="submit" disabled={!searchInput.trim() || loading || blackMarketTransition}>
                    搜尋新物品
                  </button>
                </form>
                <div
                  role="tablist"
                  aria-label="商品分類"
                >
                  {[
                    { id: "all", title: "全部" },
                    ...(state.searchResult?.items.length ? [{ id: "search", title: `搜尋：${state.searchResult.query}` }] : []),
                    ...SHOPPING_RECOMMENDATION_CATEGORIES,
                  ].map(category => {
                    const active = selectedCategoryId === category.id;
                    return (
                      <button
                        key={category.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedCategoryId(category.id)}
                        title={category.title}
                      >
                        {category.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {loaded && selectedTab === "home" && !hasVisibleHomeContent && !loading && !error ? (
              <div className="cp-shopping-status cp-empty-copy">
                <PackageOpen aria-hidden="true" size={52} strokeWidth={1} />
                <p>{emptyHomeTitle}</p>
                <span className="cp-shopping-hint">{emptyHomeHint}</span>
                <button type="button" onClick={() => setConfirmRefreshOpen(true)}>重新整理推薦</button>
              </div>
            ) : null}

            <div
              key={selectedTab}
              ref={shoppingScrollRef}
              className="cp-shopping-scroll" data-section={selectedTab}
              style={{ padding: "0 16px 120px", display: "flex", flexDirection: "column", gap: "32px", marginTop: selectedTab === "home" ? 0 : "8px" }}
            >
              {selectedTab === "home" && hasVisibleHomeContent ? (
                <>
                  {hasVisibleSearchResults && state.searchResult?.items.length ? (
                    <section>
                      <div className="shop-grid">
                        {state.searchResult.items.map(item => <ProductCard key={item.id} item={item} />)}
                      </div>
                    </section>
                  ) : null}

                  {selectedCategoryId === "all" && filteredAllCatalogProducts.length > 0 ? (
                    <section>
                      <div className="shop-grid">
                        {filteredAllCatalogProducts.map(item => <ProductCard key={item.id} item={item} />)}
                      </div>
                    </section>
                  ) : null}

                  {selectedCategoryId !== "all" && selectedCategoryId !== "search" ? visibleCatalogCategories.filter(category => category.items.length > 0).map(category => (
                    <section key={category.id}>
                      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: "16px", gap: "12px" }}>
                        <div style={{ minWidth: 0 }}>
                          <h2 style={{ fontSize: "calc(19px*var(--app-text-scale,1))", fontWeight: "bold", color: "var(--c-text-title)", margin: "0 0 4px 4px" }}>{category.title}</h2>
                          <p style={{ fontSize: "var(--shop-small)", color: "var(--c-text)", margin: "0 0 0 4px", lineHeight: 1.35 }}>{category.subtitle}</p>
                        </div>
                        <span style={{ fontSize: "var(--shop-small)", color: "var(--shop-accent)", fontWeight: 500, whiteSpace: "nowrap", paddingTop: "3px" }}>{category.items.length}</span>
                      </div>
                      <div className="shop-grid">
                        {category.items.map(item => <ProductCard key={item.id} item={item} />)}
                      </div>
                    </section>
                  )) : null}
                </>
              ) : null}

              {selectedTab === "cart" && (
                <section style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                  <h2 className="shop-section-title">購物車 <span>{filteredCartItems.length}</span></h2>
                  {state.cartItems.length === 0 ? (
                    <div className="cp-shopping-status cp-empty-copy" style={{ minHeight: "220px" }}>
                      <ShoppingCart aria-hidden="true" size={52} strokeWidth={1} />
                      <p>購物車是空的</p>
                      <button type="button" onClick={() => selectShoppingTab("home")}>回去逛逛</button>
                    </div>
                  ) : null}
                  {state.cartItems.length > 0 && filteredCartItems.length === 0 ? (
                    <div className="cp-shopping-status cp-empty-copy" style={{ minHeight: "220px" }}>
                      <p>沒有找到相關購物車商品</p>
                    </div>
                  ) : null}
                  {state.cartItems.length > 0 && !normalizedCartSearchQuery ? (
                    <div className="shop-totals">
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--shop-small)", color: "var(--c-text)", marginBottom: "12px" }}>
                        <span>商品金額</span>
                        <span style={{ color: "var(--c-text-title)", fontWeight: 500 }}>{priceInItemsCurrency(displayShoppingAmount(cartTotals.orderAmount), state.cartItems)}</span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "calc(14px*var(--app-text-scale,1))", color: "var(--c-text-title)", fontWeight: "bold", borderTop: "1px dashed var(--c-card-border)", paddingTop: "10px", marginBottom: "14px" }}>
                        <span>應付總額</span>
                        <span>{priceInItemsCurrency(displayShoppingAmount(cartTotals.totalPayment), state.cartItems)}</span>
                      </div>
                      <div className="shop-pay">
                        <button type="button" onClick={openCheckoutSheet} style={{ width: "100%", background: "var(--shop-accent)", color: "var(--shop-on-accent)", borderRadius: "24px", padding: "14px 0", fontSize: "calc(14px*var(--app-text-scale,1))", fontWeight: "bold", border: "none" }}>結帳</button>
                        <button
                          type="button"
                          onClick={openPaymentRequestSheet}
                          style={{ width: "100%", background: "var(--shop-accent-soft)", color: "var(--shop-accent)", borderRadius: "24px", padding: "13px 0", fontSize: "calc(13px*var(--app-text-scale,1))", fontWeight: 800, border: "1px solid color-mix(in srgb, var(--shop-accent) 18%, transparent)", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px" }}
                        >
                          <HeartHandshake size={16} strokeWidth={2.4} />
                          請TA代付
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {filteredCartItems.map(item => (
                    (() => {
                      const quantity = parseShoppingQuantity(item.quantityLabel);
                      return (
                        <div
                          key={item.id}
                          className="shop-cart-row"
                          onClick={() => openProduct(item, { detailLabel: "商品說明" })}
                          onKeyDown={(event) => {
                            if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                            event.preventDefault();
                            openProduct(item, { detailLabel: "商品說明" });
                          }}
                          role="button"
                          tabIndex={0}
                          style={{ width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box", background: "var(--c-panel)", borderRadius: "16px", padding: "16px", display: "flex", alignItems: "center", border: "none", boxShadow: "var(--ui-shadow-card)", gap: "16px", textAlign: "left", cursor: "pointer" }}
                        >
                          <div style={{ width: "56px", height: "64px", background: "var(--shop-accent-soft)", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "calc(36px*var(--app-text-scale,1))", flexShrink: 0 }}>
                            <ProductArtwork title={item.title} />
                          </div>
                          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", minWidth: 0, gap: "8px" }}>
                              <strong style={{ flex: "1 1 0", fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text-title)", fontWeight: 600, display: "block", minWidth: 0 }}>{renderShoppingCardText(item.title)}</strong>
                              <button type="button" aria-label="移出購物車" onClick={(event) => {
                                event.stopPropagation();
                                setConfirmCartDeleteItemId(item.id);
                              }} style={{ border: "none", background: "transparent", color: "var(--shop-accent)", padding: 0 }}>
                                <Trash2 color="#969696" size={16} />
                              </button>
                            </div>
                            <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)", marginTop: "4px" }}>{item.merchantLabel}</span>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "12px", flexWrap: "wrap", gap: "6px" }}>
                              <span style={{ fontSize: "calc(14px*var(--app-text-scale,1))", color: "var(--c-text-title)", fontWeight: "bold" }}>{displayShoppingPrice(item.priceLabel)}</span>
                              <div style={{ display: "flex", alignItems: "center", gap: "6px", background: "var(--c-page-body-bg)", borderRadius: "14px", padding: "2px" }}>
                                <button type="button" aria-label={quantity > 1 ? "減少數量" : "刪除商品"} onClick={(event) => {
                                  event.stopPropagation();
                                  if (quantity > 1) {
                                    changeCartQuantity(item.id, -1);
                                  } else {
                                    setConfirmCartDeleteItemId(item.id);
                                  }
                                }} style={{ border: "none", background: "transparent", color: "var(--c-text)", padding: 0, display: "flex" }}>
                                  <Minus size={12} />
                                </button>
                                <span style={{ fontSize: "var(--shop-small)", fontWeight: 500 }}>{quantity}</span>
                                <button type="button" aria-label="增加數量" onClick={(event) => {
                                  event.stopPropagation();
                                  changeCartQuantity(item.id, 1);
                                }} style={{ border: "none", background: "transparent", color: "var(--c-text-title)", padding: 0, display: "flex" }}>
                                  <Plus size={12} />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ))}
                </section>
              )}

              {selectedTab === "orders" && (
                <section style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                  <h2 className="shop-section-title">訂單 <span>{filteredOrders.length}</span></h2>
                  {state.orders.length === 0 ? (
                    <div className="cp-shopping-status cp-empty-copy" style={{ minHeight: "220px" }}>
                      <Truck aria-hidden="true" size={52} strokeWidth={1} />
                      <p>暫無訂單</p>
                      <button type="button" onClick={() => selectShoppingTab("home")}>回去逛逛</button>
                    </div>
                  ) : null}
                  {state.orders.length > 0 && filteredOrders.length === 0 ? (
                    <div className="cp-shopping-status cp-empty-copy" style={{ minHeight: "220px" }}>
                      <p>沒有找到相關訂單</p>
                    </div>
                  ) : null}
                  {filteredOrders.map(order => {
                    const shipping = resolveOrderShipping(order, nowTick);
                    return (
                      <button
                        key={order.id}
                        className="shop-order"
                        type="button"
                        onClick={() => {
                          setTranslationPreview(null);
                          setSelectedOrderId(order.id);
                        }}
                        style={{ width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box", background: "var(--c-panel)", borderRadius: "16px", padding: "16px 20px", display: "flex", flexDirection: "column", border: "none", boxShadow: "var(--ui-shadow-card)", textAlign: "left", gap: "8px", lineHeight: 1.25 }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
                          <strong style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text-title)" }}>{order.merchantLabel}</strong>
                          <span style={{ fontSize: "var(--shop-small)", color: shipping.statusLabel === "已到貨" ? "var(--shop-success)" : "var(--shop-accent)", fontWeight: 500 }}>{shipping.statusLabel}</span>
                        </div>
                        <div style={{ display: "flex", gap: "10px", width: "100%", alignItems: "stretch" }}>
                          <div style={{ width: "56px", height: "56px", background: "var(--shop-accent-soft)", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "calc(24px*var(--app-text-scale,1))", flexShrink: 0 }}>
                            <ProductArtwork title={order.items[0]?.title || order.summary} />
                          </div>
                          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between", minHeight: "56px" }}>
                            <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                                <span style={{ flex: 1, minWidth: 0, fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text-title)" }}>{renderShoppingCardText(order.summary)}</span>
                                <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)", whiteSpace: "nowrap" }}>{order.items.length} 件</span>
                              </div>
                              <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)", marginTop: "4px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{order.timeLabel}</span>
                            </div>
                            <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "baseline", lineHeight: 1 }}>
                              <strong style={{ fontSize: "calc(14px*var(--app-text-scale,1))", color: "var(--c-text-title)", lineHeight: 1 }}>{priceInItemsCurrency(displayShoppingPrice(order.totalLabel), order.items)}</strong>
                            </div>
                          </div>
                        </div>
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
                </section>
              )}

              {selectedTab === "account" && (
                <section style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                  <h2 className="shop-section-title">收藏 <span>{filteredSavedItems.length}</span></h2>
                  {state.savedItems.length === 0 ? (
                    <div className="cp-shopping-status cp-empty-copy" style={{ minHeight: "220px" }}>
                      <Heart aria-hidden="true" size={52} strokeWidth={1} />
                      <p>暫無收藏</p>
                      <button type="button" onClick={() => selectShoppingTab("home")}>回去逛逛</button>
                    </div>
                  ) : null}
                  {state.savedItems.length > 0 && filteredSavedItems.length === 0 ? (
                    <div className="cp-shopping-status cp-empty-copy" style={{ minHeight: "220px" }}>
                      <p>沒有找到相關收藏</p>
                    </div>
                  ) : null}
                  <div className="shop-grid">
                    {filteredSavedItems.map(item => <ProductCard key={item.id} item={item} />)}
                  </div>
                </section>
              )}
            </div>

            <nav style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "var(--c-panel)", display: "flex", justifyContent: "space-around", padding: "12px 0 calc(12px + env(safe-area-inset-bottom, 0px))", borderTop: "1px solid var(--c-card-border)", zIndex: 10 }}>
              {SHOPPING_TABS.map(tab => {
                const Icon = tab.icon;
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
                    style={{ minWidth: "64px", background: "transparent", border: "none", display: "flex", flexDirection: "column", alignItems: "center", gap: "6px", color: active ? "var(--shop-accent)" : "var(--c-text)" }}
                  >
                    <div
                      data-cart-target={tab.id === "cart" ? "" : undefined}
                      key={tab.id === "cart" && cartFeedback ? cartFeedback.id : "icon"}
                      className={tab.id === "cart" && cartFeedback ? "shop-cart-drop" : undefined}
                      style={{ background: active ? "var(--shop-accent)" : "transparent", color: active ? "var(--shop-on-accent)" : "inherit", padding: "8px", borderRadius: "12px" }}>
                      <Icon size={active ? 20 : 22} strokeWidth={active ? 2.5 : 2} />
                    </div>
                    <span style={{ fontSize: "var(--shop-caption)", fontWeight: active ? 600 : 500 }}>{tab.label}</span>
                  </button>
                );
              })}
            </nav>

          </>
        )}

        {selectedProduct && (
          <div className="shop-sheet shop-product-sheet" style={{ position: "absolute", inset: 0, zIndex: 20, background: "var(--c-panel)", display: "flex", flexDirection: "column", overflowY: "auto" }}>
            <header style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", height: "var(--page-header-content-height, 42px)", marginTop: "var(--page-header-safe-top, 48px)", padding: "1px 24px", background: "var(--c-panel)" }}>
              <button type="button" aria-label="返回" onClick={backAction} style={{ background: "var(--c-panel)", width: "44px", height: "44px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--c-text-title)", border: "1px solid var(--c-card-border)", boxShadow: "0 2px 10px rgba(0,0,0,0.05)" }}>
                <ChevronLeft size={20} />
              </button>
              <strong style={{ position: "absolute", left: "50%", bottom: "20px", transform: "translate(-50%, 50%)", whiteSpace: "nowrap", letterSpacing: "-0.02em", fontSize: "calc(16px*var(--app-text-scale,1))", color: "var(--c-text-title)", fontWeight: 600 }}>商品詳情</strong>
              <button type="button" aria-label={savedIds.has(selectedProduct.id) ? "取消收藏" : "收藏"} onClick={() => toggleSave(selectedProduct)} style={{ background: savedIds.has(selectedProduct.id) ? "var(--shop-accent)" : "var(--c-panel)", width: "44px", height: "44px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: savedIds.has(selectedProduct.id) ? "var(--shop-on-accent)" : "var(--c-text-title)", border: "1px solid var(--c-card-border)", boxShadow: "0 2px 10px rgba(0,0,0,0.05)" }}>
                <Heart size={17} fill={savedIds.has(selectedProduct.id) ? "currentColor" : "none"} />
              </button>
            </header>
            <div className="shop-detail-art">
              <ProductArtwork title={selectedProduct.title} />
            </div>
            <div className="shop-detail-copy">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "6px" }}>
                <span style={{ fontSize: "var(--shop-small)", color: "var(--shop-accent)", fontWeight: 600 }}>{selectedProduct.tagLabel}</span>
                <div style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "var(--shop-small)", color: "var(--c-text-title)", fontWeight: 500 }}>
                  <span>評分</span>
                  <span>{getShoppingRating(selectedProduct)}</span>
                </div>
              </div>

              <h1 style={{ fontSize: "calc(20px*var(--app-text-scale,1))", fontWeight: "bold", color: "var(--c-text-title)", margin: "0 0 8px 0", lineHeight: 1.22 }}><CheckPhoneBilingualText text={selectedProduct.title} tone="shopping" /></h1>
              <div style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text)", marginBottom: "16px" }}>{selectedProduct.merchantLabel}</div>

              <div className="shop-price-summary">
                <strong>{displayShoppingPrice(selectedProduct.priceLabel)}</strong>
                {selectedCartItem && (
                  <span aria-live="polite"><ShoppingCart size={16} />購物車內 {parseShoppingQuantity(selectedCartItem.quantityLabel)} 件</span>
                )}
              </div>
              <div style={{ borderTop: "1px solid var(--c-card-border)", paddingTop: "16px", marginBottom: "20px" }}>
                <h3 style={{ fontSize: "calc(14px*var(--app-text-scale,1))", fontWeight: "bold", color: "var(--c-text-title)", marginBottom: "8px" }}>{selectedProduct.detailLabel || "商品說明"}</h3>
                <p style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text)", lineHeight: 1.5, margin: 0 }}>
                  <CheckPhoneBilingualText text={selectedProduct.detail || selectedProduct.subtitle} tone="shopping" />
                </p>
              </div>

              <div className="shop-product-price">
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)" }}>價格</span>
                  <strong style={{ fontSize: "calc(18px*var(--app-text-scale,1))", color: "var(--c-text-title)" }}>{displayShoppingPrice(selectedProduct.priceLabel)}</strong>
                </div>
                <button
                  type="button"
                  onClick={event => addFrom(event.currentTarget, selectedProduct)}
                  style={{
                    background: selectedProductRecentlyAdded ? "var(--c-text-title)" : "var(--shop-accent)",
                    color: "var(--shop-on-accent)",
                    border: "none",
                    borderRadius: "24px",
                    padding: "12px 24px",
                    fontSize: "calc(13px*var(--app-text-scale,1))",
                    fontWeight: "bold",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    minWidth: "128px",
                    justifyContent: "center",
                    transition: "transform 120ms ease",
                  }}
                >
                  {selectedProductRecentlyAdded ? <Check size={16} strokeWidth={3} /> : <ShoppingCart size={16} />}
                  {selectedProductRecentlyAdded ? "已加入" : cartIds.has(selectedProduct.id) ? "再次加入" : "加入購物車"}
                </button>
              </div>
            </div>
          </div>
        )}

        {activeOrder && (
          <div className="shop-sheet" style={{ position: "absolute", inset: 0, zIndex: 20, background: "var(--c-page-body-bg)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
            <header style={{ flex: "0 0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "var(--page-header-safe-top, 48px) 24px 16px", background: "var(--c-panel)", borderBottom: "1px solid var(--c-card-border)", zIndex: 1 }}>
              <button type="button" aria-label="返回" onClick={backAction} style={{ width: "44px", height: "44px", borderRadius: "50%", border: "1px solid var(--c-card-border)", background: "var(--c-panel)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--c-text-title)" }}>
                <ChevronLeft size={20} strokeWidth={2.5} />
              </button>
              <strong style={{ fontSize: "calc(16px*var(--app-text-scale,1))", color: "var(--c-text-title)" }}>訂單詳情</strong>
              <div style={{ width: "40px" }} />
            </header>

            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "24px", display: "flex", flexDirection: "column", gap: "16px" }}>
              <div style={{ background: "var(--c-panel)", borderRadius: "20px", padding: "20px", boxShadow: "var(--ui-shadow-card)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "16px" }}>
                  <span style={{ fontSize: "var(--shop-small)", color: "var(--c-text)" }}>訂單狀態</span>
                  <span style={{ fontSize: "var(--shop-small)", color: activeOrderShipping?.statusLabel === "已到貨" ? "var(--shop-success)" : "var(--shop-accent)", fontWeight: 600 }}>{activeOrderShipping?.statusLabel ?? activeOrder.statusLabel}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                  <span style={{ fontSize: "var(--shop-small)", color: "var(--c-text)" }}>商家</span>
                  <span style={{ fontSize: "var(--shop-small)", color: "var(--c-text-title)", fontWeight: 500 }}>{activeOrder.merchantLabel}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontSize: "var(--shop-small)", color: "var(--c-text)" }}>訂購日期</span>
                  <span style={{ fontSize: "var(--shop-small)", color: "var(--c-text-title)", fontWeight: 500 }}>{activeOrder.timeLabel}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: "8px" }}>
                  <span style={{ fontSize: "var(--shop-small)", color: "var(--c-text)" }}>付款方式</span>
                  <span style={{ fontSize: "var(--shop-small)", color: "var(--c-text-title)", fontWeight: 500, textAlign: "right" }}>
                    {activeOrder.paymentStatus === "payment_requested"
                      ? `等待${activeOrder.payerCharacterName || "TA"}代付`
                      : activeOrder.paymentStatus === "payment_declined"
                        ? `${activeOrder.payerCharacterName || "TA"}已拒絕代付`
                        : activeOrder.paymentCardLabel ?? "未記錄付款方式"}
                  </span>
                </div>
              </div>

              {activeOrderShipping?.timeline.length ? (
                <div style={{ background: "var(--c-panel)", borderRadius: "20px", padding: "20px", boxShadow: "var(--ui-shadow-card)" }}>
                  <h4 style={{ fontSize: "calc(13px*var(--app-text-scale,1))", fontWeight: "bold", color: "var(--c-text-title)", margin: "0 0 16px 0" }}>物流進度</h4>
                  <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                    {activeOrderShipping.timeline.map((event, index) => {
                      const eventTime = new Date(event.timestamp).getTime();
                      const completed = !Number.isNaN(eventTime) && eventTime <= nowTick;
                      const current = event.status === activeOrderShipping.currentStage;
                      return (
                        <div key={`${event.status}-${event.timestamp}`} style={{ display: "grid", gridTemplateColumns: "18px 1fr", gap: "10px", position: "relative" }}>
                          <div style={{ position: "relative", display: "flex", justifyContent: "center" }}>
                            {index < activeOrderShipping.timeline.length - 1 ? (
                              <span style={{ position: "absolute", top: "18px", width: "2px", height: "28px", background: completed ? "color-mix(in srgb, var(--shop-accent) 26%, transparent)" : "var(--c-card-border)" }} />
                            ) : null}
                            <span style={{ width: "10px", height: "10px", marginTop: "3px", borderRadius: "50%", background: completed ? current ? "var(--shop-accent)" : "var(--shop-success)" : "var(--c-card-border)", boxShadow: current ? "0 0 0 5px color-mix(in srgb, var(--shop-accent) 12%, transparent)" : "none", zIndex: 1 }} />
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", minWidth: 0 }}>
                            <span style={{ fontSize: "var(--shop-small)", color: completed ? "var(--c-text-title)" : "var(--c-text)", fontWeight: current ? 700 : 500 }}>{event.label}</span>
                            <span style={{ fontSize: "var(--shop-caption)", color: completed ? "var(--c-text)" : "var(--c-text)", whiteSpace: "nowrap" }}>{completed ? event.timeLabel : `預計 ${event.timeLabel}`}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <h3 style={{ fontSize: "calc(14px*var(--app-text-scale,1))", fontWeight: "bold", color: "var(--c-text-title)", margin: "8px 0 0 0" }}>商品明細</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                {activeOrder.items.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className="shop-ordered-item"
                    onClick={() => openProduct(item, { tagLabel: activeOrderShipping?.statusLabel ?? activeOrder.statusLabel })}
                    style={{ background: "var(--c-panel)", borderRadius: "16px", padding: "12px", display: "flex", alignItems: "flex-start", border: "none", boxShadow: "0 2px 10px rgba(0,0,0,0.02)", gap: "12px", textAlign: "left" }}
                  >
                    <div style={{ width: "60px", height: "60px", background: "var(--shop-accent-soft)", borderRadius: "10px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "calc(28px*var(--app-text-scale,1))", flexShrink: 0 }}>
                      <ProductArtwork title={item.title} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text-title)", fontWeight: 600, display: "block", lineHeight: 1.32, overflow: "visible", whiteSpace: "normal" }}><CheckPhoneBilingualText text={item.title} tone="shopping" /></strong>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "4px" }}>
                        <span style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text-title)", fontWeight: "bold" }}>{displayShoppingPrice(item.priceLabel)}</span>
                        <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)" }}>x {parseShoppingQuantity(item.quantityLabel)}</span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              <div style={{ background: "var(--c-panel)", borderRadius: "20px", padding: "20px", boxShadow: "var(--ui-shadow-card)" }}>
                <h4 style={{ fontSize: "calc(13px*var(--app-text-scale,1))", fontWeight: "bold", color: "var(--c-text-title)", marginBottom: "8px" }}>訂單備註</h4>
                <p style={{ fontSize: "var(--shop-small)", color: "var(--c-text)", margin: 0 }}><CheckPhoneBilingualText text={activeOrder.note} tone="shopping" /></p>
              </div>

              <div style={{ background: "var(--c-panel)", borderRadius: "20px", padding: "20px", boxShadow: "var(--ui-shadow-card)", marginTop: "auto" }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--shop-small)", color: "var(--c-text)", marginBottom: "12px" }}>
                  <span>商品總數</span>
                  <span style={{ color: "var(--c-text-title)", fontWeight: 500 }}>{activeOrder.items.length}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "calc(16px*var(--app-text-scale,1))", color: "var(--c-text-title)", fontWeight: "bold", borderTop: "1px dashed var(--c-card-border)", paddingTop: "16px" }}>
                  <span>實付金額</span>
                  <span style={{ color: "var(--shop-accent)" }}>{priceInItemsCurrency(displayShoppingPrice(activeOrder.totalLabel), activeOrder.items)}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {translationPreview && (
        <div className="cp-shopping-translation-overlay" role="presentation" onClick={() => setTranslationPreview(null)}>
          <div className="cp-shopping-translation-sheet" role="dialog" aria-modal="true" aria-label="中文翻譯" onClick={event => event.stopPropagation()}>
            <div className="cp-shopping-translation-head">
              <span>中文翻譯</span>
              <button type="button" onClick={() => setTranslationPreview(null)}>關閉</button>
            </div>
            <p className="cp-shopping-translation-original">{translationPreview.original}</p>
            <div className="cp-shopping-translation-divider" />
            <p className="cp-shopping-translation-text">{translationPreview.translated}</p>
          </div>
        </div>
      )}

      {clearConfirmOpen && (
        <div className="cp-shopping-translation-overlay" role="presentation" onClick={() => setClearConfirmOpen(false)}>
          <div className="cp-shopping-translation-sheet" role="dialog" aria-modal="true" aria-label="清空購物痕跡" onClick={event => event.stopPropagation()} style={{ maxWidth: "320px" }}>
            <div className="cp-shopping-translation-head">
              <span>清空購物痕跡</span>
            </div>
            <p style={{ margin: "4px 0 16px", fontSize: "calc(13.5px*var(--app-text-scale,1))", lineHeight: 1.8, color: "var(--c-text)" }}>
              是否確定清除所有購物頁面痕跡？將清空商城、訂單、收藏與喜歡，且無法恢復。
            </p>
            <div style={{ display: "flex", gap: "10px" }}>
              <button type="button" onClick={() => setClearConfirmOpen(false)} style={{ flex: 1, height: "40px", borderRadius: "12px", border: "1px solid var(--c-card-border)", background: "var(--c-panel)", color: "var(--c-text)", fontSize: "calc(14px*var(--app-text-scale,1))" }}>
                取消
              </button>
              <button type="button" onClick={clearAllShoppingTraces} style={{ flex: 1, height: "40px", borderRadius: "12px", border: "none", background: "color-mix(in srgb, var(--c-danger) 68%, var(--ui-depth))", color: "white", fontWeight: 600, fontSize: "calc(14px*var(--app-text-scale,1))" }}>
                確認清空
              </button>
            </div>
          </div>
        </div>
      )}

      {promptOpen && (
        <div className="cp-shopping-translation-overlay" role="presentation" onClick={() => setPromptOpen(false)}>
          <div className="cp-shopping-translation-sheet" role="dialog" aria-modal="true" aria-label="購物提示詞" onClick={event => event.stopPropagation()} style={{ maxHeight: "74vh" }}>
            <div className="cp-shopping-translation-head">
              <span>購物設定</span>
              <button type="button" onClick={() => setPromptOpen(false)}>關閉</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "12px" }}>
              {([
                { id: "prompts" as const, label: "提示詞" },
                { id: "shipping" as const, label: "物流時間" },
              ]).map(tab => {
                const active = settingsTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setSettingsTab(tab.id);
                      if (tab.id !== "prompts") {
                        setExpandedPrompts(new Set());
                      }
                    }}
                    style={{ border: active ? "none" : "1px solid var(--c-card-border)", background: active ? "var(--shop-accent)" : "var(--c-panel)", color: active ? "var(--shop-on-accent)" : "var(--c-text)", borderRadius: "16px", padding: "9px 12px", fontSize: "var(--shop-small)", fontWeight: 700 }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {settingsTab === "prompts" ? (
              <>
                <div style={{ border: "1px solid var(--c-card-border)", borderRadius: "16px", padding: "12px", background: "var(--c-panel)" }}>
                  <div style={{ marginBottom: "10px" }}>
                    <strong style={{ display: "block", fontSize: "var(--shop-small)", color: "var(--c-text-title)", lineHeight: 1.25 }}>提示詞</strong>
                    <span style={{ display: "block", fontSize: "var(--shop-caption)", color: "var(--c-text)", marginTop: "3px", lineHeight: 1.35 }}>點選條目展開編輯</span>
                  </div>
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
                          <ChevronDown size={15} strokeWidth={2} />
                        </button>
                        {isOpen ? (
                          <textarea
                            className="cp-shopping-settings-prompt-textarea"
                            value={promptItem.value}
                            onChange={event => updatePromptDraft(promptItem.id, event.target.value)}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div style={{ border: "1px solid var(--c-card-border)", borderRadius: "16px", padding: "12px", background: "var(--c-panel)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", marginBottom: "10px" }}>
                <div style={{ minWidth: 0 }}>
                  <strong style={{ display: "block", fontSize: "var(--shop-small)", color: "var(--c-text-title)", lineHeight: 1.25 }}>物流時間模擬</strong>
                  <span style={{ display: "block", fontSize: "var(--shop-caption)", color: "var(--c-text)", marginTop: "3px", lineHeight: 1.35 }}>新訂單會在該範圍內自動到貨</span>
                </div>
                <button type="button" onClick={resetDeliveryDraft} style={{ flex: "0 0 auto", border: "1px solid var(--c-card-border)", background: "var(--ui-surface)", color: "var(--c-text)", borderRadius: "14px", padding: "7px 10px", fontSize: "var(--shop-caption)" }}>預設</button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: "6px", minWidth: 0 }}>
                  <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)" }}>最短到貨（分鐘）</span>
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    value={promptDrafts.deliveryMinMinutes}
                    onChange={event => updateDeliveryDraft("deliveryMinMinutes", event.target.value)}
                    style={{ width: "100%", minWidth: 0, height: "34px", border: "1px solid var(--c-card-border)", borderRadius: "12px", padding: "0 10px", fontSize: "var(--shop-small)", color: "var(--c-text-title)", outline: "none" }}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: "6px", minWidth: 0 }}>
                  <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)" }}>最長到貨（分鐘）</span>
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    value={promptDrafts.deliveryMaxMinutes}
                    onChange={event => updateDeliveryDraft("deliveryMaxMinutes", event.target.value)}
                    style={{ width: "100%", minWidth: 0, height: "34px", border: "1px solid var(--c-card-border)", borderRadius: "12px", padding: "0 10px", fontSize: "var(--shop-small)", color: "var(--c-text-title)", outline: "none" }}
                  />
                </label>
              </div>
              </div>
            )}
            <div style={{ display: "flex", gap: "10px", justifyContent: "space-between", marginTop: "14px" }}>
              <button type="button" onClick={settingsTab === "prompts" ? resetPromptDraft : resetDeliveryDraft} style={{ border: "1px solid var(--c-card-border)", background: "var(--c-panel)", color: "var(--c-text)", borderRadius: "16px", padding: "9px 14px", fontSize: "var(--shop-small)" }}>
                {settingsTab === "prompts" ? "恢復預設提示詞" : "恢復預設時間"}
              </button>
              <button type="button" onClick={handleSavePrompt} style={{ border: "none", background: "var(--shop-accent)", color: "var(--shop-on-accent)", borderRadius: "16px", padding: "9px 18px", fontSize: "var(--shop-small)", fontWeight: 700 }}>儲存</button>
            </div>
          </div>
        </div>
      )}

      {confirmCheckoutOpen && (
        <div className="cp-shopping-translation-overlay" role="presentation" onClick={() => {
          setConfirmCheckoutOpen(false);
          setPaymentError(null);
        }}>
          <div className="cp-shopping-translation-sheet" role="dialog" aria-modal="true" aria-label="選擇付款方式" onClick={event => event.stopPropagation()}>
            <div className="cp-shopping-translation-head">
              <span>選擇付款方式</span>
              <button type="button" onClick={() => {
                setConfirmCheckoutOpen(false);
                setPaymentError(null);
              }}>關閉</button>
            </div>

            <div style={{ background: "var(--shop-accent-soft)", border: "1px solid color-mix(in srgb, var(--shop-accent) 14%, transparent)", borderRadius: "18px", padding: "14px 16px", marginBottom: "14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                <span style={{ fontSize: "var(--shop-caption)", color: "var(--shop-accent)", fontWeight: 700 }}>應付金額</span>
                <strong style={{ fontSize: "calc(22px*var(--app-text-scale,1))", color: "var(--c-text-title)", lineHeight: 1 }}>{priceInItemsCurrency(displayShoppingAmount(cartTotals.totalPayment), state.cartItems)}</strong>
              </div>
              <CreditCard size={24} style={{ color: "var(--shop-accent)" }} />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxHeight: "42vh", overflowY: "auto", paddingRight: "2px" }}>
              {[
                {
                  id: WALLET_BALANCE_ACCOUNT_ID,
                  title: "餘額支付",
                  description: "紅包、轉賬預設使用餘額",
                  balance: getWalletBalance(walletState),
                  icon: <CreditCard size={20} />,
                },
                ...walletState.cards.map(card => ({
                  id: card.id,
                  title: card.title,
                  description: `${getWalletCardDisplayNumber(card.maskedNumber)} · 銀行卡`,
                  balance: card.balance,
                  icon: <WalletCards size={20} />,
                })),
              ].map(source => {
                const active = selectedPaymentSource?.id === source.id;
                const insufficient = source.balance < cartTotals.totalPayment;
                return (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => {
                      setSelectedPaymentSourceId(source.id);
                      setPaymentError(null);
                    }}
                    style={{
                      width: "100%",
                      border: active ? "2px solid var(--shop-accent)" : "1px solid var(--c-card-border)",
                      background: "var(--c-panel)",
                      borderRadius: "18px",
                      padding: "14px",
                      display: "flex",
                      alignItems: "center",
                      gap: "12px",
                      textAlign: "left",
                      boxShadow: active ? "0 10px 24px color-mix(in srgb, var(--shop-accent) 12%, transparent)" : "0 4px 14px rgba(0,0,0,0.025)",
                    }}
                  >
                    <div style={{ width: "42px", height: "42px", borderRadius: "16px", background: active ? "var(--shop-accent)" : "var(--c-page-body-bg)", color: active ? "var(--shop-on-accent)" : "var(--c-text)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      {source.icon}
                    </div>
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "3px" }}>
                      <strong style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text-title)" }}>{source.title}</strong>
                      <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)" }}>{source.description} · 可用 {displayShoppingAmount(source.balance)}</span>
                    </div>
                    {insufficient ? (
                      <span style={{ fontSize: "var(--shop-caption)", color: "var(--shop-danger)", fontWeight: 700, whiteSpace: "nowrap" }}>餘額不足</span>
                    ) : active ? (
                      <Check size={18} style={{ color: "var(--shop-accent)" }} strokeWidth={3} />
                    ) : null}
                  </button>
                );
              })}
            </div>

            {paymentError || (selectedPaymentSource && !selectedPaymentSourceCanPay) ? (
              <div style={{ marginTop: "12px", borderRadius: "14px", background: "color-mix(in srgb, var(--shop-danger) 10%, transparent)", color: "var(--shop-danger)", padding: "10px 12px", display: "flex", gap: "8px", alignItems: "flex-start", fontSize: "var(--shop-small)", lineHeight: 1.4 }}>
                <AlertCircle size={15} style={{ flexShrink: 0, marginTop: "1px" }} />
                <span>{paymentError ?? "該付款方式餘額不足，無法完成付款。"}</span>
              </div>
            ) : null}

            <div style={{ display: "flex", gap: "10px", justifyContent: "space-between", marginTop: "14px" }}>
              <button type="button" onClick={() => {
                setConfirmCheckoutOpen(false);
                setPaymentError(null);
              }} style={{ flex: 1, border: "1px solid var(--c-card-border)", background: "var(--c-panel)", color: "var(--c-text)", borderRadius: "18px", padding: "12px 0", fontSize: "calc(13px*var(--app-text-scale,1))", fontWeight: 700 }}>取消</button>
              <button type="button" disabled={!selectedPaymentSource || !selectedPaymentSourceCanPay} onClick={handleCheckout} style={{ flex: 1.4, border: "none", background: selectedPaymentSource && selectedPaymentSourceCanPay ? "var(--shop-accent)" : "var(--c-card-border)", color: selectedPaymentSource && selectedPaymentSourceCanPay ? "var(--shop-on-accent)" : "var(--c-text)", borderRadius: "18px", padding: "12px 0", fontSize: "calc(13px*var(--app-text-scale,1))", fontWeight: 800 }}>確認付款</button>
            </div>
          </div>
        </div>
      )}

      {paymentRequestOpen && (
        <div className="cp-shopping-translation-overlay" role="presentation" onClick={() => {
          setPaymentRequestOpen(false);
          setPaymentRequestError(null);
        }}>
          <div
            className="cp-shopping-translation-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="選擇代付物件"
            onClick={event => event.stopPropagation()}
            style={{ maxHeight: "min(78vh, 560px)", overflow: "hidden", display: "flex", flexDirection: "column" }}
          >
            <div className="cp-shopping-translation-head" style={{ flexShrink: 0 }}>
              <span>請TA代付</span>
              <button type="button" onClick={() => {
                setPaymentRequestOpen(false);
                setPaymentRequestError(null);
              }}>關閉</button>
            </div>

            <div style={{ background: "var(--shop-accent-soft)", border: "1px solid color-mix(in srgb, var(--shop-accent) 14%, transparent)", borderRadius: "18px", padding: "14px 16px", marginBottom: "14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexShrink: 0 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: "3px", minWidth: 0 }}>
                <span style={{ fontSize: "var(--shop-caption)", color: "var(--shop-accent)", fontWeight: 700 }}>代付金額</span>
                <strong style={{ fontSize: "calc(22px*var(--app-text-scale,1))", color: "var(--c-text-title)", lineHeight: 1 }}>{priceInItemsCurrency(displayShoppingAmount(cartTotals.totalPayment), state.cartItems)}</strong>
              </div>
              <HeartHandshake size={24} style={{ color: "var(--shop-accent)" }} />
            </div>

            {paymentRequestTargets.length === 0 ? (
              <div className="cp-shopping-status cp-empty-copy" style={{ minHeight: "120px" }}>
                <p>暫無可選擇的角色</p>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px", overflowY: "auto", paddingRight: "2px", flex: "1 1 auto", minHeight: 0 }}>
                {paymentRequestTargets.map(target => {
                  const active = selectedPaymentRequestTargetId === target.id;
                  return (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() => {
                        setSelectedPaymentRequestTargetId(target.id);
                        setPaymentRequestError(null);
                      }}
                      style={{
                        width: "100%",
                        border: active ? "2px solid var(--shop-accent)" : "1px solid var(--c-card-border)",
                        background: "var(--c-panel)",
                        borderRadius: "18px",
                        padding: "14px",
                        display: "flex",
                        alignItems: "center",
                        gap: "12px",
                        textAlign: "left",
                        boxShadow: active ? "0 10px 24px color-mix(in srgb, var(--shop-accent) 12%, transparent)" : "0 4px 14px rgba(0,0,0,0.025)",
                      }}
                    >
                      <div style={{ width: "42px", height: "42px", borderRadius: "16px", background: active ? "var(--shop-accent)" : "var(--c-page-body-bg)", color: active ? "var(--shop-on-accent)" : "var(--c-text)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, overflow: "hidden" }}>
                        {target.avatar ? (
                          <img src={target.avatar} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                        ) : (
                          <span style={{ fontSize: "calc(15px*var(--app-text-scale,1))", fontWeight: 800 }}>{target.name.slice(0, 1)}</span>
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "3px" }}>
                        <strong style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text-title)" }}>{target.name}</strong>
                        <span style={{ fontSize: "var(--shop-caption)", color: "var(--c-text)" }}>傳送代付請求到聊天</span>
                      </div>
                      {active ? <Check size={18} style={{ color: "var(--shop-accent)" }} strokeWidth={3} /> : null}
                    </button>
                  );
                })}
              </div>
            )}

            {paymentRequestError ? (
              <div style={{ marginTop: "12px", borderRadius: "14px", background: "color-mix(in srgb, var(--shop-danger) 10%, transparent)", color: "var(--shop-danger)", padding: "10px 12px", display: "flex", gap: "8px", alignItems: "flex-start", fontSize: "var(--shop-small)", lineHeight: 1.4, flexShrink: 0 }}>
                <AlertCircle size={15} style={{ flexShrink: 0, marginTop: "1px" }} />
                <span>{paymentRequestError}</span>
              </div>
            ) : null}

            <div style={{ display: "flex", gap: "10px", justifyContent: "space-between", marginTop: "14px", flexShrink: 0 }}>
              <button type="button" onClick={() => {
                setPaymentRequestOpen(false);
                setPaymentRequestError(null);
              }} style={{ flex: 1, border: "1px solid var(--c-card-border)", background: "var(--c-panel)", color: "var(--c-text)", borderRadius: "18px", padding: "12px 0", fontSize: "calc(13px*var(--app-text-scale,1))", fontWeight: 700 }}>取消</button>
              <button type="button" disabled={!selectedPaymentRequestTargetId} onClick={sendPaymentRequest} style={{ flex: 1.4, border: "none", background: selectedPaymentRequestTargetId ? "var(--shop-accent)" : "var(--c-card-border)", color: selectedPaymentRequestTargetId ? "var(--shop-on-accent)" : "var(--c-text)", borderRadius: "18px", padding: "12px 0", fontSize: "calc(13px*var(--app-text-scale,1))", fontWeight: 800 }}>傳送請求</button>
            </div>
          </div>
        </div>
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
