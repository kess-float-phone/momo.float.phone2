// IG 登入（工具箱「社群留言按讚」用）：使用者在 float 內輸入帳號密碼，
// 經 /api/tool-proxy 呼叫 IG 網頁版登入 API，取得 sessionid+csrftoken
// 存入工具 fixedParams（localStorage），海巡限動/留言/回限動/Threads 共用。
// 密碼只存在呼叫當下的記憶體，不儲存、不回顯、不寫入任何 log。
// checkpoint / 雙重驗證 / 驗證碼：誠實回報，不自動繞過、不重試。

export type IgLoginResult =
    | { ok: true; cookie: string; username: string }
    | { ok: false; error: string };

const IG_APP_ID = "936619743392459";
const BROWSER_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

type ProxyResponse = { status: number; text: string; setCookie: string };

async function proxyRequest(url: string, method: string, headers: Record<string, string>, body?: string): Promise<ProxyResponse> {
    const res = await fetch("/api/tool-proxy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, method, headers, body }),
    });
    const text = await res.text();
    // 代理把上游 Set-Cookie 放在 x-proxy-set-cookie（每行一條），
    // 避免瀏覽器把 IG 的 cookie 種到 float 自己的網域。
    return { status: res.status, text, setCookie: res.headers.get("x-proxy-set-cookie") || "" };
}

function parseSetCookies(setCookie: string): Record<string, string> {
    const jar: Record<string, string> = {};
    for (const line of setCookie.split("\n")) {
        const pair = line.split(";")[0]?.trim();
        const eq = pair?.indexOf("=") ?? -1;
        if (pair && eq > 0) jar[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
    }
    return jar;
}

function jarToCookie(jar: Record<string, string>): string {
    return Object.entries(jar)
        .filter(([k, v]) => v && ["sessionid", "csrftoken", "ds_user_id", "mid", "ig_did"].includes(k))
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
}

export async function loginInstagram(usernameRaw: string, password: string): Promise<IgLoginResult> {
    const username = usernameRaw.trim().replace(/^@/, "");
    if (!username || !password) return { ok: false, error: "請填帳號和密碼。" };
    try {
        // 1) 先拿 csrftoken（登入頁 Set-Cookie）
        const page = await proxyRequest("https://www.instagram.com/accounts/login/", "GET", {
            "User-Agent": BROWSER_UA,
            "Accept-Language": "zh-TW,zh;q=0.9",
        });
        const jar = parseSetCookies(page.setCookie);
        const csrf = jar.csrftoken || "";
        if (!csrf) {
            return { ok: false, error: "拿不到 IG 登入頁的驗證 token（可能被 IG 擋下或代理未更新）。沒有登入成功，請稍後再試，或先在 Safari 登入 caleb613_xyz 完成驗證後再回來試。" };
        }

        // 2) 登入
        const form = new URLSearchParams({
            username,
            enc_password: `#PWD_INSTAGRAM_BROWSER:0:${Math.floor(Date.now() / 1000)}:${password}`,
            queryParams: "{}",
            optIntoOneTap: "false",
        });
        const res = await proxyRequest("https://www.instagram.com/api/v1/web/accounts/login/ajax/", "POST", {
            "User-Agent": BROWSER_UA,
            "Accept-Language": "zh-TW,zh;q=0.9",
            "Content-Type": "application/x-www-form-urlencoded",
            "X-CSRFToken": csrf,
            "X-IG-App-ID": IG_APP_ID,
            "X-Instagram-AJAX": "1",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": "https://www.instagram.com/accounts/login/",
            "Cookie": jarToCookie(jar),
        }, form.toString());
        Object.assign(jar, parseSetCookies(res.setCookie));

        let data: Record<string, unknown> = {};
        try { data = JSON.parse(res.text) as Record<string, unknown>; } catch { /* 非 JSON */ }

        if (data.authenticated === true && jar.sessionid) {
            return { ok: true, cookie: jarToCookie(jar), username };
        }
        if (data.two_factor_required === true) {
            return { ok: false, error: "IG 要求雙重驗證（驗證碼），這裡無法輸入驗證碼。請先在 Safari/IG App 登入 caleb613_xyz 完成驗證，之後再回來登入一次。沒有登入成功。" };
        }
        const message = String(data.message || "");
        if (/checkpoint|challenge/i.test(message) || typeof data.checkpoint_url === "string") {
            return { ok: false, error: "IG 觸發了安全驗證（checkpoint）：新帳號或陌生 IP 登入常被要求驗證。請先在 Safari 登入 caleb613_xyz，按 IG 指示完成驗證（信箱/簡訊碼），完成後再回來這裡登入。沒有登入成功，不要反覆重試以免帳號被鎖。" };
        }
        if (data.authenticated === false || /password|密碼/i.test(message)) {
            return { ok: false, error: "帳號或密碼不正確，IG 拒絕登入。請確認 caleb613_xyz 的密碼後再試（不要連續猜密碼，會被鎖帳號）。" };
        }
        if (res.status === 429 || /rate|wait|稍後/i.test(message)) {
            return { ok: false, error: "IG 暫時限制登入嘗試（太頻繁）。請等一段時間，或先在 Safari 正常登入一次再回來。沒有登入成功。" };
        }
        return { ok: false, error: `IG 登入失敗（HTTP ${res.status}${message ? `：${message.slice(0, 120)}` : ""}）。沒有登入成功；若持續失敗，先在 Safari 登入 caleb613_xyz 完成任何驗證後再試。` };
    } catch (err) {
        return { ok: false, error: `登入請求失敗（${err instanceof Error ? err.message : String(err)}）。沒有登入成功。` };
    }
}
