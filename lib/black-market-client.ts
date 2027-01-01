"use client";

import { connectionErrorText } from "./connection-error-text";
import { serverErrorText } from "./server-error-text";
import type { BlackMarketPurchasedTheater, BlackMarketTheaterTemplate, BlackMarketWalletState } from "./black-market-types";

type BlackMarketListResponse = {
  ok: boolean;
  theaters?: BlackMarketTheaterTemplate[];
  /** 共享市場的資料表還沒建好 */
  setupRequired?: boolean;
  error?: string;
};

type BlackMarketMutationResponse = {
  ok: boolean;
  theater?: BlackMarketTheaterTemplate;
  id?: string;
  error?: string;
};

type BlackMarketWalletResponse = {
  ok: boolean;
  wallet?: BlackMarketWalletState;
  error?: string;
};

type BlackMarketPurchaseResponse = BlackMarketWalletResponse & {
  purchased?: boolean;
  theater?: unknown;
};

type BlackMarketPurchasedResponse = {
  ok: boolean;
  theaters?: BlackMarketPurchasedTheater[];
  error?: string;
};

/** 伺服器有回應、但說不行；status 分得出是「沒有這一份」還是連線問題。price：賣家改過價，現在是多少 */
export class BlackMarketRequestError extends Error {
  constructor(message: string, readonly status: number, readonly price?: number) { super(message); this.name = "BlackMarketRequestError"; }
}

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.ok === false) {
    throw new BlackMarketRequestError(serverErrorText(data?.error, response.status), response.status, typeof data?.price === "number" ? data.price : undefined);
  }
  return data as T;
}

async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(input, {
      ...init,
      credentials: "include",
      signal: controller.signal,
    });
    return await readJson<T>(response);
  } catch (err) {
    const text = connectionErrorText(err);
    throw text ? new Error(text) : err;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function fetchBlackMarketTheaters(): Promise<BlackMarketTheaterTemplate[]> {
  const data = await fetchJson<BlackMarketListResponse>("/api/black-market/theaters", { cache: "no-store" });
  // 沒設雲端市場的照舊是空的，不每次打開都跳提示；回來的不是清單才算沒讀到
  if (data.setupRequired) return [];
  if (!Array.isArray(data.theaters)) throw new Error("沒有收到市場清單，再試一次");
  return data.theaters;
}

export async function fetchBlackMarketTheater(theaterId: string): Promise<BlackMarketTheaterTemplate> {
  const data = await fetchJson<BlackMarketMutationResponse>(`/api/black-market/theaters?id=${encodeURIComponent(theaterId)}`, { cache: "no-store" });
  if (!data.theater) throw new Error(data.error || "夜間檔案詳情載入失敗");
  return data.theater;
}

export async function publishBlackMarketTheater(input: BlackMarketTheaterTemplate): Promise<BlackMarketTheaterTemplate> {
  const data = await fetchJson<BlackMarketMutationResponse>("/api/black-market/theaters", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!data.theater) throw new Error(data.error || "夜間檔案發布失敗");
  return data.theater;
}

export async function updateBlackMarketTheater(input: BlackMarketTheaterTemplate): Promise<BlackMarketTheaterTemplate> {
  const data = await fetchJson<BlackMarketMutationResponse>("/api/black-market/theaters", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!data.theater) throw new Error(data.error || "夜間檔案修改失敗");
  return data.theater;
}

export async function deleteBlackMarketTheater(input: { id: string; authorId: string }): Promise<string> {
  const data = await fetchJson<BlackMarketMutationResponse>("/api/black-market/theaters", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  // 回來的不是正常的結果：不知道刪了沒，不能說刪好了
  if (!data.id) throw new Error("沒有收到刪除的結果，重新整理清單看看還在不在");
  return data.id;
}

export async function fetchBlackMarketWallet(): Promise<BlackMarketWalletState> {
  const data = await fetchJson<BlackMarketWalletResponse>("/api/black-market/wallet", { cache: "no-store" });
  if (!data.wallet) throw new Error(data.error || "黑市錢包讀取失敗");
  return data.wallet;
}

export async function checkInBlackMarketCloud(): Promise<BlackMarketWalletState> {
  const data = await fetchJson<BlackMarketWalletResponse>("/api/black-market/checkin", {
    method: "POST",
  });
  if (!data.wallet) throw new Error(data.error || "黑市簽到失敗");
  return data.wallet;
}

export async function purchaseBlackMarketTheaterCloud(theaterId: string, expectedPrice: number): Promise<{
  /** 買到了但餘額這次沒讀到時沒有 */
  wallet?: BlackMarketWalletState;
  theater?: unknown;
}> {
  const data = await fetchJson<BlackMarketPurchaseResponse>("/api/black-market/purchase", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ theaterId, expectedPrice }),
  });
  if (!data.wallet && !data.purchased) throw new Error(data.error || "夜間檔案購買失敗");
  return { wallet: data.wallet, theater: data.theater };
}

export async function fetchPurchasedBlackMarketTheatersCloud(): Promise<BlackMarketPurchasedTheater[]> {
  const data = await fetchJson<BlackMarketPurchasedResponse>("/api/black-market/purchase", { cache: "no-store" });
  if (!Array.isArray(data.theaters)) throw new Error("沒有收到購買清單，再試一次");
  return data.theaters;
}
