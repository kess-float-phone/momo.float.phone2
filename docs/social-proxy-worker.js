// 自備社群代理（Cloudflare Worker 範例）：部署後把 Worker 網址填進
// float 工具箱「社群留言按讚」的備用代理網址，IG 登入/海巡/留言改走
// Cloudflare IP，避開 Vercel 機房 IP 被 IG 429。只給自己用，勿公開分享
//（請求含 IG 登入 Cookie）。協定與 float /api/tool-proxy 相同。
export default {
  async fetch(req) {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST,OPTIONS", "Access-Control-Expose-Headers": "x-proxy-set-cookie,x-proxy-location" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const { url, method = "GET", headers = {}, body, redirect } = await req.json();
    if (!/(instagram\.com|threads\.(com|net))/.test(new URL(url).hostname)) return new Response("host not allowed", { status: 403, headers: cors });
    const upstream = await fetch(url, { method, headers, body: body ?? undefined, redirect: redirect === "manual" ? "manual" : "follow" });
    const setCookies = typeof upstream.headers.getSetCookie === "function" ? upstream.headers.getSetCookie() : [upstream.headers.get("set-cookie")].filter(Boolean);
    const out = new Headers(cors);
    out.set("x-proxy-set-cookie", encodeURIComponent(JSON.stringify(setCookies)));
    const loc = upstream.headers.get("location"); if (loc) out.set("x-proxy-location", loc);
    return new Response(await upstream.text(), { status: upstream.status, headers: out });
  },
};
