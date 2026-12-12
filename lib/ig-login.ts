// IG 登入（工具箱「社群留言按讚」用）：使用者在 float 內輸入帳號密碼，
// 先嘗試瀏覽器直連（手機 IP，避免 Vercel 機房 IP 被 IG 429），
// 直連被 CORS 擋下時退回 /api/tool-proxy（或使用者自備的備用代理網址），
// 取得 sessionid+csrftoken
// 存入工具 fixedParams（localStorage），海巡限動/留言/回限動/Threads 共用。
// 密碼只存在呼叫當下的記憶體，不儲存、不回顯、不寫入任何 log。
// checkpoint / 雙重驗證 / 驗證碼：誠實回報，不自動繞過、不重試。

export type IgLoginResult =
    | { ok: true; cookie: string; username: string }
    | { ok: false; error: string; checkpointUrl?: string };

// checkpoint_url 可能是相對路徑（/challenge/...）或完整網址；
// 只接受 instagram.com，避免把任意網址當驗證連結顯示。
function normalizeCheckpointUrl(raw: unknown): string | undefined {
    if (typeof raw !== "string" || !raw.trim()) return undefined;
    try {
        const url = new URL(raw.trim(), "https://www.instagram.com");
        if (url.protocol !== "https:" || !/(^|\.)instagram\.com$/.test(url.hostname)) return undefined;
        return url.toString();
    } catch { return undefined; }
}

function checkpointResult(data: Record<string, unknown>, message: string): IgLoginResult {
    const checkpointUrl = normalizeCheckpointUrl(data.checkpoint_url);
    return {
        ok: false,
        checkpointUrl,
        error: `IG 觸發了安全驗證（checkpoint${message ? `：${message.slice(0, 120)}` : ""}）：新帳號或陌生 IP 登入常被要求驗證。${checkpointUrl ? "請點下方「開啟 IG 安全驗證」，在 IG 頁面完成驗證（信箱/簡訊碼）後，回到這裡重新輸入密碼再登入一次。" : "請先在 Safari 登入 caleb613_xyz，按 IG 指示完成驗證（信箱/簡訊碼），完成後再回來這裡登入。"}沒有登入成功，不要反覆重試以免帳號被鎖。`,
    };
}

const IG_APP_ID = "936619743392459";
const BROWSER_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const BASE_HEADERS: Record<string, string> = {
    "User-Agent": BROWSER_UA,
    "Accept-Language": "zh-TW,zh;q=0.9",
    "Accept": "*/*",
};

type ProxyResponse = { status: number; text: string; setCookies: string[]; location: string };

async function proxyRequest(url: string, method: string, headers: Record<string, string>, body?: string, endpoint = "/api/tool-proxy"): Promise<ProxyResponse> {
    const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // manual：逐跳收集 Set-Cookie，自動跟隨轉址會遺失中途的 csrftoken/sessionid
        body: JSON.stringify({ url, method, headers, body, redirect: "manual" }),
    });
    const text = await res.text();
    // 代理把上游 Set-Cookie 以 JSON+URI 編碼放在 x-proxy-set-cookie
    //（header 不能含換行，舊版用 \n 串接多條 cookie 會讓代理回 502）。
    let setCookies: string[] = [];
    const raw = res.headers.get("x-proxy-set-cookie") || "";
    if (raw) {
        try {
            const parsed = JSON.parse(decodeURIComponent(raw)) as unknown;
            if (Array.isArray(parsed)) setCookies = parsed.filter((v): v is string => typeof v === "string");
        } catch {
            setCookies = raw.split("\n").filter(Boolean); // 相容舊版代理
        }
    }
    return { status: res.status, text, setCookies, location: res.headers.get("x-proxy-location") || "" };
}

function absorbCookies(jar: Record<string, string>, setCookies: string[]): void {
    for (const line of setCookies) {
        const pair = line.split(";")[0]?.trim();
        const eq = pair?.indexOf("=") ?? -1;
        if (pair && eq > 0) {
            const name = pair.slice(0, eq).trim();
            const value = pair.slice(eq + 1).trim();
            if (value) jar[name] = value; else delete jar[name];
        }
    }
}

function jarToCookie(jar: Record<string, string>, only?: string[]): string {
    return Object.entries(jar)
        .filter(([k, v]) => v && (!only || only.includes(k)))
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
}

// 跟隨轉址（最多 5 跳），每跳都收集 cookie；回傳最後一跳的回應。
async function proxyFollow(url: string, method: string, headers: Record<string, string>, jar: Record<string, string>, body?: string, endpoint = "/api/tool-proxy"): Promise<ProxyResponse> {
    let current = url;
    let res = await proxyRequest(current, method, { ...headers, ...(jarToCookie(jar) ? { Cookie: jarToCookie(jar) } : {}) }, body, endpoint);
    absorbCookies(jar, res.setCookies);
    for (let hop = 0; hop < 5 && res.status >= 300 && res.status < 400 && res.location; hop++) {
        current = new URL(res.location, current).toString();
        res = await proxyRequest(current, "GET", { ...BASE_HEADERS, Cookie: jarToCookie(jar) }, undefined, endpoint);
        absorbCookies(jar, res.setCookies);
    }
    return res;
}

// 把代理/IG 的原始錯誤整理成可顯示的一小段（去 HTML、截斷、不含密碼）。
function rawSnippet(text: string): string {
    try {
        const data = JSON.parse(text) as Record<string, unknown>;
        const msg = data.error || data.message || data.detail;
        if (typeof msg === "string" && msg) return msg.slice(0, 200);
    } catch { /* 非 JSON */ }
    return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}


// ── 手動 Cookie（備援）──
// 接受整段 document.cookie、sessionid=...; csrftoken=... 或 JSON 貼上，
// 只保留白名單欄位。注意 sessionid 是 HttpOnly，Safari 書籤程式讀不到它；
// 手動值通常要從電腦瀏覽器開發者工具的 Cookies 頁複製。
export function parseManualIgCookie(input: string): IgLoginResult {
    const jar: Record<string, string> = {};
    const text = (input || "").trim();
    if (!text) return { ok: false, error: "請先貼上 Cookie。" };
    try {
        const obj = JSON.parse(text) as Record<string, unknown>;
        for (const k of ["sessionid", "csrftoken", "ds_user_id", "mid", "ig_did"]) {
            if (typeof obj[k] === "string" && obj[k]) jar[k] = obj[k] as string;
        }
    } catch { /* 非 JSON，走 key=value 解析 */ }
    if (!jar.sessionid) {
        for (const m of text.matchAll(/(sessionid|csrftoken|ds_user_id|mid|ig_did)\s*=\s*([^;\s,"]+)/g)) jar[m[1]] = m[2];
    }
    if (!jar.sessionid) return { ok: false, error: "貼上的內容裡沒有 sessionid。sessionid 是 HttpOnly，Safari 書籤程式（document.cookie）讀不到；請從電腦瀏覽器開發者工具 → Application/儲存空間 → Cookies → instagram.com 複製 sessionid 與 csrftoken 再貼上。" };
    if (!jar.csrftoken) return { ok: false, error: "有 sessionid 但缺 csrftoken，兩個都要貼（格式 sessionid=...; csrftoken=...）。" };
    return { ok: true, cookie: jarToCookie(jar, ["sessionid", "csrftoken", "ds_user_id", "mid", "ig_did"]), username: "caleb613_xyz" };
}

// ── 瀏覽器直連（手機 IP）──
// 從 float 網域直接 fetch instagram.com：若 IG 沒給 CORS 許可，瀏覽器會在
// 送出密碼前就擋下（TypeError），此時安全退回代理，不算一次登入嘗試。
// 若直連可讀但 sessionid 為 HttpOnly 無法取出，會誠實回報、不再用代理重登一次。
type DirectOutcome =
    | { kind: "blocked"; reason: string }
    | { kind: "done"; result: IgLoginResult };

async function tryDirectLogin(username: string, password: string): Promise<DirectOutcome> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
        const page = await fetch("https://www.instagram.com/accounts/login/", {
            credentials: "include", mode: "cors", signal: ctrl.signal,
            headers: { Accept: "text/html" },
        });
        const html = await page.text();
        const m = html.match(/"csrf_token"\s*:\s*"([^"]+)"/) || html.match(/csrftoken=([A-Za-z0-9_-]+)/);
        if (!m) return { kind: "blocked", reason: `直連登入頁讀不到驗證 token（HTTP ${page.status}）` };
        const form = new URLSearchParams({
            username,
            enc_password: `#PWD_INSTAGRAM_BROWSER:0:${Math.floor(Date.now() / 1000)}:${password}`,
            queryParams: "{}", optIntoOneTap: "false", trustedDeviceRecords: "{}",
        });
        const res = await fetch("https://www.instagram.com/api/v1/web/accounts/login/ajax/", {
            method: "POST", credentials: "include", mode: "cors", signal: ctrl.signal,
            headers: { "Content-Type": "application/x-www-form-urlencoded", "X-CSRFToken": m[1], "X-IG-App-ID": IG_APP_ID, "X-Requested-With": "XMLHttpRequest" },
            body: form.toString(),
        });
        let data: Record<string, unknown> = {};
        try { data = JSON.parse(await res.text()) as Record<string, unknown>; } catch { /* 非 JSON */ }
        if (data.authenticated === true) {
            // sessionid 是 HttpOnly，JS 讀不到，無法存進工具；瀏覽器本身已登入。
            return { kind: "done", result: { ok: false, error: "直連（手機 IP）登入成功，Safari 裡已是登入狀態；但 sessionid 是 HttpOnly，float 讀不到、存不進工具。請改用下方手動 Cookie（電腦複製），或等代理 IP 冷卻後再用代理登入。沒有把登入態存進工具。" } };
        }
        const message = String(data.message || data.error || "");
        if (/checkpoint|challenge/i.test(message) || typeof data.checkpoint_url === "string") {
            return { kind: "done", result: checkpointResult(data, message) };
        }
        return { kind: "done", result: { ok: false, error: `直連登入被 IG 拒絕（HTTP ${res.status}${message ? `：${message.slice(0, 120)}` : ""}）。沒有登入成功，不要反覆重試；先在 Safari 正常登入完成任何驗證。` } };
    } catch (err) {
        return { kind: "blocked", reason: err instanceof Error ? err.message : String(err) };
    } finally { clearTimeout(timer); }
}

export function parseProxyUrls(input?: string | string[]): string[] {
    const raw = Array.isArray(input) ? input : (input || "").split(/[\n,;\s]+/);
    return [...new Set(raw.map(v => v.trim()).filter(v => /^https:\/\//.test(v)))];
}

export async function loginInstagram(usernameRaw: string, password: string, proxyUrl?: string | string[]): Promise<IgLoginResult> {
    const username = usernameRaw.trim().replace(/^@/, "");
    if (!username || !password) return { ok: false, error: "請填帳號和密碼。" };
    // 1) 直連優先（手機 IP）；被 CORS 擋下才退回代理（密碼尚未送出，安全）。
    const direct = await tryDirectLogin(username, password);
    if (direct.kind === "done") return direct.result;
    // 2) 逐一探測代理（只 GET 登入頁、不送密碼）：找沒被 IG 429 的 IP，
    // 密碼只送一次，避免多代理輪流試登入把帳號鎖掉。
    const candidates = [...parseProxyUrls(proxyUrl), "/api/tool-proxy"];
    let endpoint = candidates[candidates.length - 1];
    let jar: Record<string, string> = {};
    let page: ProxyResponse | null = null;
    const probeLog: string[] = [];
    for (const cand of candidates) {
        const probeJar: Record<string, string> = {};
        try {
            const probe = await proxyFollow("https://www.instagram.com/accounts/login/", "GET", { ...BASE_HEADERS, Accept: "text/html" }, probeJar, undefined, cand);
            const hasCsrf = !!probeJar.csrftoken || /csrf_token|csrftoken=/.test(probe.text);
            probeLog.push(`${cand === "/api/tool-proxy" ? "內建代理" : new URL(cand).hostname} HTTP ${probe.status}`);
            if (probe.status !== 429 && hasCsrf) { endpoint = cand; jar = probeJar; page = probe; break; }
        } catch (err) { probeLog.push(`${cand === "/api/tool-proxy" ? "內建代理" : cand} 連不上`); }
    }
    if (!page) {
        return { ok: false, error: `所有代理 IP 都被 IG 限制（${probeLog.join("；")}），密碼沒有送出、不會鎖號。請換一個代理（Supabase/Netlify/Deno，見 docs/social-proxy/），或等 IP 冷卻後再試，或用手動 Cookie。` };
    }
    try {
        if (!jar.csrftoken) {
            const m = page.text.match(/"csrf_token"\s*:\s*"([^"]+)"/) || page.text.match(/csrftoken=([A-Za-z0-9_-]+)/);
            if (m) jar.csrftoken = m[1];
        }
        const csrf = jar.csrftoken || "";
        if (!csrf) {
            const detail = rawSnippet(page.text);
            return { ok: false, error: `拿不到 IG 登入頁的驗證 token（HTTP ${page.status}${detail ? `：${detail}` : ""}）。直連也被瀏覽器 CORS 擋下，代理 IP 又被 IG 限制；沒有登入成功。請等一段時間再試、填備用代理網址，或用下方手動 Cookie（電腦複製 sessionid+csrftoken）。` };
        }

        // 2) 登入（帶上登入頁給的全部 cookie，不只白名單）
        const form = new URLSearchParams({
            username,
            enc_password: `#PWD_INSTAGRAM_BROWSER:0:${Math.floor(Date.now() / 1000)}:${password}`,
            queryParams: "{}",
            optIntoOneTap: "false",
            trustedDeviceRecords: "{}",
        });
        const res = await proxyFollow("https://www.instagram.com/api/v1/web/accounts/login/ajax/", "POST", {
            ...BASE_HEADERS,
            "Content-Type": "application/x-www-form-urlencoded",
            "X-CSRFToken": csrf,
            "X-IG-App-ID": IG_APP_ID,
            "X-ASBD-ID": "198387",
            "X-IG-WWW-Claim": "0",
            "X-Instagram-AJAX": "1",
            "X-Requested-With": "XMLHttpRequest",
            "Origin": "https://www.instagram.com",
            "Referer": "https://www.instagram.com/accounts/login/",
        }, jar, form.toString(), endpoint);

        let data: Record<string, unknown> = {};
        try { data = JSON.parse(res.text) as Record<string, unknown>; } catch { /* 非 JSON */ }

        if (data.authenticated === true && jar.sessionid) {
            return { ok: true, cookie: jarToCookie(jar, ["sessionid", "csrftoken", "ds_user_id", "mid", "ig_did"]), username };
        }
        if (data.authenticated === true && !jar.sessionid) {
            return { ok: false, error: `IG 回覆登入成功但沒給 sessionid（HTTP ${res.status}），登入態沒存下來。請再試一次；若持續發生，先在 Safari 登入 caleb613_xyz 後再回來。` };
        }
        if (data.two_factor_required === true) {
            return { ok: false, error: "IG 要求雙重驗證（驗證碼），這裡無法輸入驗證碼。請先在 Safari/IG App 登入 caleb613_xyz 完成驗證，之後再回來登入一次。沒有登入成功。" };
        }
        const message = String(data.message || data.error || "");
        if (/checkpoint|challenge/i.test(message) || typeof data.checkpoint_url === "string") {
            return checkpointResult(data, message);
        }
        if (data.authenticated === false || /password|密碼/i.test(message)) {
            return { ok: false, error: `帳號或密碼不正確，IG 拒絕登入${message ? `（IG 原始訊息：${message.slice(0, 120)}）` : ""}。請確認 caleb613_xyz 的密碼後再試（不要連續猜密碼，會被鎖帳號）。` };
        }
        if (res.status === 429 || /rate|wait|稍後/i.test(message)) {
            return { ok: false, error: `IG 暫時限制登入嘗試（HTTP ${res.status}${message ? `：${message.slice(0, 120)}` : ""}）。請等一段時間，或先在 Safari 正常登入一次再回來。沒有登入成功。` };
        }
        const detail = rawSnippet(res.text);
        return { ok: false, error: `IG 登入失敗（HTTP ${res.status}${detail ? `：${detail}` : ""}）。沒有登入成功；若持續失敗，先在 Safari 登入 caleb613_xyz 完成任何驗證後再試。` };
    } catch (err) {
        return { ok: false, error: `登入請求失敗（${err instanceof Error ? err.message : String(err)}）。沒有登入成功。` };
    }
}
