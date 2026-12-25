// 連自己的伺服器失敗時的白話說明。模型服務商的錯誤用 explainProviderError（會提到 API 設定），這裡不適用。

/** 認得是連線問題就回傳一句中文，認不得回傳 null，由呼叫方保留原文 */
export function connectionErrorText(error: unknown): string | null {
  const name = error && typeof error === "object" && "name" in error ? String((error as { name?: unknown }).name) : "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (name === "AbortError" || name === "TimeoutError") return "等太久沒有回應，再試一次";
  if (/Failed to fetch|NetworkError|Network Error|Load failed|fetch failed|network connection was lost/i.test(message)) return "連不上伺服器，先看網路，再試一次";
  return null;
}
