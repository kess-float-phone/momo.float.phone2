// IG 登入（工具箱「社群留言按讚」用）：經代理（預設 /api/tool-proxy，東京 hnd1）
// 走 mobile 私有 API 登入，checkpoint/challenge 也在 float 內經同一個代理完成
// （寄驗證碼到帳號 Gmail → 使用者輸入碼），不叫使用者去 Safari 驗證——
// 手機 IP 驗證通過不會白名單機房 IP（2026-12-12 實測）。
// 格式查證自 instagrapi（subzeroid/instagrapi）mixins/auth.py、challenge.py、
// utils/auth.py 與 dilame/instagram-private-api：
// - enc_password：#PWD_INSTAGRAM:4:<ts>:<base64([0x01][keyId][iv12][rsaLen LE16]
//   [RSA-PKCS1v1.5(隨機32B AES key)][GCM tag16][AES-256-GCM(password, AAD=ts)])>，
//   公鑰/keyId 由 launcher/sync 回應 header ig-set-password-encryption-* 取得
//   （2026-12-12 實測：qe/sync 已 404 不存在；launcher/sync 回 400
//   "No configs given" 但 header 帶公鑰+keyId）。
// - 登入 data 經 signed_body=SIGNATURE.<json> 送 POST i.instagram.com/api/v1/accounts/login/，
//   欄位 jazoest/country_codes/phone_id/enc_password/username/adid/guid/device_id/
//   google_tokens/login_attempt_count（+_csrftoken）。
// - 成功 sessionid 從 ig-set-authorization header（Bearer IGT:2:<base64 JSON>）
//   或 Set-Cookie 取得。
// - challenge：GET api_path（帶 guid/device_id/challenge_context）看 step_name；
//   private 型 POST /api/v1/challenge/... {choice:"1"=email} 後 POST {security_code}；
//   contact-form 型 GET https://i.instagram.com/challenge/... 後同路徑 POST
//   choice=1、security_code，ReviewContactPointChangeForm 再 POST choice=0。
// 注意：instagrapi 現行預設 login() 已改 CAA 流程，accounts/login/ 為 legacy
// （login_legacy）；IG 可能回 needs_upgrade 或 native_flow（instagrapi 標記需
// 官方 App 手動完成）。本實作誠實回報這類結果，不假裝成功、不自動重試。
// 所有經代理的 i.instagram.com 請求一律帶 Sec-Fetch-Mode/Site: none、
// Sec-Fetch-Dest: empty：2026-12-12 實測不帶會回 400 "SecFetch Policy
// violation."，帶了才通（si/fetch_headers/ 200、launcher/sync/ 給公鑰）。
// 密碼/驗證碼只存在呼叫當下記憶體，不儲存、不回顯、不寫入任何 log。
// 裝置識別持久化在 localStorage，之後巡邏/重登沿用同一裝置。

export type IgChallengeState = {
    endpoint: string;
    username: string;
    mode: "private" | "contact" | "two_factor";
    challengePath: string; // /challenge/...（private 型 POST 時加 /api/v1 前綴）
    jar: Record<string, string>;
    wwwClaim: string;
    twoFactorIdentifier?: string;
    codeAttempts: number;
};

export type IgLoginResult =
    | { ok: true; cookie: string; username: string }
    | {
        ok: false;
        error: string;
        checkpointUrl?: string;
        challenge?: IgChallengeState;
        challengeStage?: "send_code" | "enter_code";
    };

const MOBILE_APP_ID = "567067343352427";
const MOBILE_UA = "Instagram 449.0.0.52.84 Android (34/14; 480dpi; 1344x2992; Google/google; Pixel 8 Pro; husky; husky; en_US; 1079242191)";
const DEVICE_KEY = "float_ig_device_v1";

type IgDevice = { guid: string; phoneId: string; adid: string; androidId: string; igDid: string };

function randomHex(bytes: number): string {
    const buf = new Uint8Array(bytes);
    crypto.getRandomValues(buf);
    return [...buf].map(b => b.toString(16).padStart(2, "0")).join("");
}

function loadDevice(): IgDevice {
    try {
        const raw = localStorage.getItem(DEVICE_KEY);
        if (raw) {
            const d = JSON.parse(raw) as Partial<IgDevice>;
            if (d.guid && d.phoneId && d.adid && d.androidId && d.igDid) return d as IgDevice;
        }
    } catch { /* 重新產生 */ }
    const device: IgDevice = {
        guid: crypto.randomUUID(),
        phoneId: crypto.randomUUID(),
        adid: crypto.randomUUID(),
        androidId: `android-${randomHex(8)}`,
        igDid: crypto.randomUUID(),
    };
    try { localStorage.setItem(DEVICE_KEY, JSON.stringify(device)); } catch { /* ignore */ }
    return device;
}

type ProxyResponse = {
    status: number;
    text: string;
    setCookies: string[];
    location: string;
    igAuthorization: string;
    pwKeyId: string;
    pwPubKey: string;
    wwwClaim: string;
};

async function proxyRequest(url: string, method: string, headers: Record<string, string>, body?: string, endpoint = "/api/tool-proxy"): Promise<ProxyResponse> {
    const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, method, headers, body, redirect: "manual" }),
    });
    const text = await res.text();
    let setCookies: string[] = [];
    const raw = res.headers.get("x-proxy-set-cookie") || "";
    if (raw) {
        try {
            const parsed = JSON.parse(decodeURIComponent(raw)) as unknown;
            if (Array.isArray(parsed)) setCookies = parsed.filter((v): v is string => typeof v === "string");
        } catch {
            setCookies = raw.split("\n").filter(Boolean);
        }
    }
    const dec = (name: string) => {
        const v = res.headers.get(name) || "";
        try { return decodeURIComponent(v); } catch { return v; }
    };
    return {
        status: res.status,
        text,
        setCookies,
        location: res.headers.get("x-proxy-location") || "",
        igAuthorization: dec("x-proxy-ig-set-authorization"),
        pwKeyId: dec("x-proxy-ig-set-password-encryption-key-id"),
        pwPubKey: dec("x-proxy-ig-set-password-encryption-pub-key"),
        wwwClaim: dec("x-proxy-x-ig-set-www-claim"),
    };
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

// ig-set-authorization: Bearer IGT:2:<base64(JSON{ds_user_id, sessionid, ...})>
function absorbAuthorization(jar: Record<string, string>, header: string): void {
    const m = /IGT:2:([A-Za-z0-9+/=_-]+)/.exec(header || "");
    if (!m) return;
    try {
        const json = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
        const data = JSON.parse(json) as Record<string, unknown>;
        if (typeof data.sessionid === "string" && data.sessionid) jar.sessionid = data.sessionid;
        if (data.ds_user_id != null && String(data.ds_user_id)) jar.ds_user_id = String(data.ds_user_id);
    } catch { /* 忽略無法解析的 header */ }
}

function mobileHeaders(device: IgDevice, jar: Record<string, string>, wwwClaim: string): Record<string, string> {
    return {
        "User-Agent": MOBILE_UA,
        "Accept-Language": "en-US",
        "Accept": "*/*",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-IG-App-ID": MOBILE_APP_ID,
        "X-IG-App-Locale": "en_US",
        "X-IG-Device-Locale": "en_US",
        "X-IG-Mapped-Locale": "en_US",
        "X-IG-Device-ID": device.guid,
        "X-IG-Family-Device-ID": device.phoneId,
        "X-IG-Android-ID": device.androidId,
        "X-IG-Capabilities": "3brTv10=",
        "X-IG-Connection-Type": "WIFI",
        "X-FB-Connection-Type": "WIFI",
        "X-FB-HTTP-Engine": "Liger",
        "X-IG-WWW-Claim": wwwClaim || "0",
        "Sec-Fetch-Mode": "none",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Dest": "empty",
        "X-IG-Timezone-Offset": "28800",
        "Ig-Intended-User-Id": jar.ds_user_id || "0",
        ...(jar.mid ? { "X-MID": jar.mid } : {}),
        ...(jar.csrftoken ? { "X-CSRFToken": jar.csrftoken } : {}),
        ...(jarToCookie(jar) ? { Cookie: jarToCookie(jar) } : {}),
    };
}

function signedBody(data: Record<string, unknown>): string {
    return `signed_body=${encodeURIComponent(`SIGNATURE.${JSON.stringify(data)}`)}`;
}

function generateJazoest(symbols: string): string {
    let sum = 0;
    for (const ch of symbols) sum += ch.charCodeAt(0);
    return `2${sum}`;
}

function parseJson(text: string): Record<string, unknown> {
    try {
        const data = JSON.parse(text) as unknown;
        return data && typeof data === "object" ? data as Record<string, unknown> : {};
    } catch { return {}; }
}

function rawSnippet(text: string): string {
    const data = parseJson(text);
    const msg = data.error || data.message || data.detail;
    if (typeof msg === "string" && msg) return msg.slice(0, 200);
    return text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

// ── enc_password（RSA-PKCS1v1.5 + AES-256-GCM）──
// WebCrypto 不支援 RSA PKCS#1 v1.5，手工解析 SPKI DER 取 n/e 後用 BigInt 做 modexp。

function base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64.replace(/\s+/g, ""));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
}

function bytesToBase64(bytes: Uint8Array): string {
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
}

// 極簡 DER reader：回傳 [tag, contentStart, contentEnd, nextOffset]
function derRead(buf: Uint8Array, offset: number): [number, number, number, number] {
    const tag = buf[offset];
    let pos = offset + 1;
    let len = buf[pos++];
    if (len & 0x80) {
        const n = len & 0x7f;
        len = 0;
        for (let i = 0; i < n; i++) len = (len << 8) | buf[pos++];
    }
    return [tag, pos, pos + len, pos + len];
}

function parseRsaPublicKey(pemOrDerBase64: string): { n: bigint; e: bigint; keyBytes: number } {
    // header 值是 base64(PEM 文字)；也相容直接 base64(DER)
    let der: Uint8Array;
    const decoded = new TextDecoder().decode(base64ToBytes(pemOrDerBase64));
    if (decoded.includes("BEGIN")) {
        der = base64ToBytes(decoded.replace(/-----[^-]+-----/g, ""));
    } else {
        der = base64ToBytes(pemOrDerBase64);
    }
    // SPKI: SEQUENCE { SEQUENCE { OID, NULL }, BIT STRING { SEQUENCE { INTEGER n, INTEGER e } } }
    const [, spkiStart] = derRead(der, 0);
    const [, , , afterAlg] = derRead(der, spkiStart);
    const [, bitStart] = derRead(der, afterAlg);
    const [, seqStart] = derRead(der, bitStart + 1); // BIT STRING 首 byte 是 unused bits
    const [, nStart, nEnd, afterN] = derRead(der, seqStart);
    const [, eStart, eEnd] = derRead(der, afterN);
    const toBigInt = (start: number, end: number) => {
        let v = 0n;
        for (let i = start; i < end; i++) v = (v << 8n) | BigInt(der[i]);
        return v;
    };
    const n = toBigInt(nStart, nEnd);
    const e = toBigInt(eStart, eEnd);
    const keyBytes = Math.ceil(n.toString(16).length / 2);
    return { n, e, keyBytes };
}

function rsaPkcs1v15Encrypt(message: Uint8Array, pub: { n: bigint; e: bigint; keyBytes: number }): Uint8Array {
    const k = pub.keyBytes;
    const psLen = k - message.length - 3;
    if (psLen < 8) throw new Error("RSA key too small");
    const em = new Uint8Array(k);
    em[1] = 0x02;
    let filled = 0;
    while (filled < psLen) {
        const chunk = new Uint8Array(psLen - filled);
        crypto.getRandomValues(chunk);
        for (const b of chunk) {
            if (b !== 0 && filled < psLen) em[2 + filled++] = b;
        }
    }
    em[2 + psLen] = 0x00;
    em.set(message, 3 + psLen);
    let m = 0n;
    for (const b of em) m = (m << 8n) | BigInt(b);
    let result = 1n;
    let base = m % pub.n;
    let exp = pub.e;
    while (exp > 0n) {
        if (exp & 1n) result = (result * base) % pub.n;
        base = (base * base) % pub.n;
        exp >>= 1n;
    }
    const out = new Uint8Array(k);
    for (let i = k - 1; i >= 0; i--) {
        out[i] = Number(result & 0xffn);
        result >>= 8n;
    }
    return out;
}

async function encryptPassword(password: string, keyId: number, pubKeyBase64: string): Promise<string> {
    const sessionKey = new Uint8Array(32);
    const iv = new Uint8Array(12);
    crypto.getRandomValues(sessionKey);
    crypto.getRandomValues(iv);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rsaEncrypted = rsaPkcs1v15Encrypt(sessionKey, parseRsaPublicKey(pubKeyBase64));
    const aesKey = await crypto.subtle.importKey("raw", sessionKey as BufferSource, "AES-GCM", false, ["encrypt"]);
    const sealed = new Uint8Array(await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: new TextEncoder().encode(timestamp) as BufferSource },
        aesKey,
        new TextEncoder().encode(password) as BufferSource,
    ));
    // WebCrypto 輸出 ciphertext||tag；IG 格式是 tag 在 ciphertext 前
    const tag = sealed.slice(sealed.length - 16);
    const ciphertext = sealed.slice(0, sealed.length - 16);
    const payload = new Uint8Array(1 + 1 + 12 + 2 + rsaEncrypted.length + 16 + ciphertext.length);
    let pos = 0;
    payload[pos++] = 0x01;
    payload[pos++] = keyId & 0xff;
    payload.set(iv, pos); pos += 12;
    payload[pos++] = rsaEncrypted.length & 0xff;
    payload[pos++] = (rsaEncrypted.length >> 8) & 0xff;
    payload.set(rsaEncrypted, pos); pos += rsaEncrypted.length;
    payload.set(tag, pos); pos += 16;
    payload.set(ciphertext, pos);
    return `#PWD_INSTAGRAM:4:${timestamp}:${bytesToBase64(payload)}`;
}

// ── 手動 Cookie（備援，保留）──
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

export function parseProxyUrls(input?: string | string[]): string[] {
    const raw = Array.isArray(input) ? input : (input || "").split(/[\n,;\s]+/);
    return [...new Set(raw.map(v => v.trim()).filter(v => /^https:\/\//.test(v)))];
}

function successResult(jar: Record<string, string>, device: IgDevice, username: string, data: Record<string, unknown>): IgLoginResult | null {
    if (!jar.sessionid) return null;
    if (!jar.ds_user_id) {
        const loggedIn = data.logged_in_user as Record<string, unknown> | undefined;
        jar.ds_user_id = String(loggedIn?.pk ?? /^\d+/.exec(jar.sessionid)?.[0] ?? "");
    }
    if (!jar.ig_did) jar.ig_did = device.igDid;
    if (!jar.csrftoken) jar.csrftoken = randomHex(16);
    return { ok: true, cookie: jarToCookie(jar, ["sessionid", "csrftoken", "ds_user_id", "mid", "ig_did"]), username };
}

function normalizeChallengePath(raw: unknown): string {
    if (typeof raw !== "string" || !raw.trim()) return "";
    let path = raw.trim();
    try { path = new URL(path, "https://i.instagram.com").pathname; } catch { return ""; }
    if (path.startsWith("/api/v1/")) path = path.slice("/api/v1".length);
    else if (path.startsWith("/api/")) path = path.slice("/api".length);
    return path.startsWith("/challenge/") ? path : "";
}

const SEND_CODE_STEPS = ["select_verify_method", "verify_email", "select_contact_point_recovery"];
const ENTER_CODE_STEPS = ["verify_email_code", "verify_phone_code", "verify_sms_code"];

export async function loginInstagram(usernameRaw: string, password: string, proxyUrl?: string | string[]): Promise<IgLoginResult> {
    const username = usernameRaw.trim().replace(/^@/, "");
    if (!username || !password) return { ok: false, error: "請填帳號和密碼。" };
    const device = loadDevice();
    // 1) 逐一探測代理（POST launcher/sync 取密碼公鑰，不送密碼）：回應 header
    // 有公鑰+keyId 就算成功（實測 HTTP 400 "No configs given" 仍帶公鑰）；
    // 429 或拿不到公鑰就換下一個，
    // 密碼只送一次，避免多代理輪流試登入把帳號鎖掉。
    const candidates = [...parseProxyUrls(proxyUrl), "/api/tool-proxy"];
    let endpoint = "";
    let jar: Record<string, string> = {};
    let pwKeyId = NaN;
    let pwPubKey = "";
    let wwwClaim = "0";
    const probeLog: string[] = [];
    for (const cand of candidates) {
        const probeJar: Record<string, string> = {};
        try {
            const probe = await proxyRequest("https://i.instagram.com/api/v1/launcher/sync/", "POST", mobileHeaders(device, probeJar, "0"), signedBody({ id: device.guid, experiments: "" }), cand);
            absorbCookies(probeJar, probe.setCookies);
            probeLog.push(`${cand === "/api/tool-proxy" ? "內建代理" : new URL(cand).hostname} HTTP ${probe.status}`);
            if (probe.status !== 429 && probe.pwPubKey && probe.pwKeyId) {
                endpoint = cand; jar = probeJar;
                pwKeyId = parseInt(probe.pwKeyId, 10); pwPubKey = probe.pwPubKey;
                wwwClaim = probe.wwwClaim || "0";
                break;
            }
        } catch { probeLog.push(`${cand === "/api/tool-proxy" ? "內建代理" : cand} 連不上`); }
    }
    if (!endpoint || !Number.isFinite(pwKeyId)) {
        return { ok: false, error: `代理探測失敗（${probeLog.join("；")}），拿不到 IG 密碼公鑰或 IP 被限制；密碼沒有送出、不會鎖號。備用代理需轉發 ig-set-password-encryption-* header，否則請清空備用代理用內建代理，或等 IP 冷卻後再試。` };
    }
    try {
        // 2) mobile 登入（密碼只送這一次）
        const encPassword = await encryptPassword(password, pwKeyId, pwPubKey);
        const data: Record<string, unknown> = {
            jazoest: generateJazoest(device.phoneId),
            country_codes: '[{"country_code":"1","source":["default"]}]',
            phone_id: device.phoneId,
            enc_password: encPassword,
            username,
            adid: device.adid,
            guid: device.guid,
            device_id: device.androidId,
            google_tokens: "[]",
            login_attempt_count: "0",
            ...(jar.csrftoken ? { _csrftoken: jar.csrftoken } : {}),
        };
        const res = await proxyRequest("https://i.instagram.com/api/v1/accounts/login/", "POST", mobileHeaders(device, jar, wwwClaim), signedBody(data), endpoint);
        absorbCookies(jar, res.setCookies);
        absorbAuthorization(jar, res.igAuthorization);
        if (res.wwwClaim) wwwClaim = res.wwwClaim;
        const body = parseJson(res.text);
        const message = String(body.message || body.error_type || "");

        const ok = successResult(jar, device, username, body);
        if (ok && (body.status === "ok" || body.logged_in_user)) return ok;

        if (body.two_factor_required === true) {
            const info = (body.two_factor_info || {}) as Record<string, unknown>;
            return {
                ok: false,
                error: "IG 要求雙重驗證。請輸入驗證碼（驗證器 App 或簡訊）後送出，不要反覆重試。",
                challengeStage: "enter_code",
                challenge: {
                    endpoint, username, mode: "two_factor", challengePath: "",
                    jar, wwwClaim, codeAttempts: 0,
                    twoFactorIdentifier: typeof info.two_factor_identifier === "string" ? info.two_factor_identifier : undefined,
                },
            };
        }

        const challengeObj = (body.challenge || {}) as Record<string, unknown>;
        const challengePath = normalizeChallengePath(challengeObj.api_path || body.checkpoint_url);
        if (challengePath && /challenge|checkpoint/i.test(message || "challenge_required")) {
            return await startChallenge(endpoint, username, device, jar, wwwClaim, challengePath, challengeObj);
        }
        if (/bad_password|incorrect/i.test(message)) {
            return { ok: false, error: `帳號或密碼不正確，IG 拒絕登入${message ? `（IG 原始訊息：${message.slice(0, 120)}）` : ""}。請確認密碼後再試，不要連續猜密碼，會被鎖帳號。` };
        }
        if (res.status === 429 || /rate|wait|please_wait/i.test(message)) {
            return { ok: false, error: `IG 暫時限制登入嘗試（HTTP ${res.status}${message ? `：${message.slice(0, 120)}` : ""}）。請等一段時間冷卻後再試，不要反覆按登入。沒有登入成功。` };
        }
        if (/needs_upgrade/i.test(message)) {
            return { ok: false, error: "IG 要求升級登入流程（needs_upgrade），舊版 mobile 登入被拒。沒有登入成功、不要反覆重試；這需要改走新版 CAA 登入流程才能解。" };
        }
        const detail = rawSnippet(res.text);
        return { ok: false, error: `IG 登入失敗（HTTP ${res.status}${detail ? `：${detail}` : ""}）。沒有登入成功，不要反覆重試以免帳號被鎖。` };
    } catch (err) {
        return { ok: false, error: `登入請求失敗（${err instanceof Error ? err.message : String(err)}）。沒有登入成功。` };
    }
}

// GET challenge 看 step_name，決定 private 型還是 contact-form 型（instagrapi challenge_resolve）。
async function startChallenge(
    endpoint: string, username: string, device: IgDevice,
    jar: Record<string, string>, wwwClaim: string,
    challengePath: string, challengeObj: Record<string, unknown>,
): Promise<IgLoginResult> {
    const base: IgChallengeState = { endpoint, username, mode: "contact", challengePath, jar, wwwClaim, codeAttempts: 0 };
    try {
        const parts = challengePath.split("/");
        const userId = parts[2] || "";
        const nonce = parts[3] || "";
        const context = typeof challengeObj.challenge_context === "string" && challengeObj.challenge_context
            ? challengeObj.challenge_context
            : JSON.stringify({ step_name: "", nonce_code: nonce, user_id: Number(userId) || userId, is_stateless: false });
        const params = new URLSearchParams({ guid: device.guid, device_id: device.androidId, challenge_context: context });
        const res = await proxyRequest(`https://i.instagram.com/api/v1${challengePath}?${params.toString()}`, "GET", mobileHeaders(device, jar, wwwClaim), undefined, endpoint);
        absorbCookies(jar, res.setCookies);
        absorbAuthorization(jar, res.igAuthorization);
        if (res.wwwClaim) wwwClaim = res.wwwClaim;
        const body = parseJson(res.text);
        const step = String(body.step_name || "");
        if (SEND_CODE_STEPS.includes(step) || ENTER_CODE_STEPS.includes(step)) {
            return {
                ok: false,
                error: ENTER_CODE_STEPS.includes(step)
                    ? "IG 要求安全驗證，驗證碼可能已寄出。請到他的 Gmail 收碼，輸入後送出。"
                    : "IG 要求安全驗證。按下方按鈕把驗證碼寄到他的 Gmail，再輸入碼送出（全程經同一個代理，不要去 Safari 驗證）。",
                challengeStage: ENTER_CODE_STEPS.includes(step) ? "enter_code" : "send_code",
                challenge: { ...base, mode: "private", jar, wwwClaim },
            };
        }
        if (body.action === "close" && body.status === "ok") {
            const ok = successResult(jar, device, username, body);
            if (ok) return ok;
            return { ok: false, error: "IG 安全驗證似乎已通過，但沒給登入態。請重新輸入密碼登入一次（同一裝置、同代理，不要連按）。" };
        }
        // 非 private step：走 contact-form 型（webview 表單），含 native_flow 的情況；
        // instagrapi 把 native_flow 標記為需官方 App 手動，此路徑未實測、失敗會誠實回報。
        return {
            ok: false,
            error: "IG 要求安全驗證。按下方按鈕把驗證碼寄到他的 Gmail，再輸入碼送出（全程經同一個代理，不要去 Safari 驗證）。",
            challengeStage: "send_code",
            challenge: { ...base, jar, wwwClaim },
        };
    } catch (err) {
        return { ok: false, error: `IG 要求安全驗證，但讀取驗證步驟失敗（${err instanceof Error ? err.message : String(err)}）。不要反覆登入，等一段時間再試一次。` };
    }
}

async function sha256Hex(text: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text) as BufferSource);
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// contact-form 型請求 headers（instagrapi challenge_resolve_contact_form 的 webview 模擬）
async function contactHeaders(state: IgChallengeState, device: IgDevice): Promise<Record<string, string>> {
    const ajaxSeed = `#PWD_INSTAGRAM_BROWSER:0:${Math.floor(Date.now() / 1000)}:`;
    const instagramAjax = (await sha256Hex(ajaxSeed)).slice(0, 12);
    return {
        "User-Agent": `Mozilla/5.0 (Linux; Android 8.0.0; MI 5s Build/OPR1.170623.032; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/80.0.3987.149 Mobile Safari/537.36 ${MOBILE_UA}`,
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        "X-CSRFToken": state.jar.csrftoken || "",
        "X-IG-App-ID": MOBILE_APP_ID,
        "X-IG-WWW-Claim": state.wwwClaim || "0",
        "X-Instagram-AJAX": instagramAjax,
        "Sec-Fetch-Mode": "none",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Dest": "empty",
        "Referer": `https://i.instagram.com${state.challengePath}`,
        ...(jarToCookie(state.jar) ? { Cookie: jarToCookie(state.jar) } : {}),
    };
}

function absorb(state: IgChallengeState, res: ProxyResponse): void {
    absorbCookies(state.jar, res.setCookies);
    absorbAuthorization(state.jar, res.igAuthorization);
    if (res.wwwClaim) state.wwwClaim = res.wwwClaim;
}

// 按「寄驗證碼到他的 Gmail」：POST choice=1（email），只送一次、不自動重試。
export async function sendIgChallengeEmailCode(state: IgChallengeState): Promise<IgLoginResult> {
    const device = loadDevice();
    try {
        let res: ProxyResponse;
        if (state.mode === "private") {
            res = await proxyRequest(
                `https://i.instagram.com/api/v1${state.challengePath}`, "POST",
                mobileHeaders(device, state.jar, state.wwwClaim),
                signedBody({ choice: "1" }), state.endpoint,
            );
        } else {
            // contact-form：先 GET 表單頁拿 cookie，再 POST choice
            const page = await proxyRequest(`https://i.instagram.com${state.challengePath}`, "GET", await contactHeaders(state, device), undefined, state.endpoint);
            absorb(state, page);
            if (page.status === 429) {
                return { ok: false, error: "IG 暫時限制這個 IP（HTTP 429），驗證碼沒有寄出。請等冷卻後再試，不要連按。", challenge: state, challengeStage: "send_code" };
            }
            res = await proxyRequest(
                `https://i.instagram.com${state.challengePath}`, "POST",
                await contactHeaders(state, device),
                new URLSearchParams({ choice: "1" }).toString(), state.endpoint,
            );
        }
        absorb(state, res);
        const body = parseJson(res.text);
        const challenge = (body.challenge || body) as Record<string, unknown>;
        const challengeType = String(challenge.challengeType || "");
        const step = String(body.step_name || "");
        if (res.status === 429) {
            return { ok: false, error: "IG 暫時限制這個 IP（HTTP 429），驗證碼可能沒寄出。請等冷卻，不要連按寄碼。", challenge: state, challengeStage: "send_code" };
        }
        if (challengeType === "VerifyEmailCodeForm" || ENTER_CODE_STEPS.includes(step) || body.status === "ok") {
            return {
                ok: false,
                error: "驗證碼已寄到他的 Gmail。請輸入碼後送出（碼不要傳給別人）。",
                challenge: state, challengeStage: "enter_code",
            };
        }
        const detail = rawSnippet(res.text);
        return {
            ok: false,
            error: `寄驗證碼失敗（HTTP ${res.status}${challengeType ? `，步驟 ${challengeType}` : ""}${detail ? `：${detail}` : ""}）。IG 可能要求用官方 App 完成驗證；不要連按寄碼，等冷卻後再試或改用手動 Cookie。`,
            challenge: state, challengeStage: "send_code",
        };
    } catch (err) {
        return { ok: false, error: `寄驗證碼請求失敗（${err instanceof Error ? err.message : String(err)}）。不要連按，等一下再試。`, challenge: state, challengeStage: "send_code" };
    }
}

// 輸入驗證碼送出：POST security_code（two_factor 型走 accounts/two_factor_login/）。
export async function submitIgChallengeCode(state: IgChallengeState, codeRaw: string): Promise<IgLoginResult> {
    const code = codeRaw.trim().replace(/\s+/g, "");
    if (!code) return { ok: false, error: "請先輸入驗證碼。", challenge: state, challengeStage: "enter_code" };
    if (state.codeAttempts >= 3) {
        return { ok: false, error: "驗證碼已試太多次，為避免帳號被鎖先停手。請等一段時間後重新登入一次。" };
    }
    state.codeAttempts += 1;
    const device = loadDevice();
    try {
        let res: ProxyResponse;
        if (state.mode === "two_factor") {
            res = await proxyRequest(
                "https://i.instagram.com/api/v1/accounts/two_factor_login/", "POST",
                mobileHeaders(device, state.jar, state.wwwClaim),
                signedBody({
                    verification_code: code,
                    phone_id: device.phoneId,
                    _csrftoken: state.jar.csrftoken || "",
                    two_factor_identifier: state.twoFactorIdentifier || "",
                    username: state.username,
                    trust_this_device: "0",
                    guid: device.guid,
                    device_id: device.androidId,
                    waterfall_id: crypto.randomUUID(),
                    verification_method: "3",
                }),
                state.endpoint,
            );
        } else if (state.mode === "private") {
            res = await proxyRequest(
                `https://i.instagram.com/api/v1${state.challengePath}`, "POST",
                mobileHeaders(device, state.jar, state.wwwClaim),
                signedBody({ security_code: code }), state.endpoint,
            );
        } else {
            res = await proxyRequest(
                `https://i.instagram.com${state.challengePath}`, "POST",
                await contactHeaders(state, device),
                new URLSearchParams({ security_code: code }).toString(), state.endpoint,
            );
        }
        absorb(state, res);
        let body = parseJson(res.text);
        let challenge = (body.challenge || body) as Record<string, unknown>;
        let challengeType = String(challenge.challengeType || "");
        let step = String(body.step_name || "");

        // 最後一步：確認帳號資料（choice=0）
        if (step === "review_contact_point_change" || challengeType === "ReviewContactPointChangeForm") {
            if (state.mode === "private") {
                res = await proxyRequest(
                    `https://i.instagram.com/api/v1${state.challengePath}`, "POST",
                    mobileHeaders(device, state.jar, state.wwwClaim),
                    signedBody({ choice: "0" }), state.endpoint,
                );
            } else {
                const ajaxSeed = `#PWD_INSTAGRAM_BROWSER:0:${Math.floor(Date.now() / 1000)}:`;
                res = await proxyRequest(
                    `https://i.instagram.com${state.challengePath}`, "POST",
                    await contactHeaders(state, device),
                    new URLSearchParams({
                        choice: "0",
                        enc_new_password1: ajaxSeed, new_password1: "",
                        enc_new_password2: ajaxSeed, new_password2: "",
                    }).toString(), state.endpoint,
                );
            }
            absorb(state, res);
            body = parseJson(res.text);
            challenge = (body.challenge || body) as Record<string, unknown>;
            challengeType = String(challenge.challengeType || "");
            step = String(body.step_name || "");
        }

        const ok = successResult(state.jar, device, state.username, body);
        if (ok) return ok;
        if (body.action === "close" || body.type === "CHALLENGE_REDIRECTION" || challenge.type === "CHALLENGE_REDIRECTION") {
            return { ok: false, error: "安全驗證已通過（經同一個代理完成），但 IG 沒直接給登入態。請重新輸入密碼登入一次（同一裝置、同代理），這次應該能直接進去；不要連按。" };
        }
        if (res.status === 429) {
            return { ok: false, error: "IG 暫時限制這個 IP（HTTP 429）。先停手等冷卻，不要再送碼或登入。", challenge: state, challengeStage: "enter_code" };
        }
        const errors = Array.isArray(challenge.errors) ? challenge.errors.map(String).join(" ") : "";
        if (/check the code|incorrect|invalid/i.test(errors) || /check the code/i.test(String(body.message || ""))) {
            return { ok: false, error: "驗證碼不正確或已過期。請確認 Gmail 最新一封的碼再輸入（最多試 3 次）。", challenge: state, challengeStage: "enter_code" };
        }
        const detail = rawSnippet(res.text);
        return {
            ok: false,
            error: `驗證未完成（HTTP ${res.status}${step ? `，步驟 ${step}` : ""}${challengeType ? `，${challengeType}` : ""}${detail ? `：${detail}` : ""}）。沒有登入成功，不要反覆重試。`,
            challenge: state, challengeStage: "enter_code",
        };
    } catch (err) {
        return { ok: false, error: `送出驗證碼失敗（${err instanceof Error ? err.message : String(err)}）。`, challenge: state, challengeStage: "enter_code" };
    }
}
