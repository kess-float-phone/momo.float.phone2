// Tripo 出網請求的代理感知 fetch。
// 本地 dev 時開發機常靠系統代理才能訪問 api.tripo3d.ai，而 Node 的 fetch
// 不讀代理環境變數（curl 讀，所以「curl 通、route 超時」）。這裡檢測到
// HTTPS_PROXY/HTTP_PROXY 就掛 undici ProxyAgent；線上（Netlify）無代理
// 環境變數，行為與原生 fetch 完全一致。

import { ProxyAgent, type Dispatcher } from "undici";

let dispatcher: Dispatcher | null | undefined;

function getProxyDispatcher(): Dispatcher | null {
  if (dispatcher !== undefined) return dispatcher;
  const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy
    || process.env.HTTP_PROXY || process.env.http_proxy;
  try {
    dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : null;
  } catch {
    dispatcher = null;
  }
  return dispatcher;
}

export function tripoFetch(url: string, init?: RequestInit): Promise<Response> {
  const proxy = getProxyDispatcher();
  if (!proxy) return fetch(url, init);
  return fetch(url, { ...init, dispatcher: proxy } as RequestInit);
}
