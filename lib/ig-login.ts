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
// 2026-12-12 實測：legacy accounts/login/ 對此帳號/IP 回 HTTP 400
// needs_upgrade（"Your version of Instagram is out of date"），UA 已是
// instagrapi 2026-10 預設 profile 449.0.0.52.84，故改走 CAA/Bloks 為主要
// 路徑（instagrapi 3.2.26 mixins/bloks.py、attestation.py、auth.py login()）：
// USDID P-256 身分產生+註冊（b.i.instagram.com/graphql_www
// IGUSDIDRegistrationMutation）→ process_client_data_and_redirect 取 aac →
// attestation/create_android_keystore/ 取 challenge_nonce（X-IG-Attest-Params
// 用 keystore-unavailable 狀態 errors [-1013]，instagrapi 同款）→
// oauth.token.fetch 預檢 → send_login_request（text_input_id 為
// <4 hex>ig:81/:82，enc_password 同 #PWD_INSTAGRAM:4:）。
// 成功 sessionid 在回應 layout.bloks_payload.action 內嵌 JSON 的
// login_response/headers/cookies，或 Set-Cookie/ig-set-authorization。
// CAA 驗證兩型：AP profile-code（ap.two_step_verification entrypoint →
// code_entry → code_entry_async 送碼，碼寄帳號信箱）與 two_step 2FA
// （entrypoint → method_picker → select_method totp/sms/backup_codes →
// verify_code）。CAA 回 CAA_LOGIN_FALLBACK marker 時才接 legacy 一次
// （instagrapi login() 同款）；除此之外不自動重試。
// 2026-12-12 無密碼探測（經東京代理）：process_client_data 回 200 且帶 aac、
// attestation nonce 回 200、graphql_www endpoint 存在（假 token 回錯誤，
// 符合預期）。未用真帳號實測。
// 所有經代理的 i.instagram.com 請求一律帶 Sec-Fetch-Mode/Site: none、
// Sec-Fetch-Dest: empty：2026-12-12 實測不帶會回 400 "SecFetch Policy
// violation."，帶了才通（si/fetch_headers/ 200、launcher/sync/ 給公鑰）。
// 密碼/驗證碼只存在呼叫當下記憶體，不儲存、不回顯、不寫入任何 log。
// 裝置識別持久化在 localStorage，之後巡邏/重登沿用同一裝置。

export type IgChallengeState = {
    endpoint: string;
    username: string;
    mode: "private" | "contact" | "two_factor" | "caa_ap" | "caa_two_step";
    challengePath: string; // /challenge/...（private 型 POST 時加 /api/v1 前綴）
    jar: Record<string, string>;
    wwwClaim: string;
    twoFactorIdentifier?: string;
    codeAttempts: number;
    // CAA 專用：aac 與 AP 兩步驗證 submit context / two_step context。
    // 這些是 IG 發的一次性流程 token，只存在記憶體 state、不儲存。
    caaAac?: string;
    caaSubmitContext?: string;
    twoStepContext?: string;
    smsTwoFactorOn?: boolean;
    totpTwoFactorOn?: boolean;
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

type IgDevice = {
    guid: string; phoneId: string; adid: string; androidId: string; igDid: string;
    // CAA USDID 身分（P-256 簽章金鑰 JWK，與登入態同存 localStorage）
    usdid?: string;
    usdidPrivateJwk?: JsonWebKey;
    usdidRegistered?: boolean;
};

// instagrapi config.APP_SETTINGS["449.0.0.52.84"]，與 MOBILE_UA 版本必須一致
const BLOKS_VERSIONING_ID = "799db3e387d7a21a19c72918b8698b6cd28a1516ade363792c100ed45a0f9f0b";
const CAA_DOMAIN = "b.i.instagram.com";
const USDID_REGISTRATION_CLIENT_DOC_ID = "124930351917786857261002920888";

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

function saveDevice(device: IgDevice): void {
    try { localStorage.setItem(DEVICE_KEY, JSON.stringify(device)); } catch { /* ignore */ }
}

function sleep(ms: number): Promise<void> {
    return new Promise<void>(resolve => setTimeout(resolve, ms));
}

// CAA 登入步驟間的抖動間隔（2–5 秒）：避免六個請求在幾秒內連打，
// 被 IG 當成自動化限流（2026-12-12 首次 CAA 實測在 send_login_request 拿 429）。
// 只是放慢節奏，不重試、不改變請求內容；已註冊的 USDID 仍跳過註冊。
async function caaPace(): Promise<void> {
    await sleep(2000 + Math.random() * 3000);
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
    mid: string;
    // IG 429 的 Retry-After（秒數或 HTTP 日期），由 tool-proxy 以 x-proxy-retry-after 轉發
    retryAfter: string;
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
        mid: dec("x-proxy-ig-set-x-mid"),
        retryAfter: res.headers.get("x-proxy-retry-after") || "",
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
        "X-Bloks-Version-Id": BLOKS_VERSIONING_ID,
        "X-Bloks-Is-Layout-RTL": "false",
        "X-Bloks-Is-Panorama-Enabled": "true",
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

// ── CAA/Bloks 登入（instagrapi 3.2.26 mixins/bloks.py、attestation.py）──

function b64url(bytes: Uint8Array): string {
    return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function usdidKeys(device: IgDevice): Promise<{ privateKey: CryptoKey; spki: Uint8Array }> {
    if (device.usdid && device.usdidPrivateJwk) {
        const privateKey = await crypto.subtle.importKey(
            "jwk", device.usdidPrivateJwk, { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"],
        );
        const pubJwk: JsonWebKey = { kty: "EC", crv: "P-256", x: device.usdidPrivateJwk.x, y: device.usdidPrivateJwk.y };
        const publicKey = await crypto.subtle.importKey(
            "jwk", pubJwk, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"],
        );
        const spki = new Uint8Array(await crypto.subtle.exportKey("spki", publicKey));
        return { privateKey, spki };
    }
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    device.usdid = crypto.randomUUID();
    device.usdidPrivateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    device.usdidRegistered = false;
    saveDevice(device);
    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
    return { privateKey: pair.privateKey, spki };
}

// WebCrypto ECDSA 輸出 raw r||s；instagrapi 用 DER（fips-186-3）
function ecdsaRawToDer(raw: Uint8Array): Uint8Array {
    const ints: Uint8Array[] = [];
    for (const part of [raw.slice(0, 32), raw.slice(32, 64)]) {
        let v = part;
        while (v.length > 1 && v[0] === 0) v = v.slice(1);
        if (v[0] & 0x80) v = Uint8Array.from([0, ...v]);
        ints.push(Uint8Array.from([0x02, v.length, ...v]));
    }
    const body = Uint8Array.from([...ints[0], ...ints[1]]);
    return Uint8Array.from([0x30, body.length, ...body]);
}

async function usdidSign(device: IgDevice, message: string): Promise<Uint8Array> {
    const { privateKey } = await usdidKeys(device);
    const raw = new Uint8Array(await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(message) as BufferSource,
    ));
    return ecdsaRawToDer(raw);
}

async function usdidHeader(device: IgDevice): Promise<string> {
    await usdidKeys(device);
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const signedPart = `${device.usdid}.${expiresAt}`;
    return `${signedPart}.${b64url(await usdidSign(device, signedPart))}`;
}

async function caaHeaders(
    device: IgDevice, jar: Record<string, string>, wwwClaim: string,
    extra: Record<string, string> = {},
): Promise<Record<string, string>> {
    return {
        ...mobileHeaders(device, jar, wwwClaim),
        "X-Meta-Usdid": await usdidHeader(device),
        ...extra,
    };
}

function bloksBody(params: Record<string, unknown>, device: IgDevice): string {
    return new URLSearchParams({
        params: JSON.stringify(params),
        _uuid: device.guid,
        bk_client_context: JSON.stringify({ bloks_version: BLOKS_VERSIONING_ID, styles_id: "instagram" }),
        bloks_versioning_id: BLOKS_VERSIONING_ID,
    }).toString();
}

type CaaCall = { res: ProxyResponse; body: Record<string, unknown> };

async function bloksRequest(
    endpoint: string, device: IgDevice, jar: Record<string, string>, wwwClaim: string,
    kind: "async_action" | "apps", action: string, params: Record<string, unknown>,
    domain: string = CAA_DOMAIN, extraHeaders: Record<string, string> = {},
): Promise<CaaCall> {
    const headers = await caaHeaders(device, jar, wwwClaim, {
        ...(kind === "async_action" ? { "X-FB-Friendly-Name": `IgApi: bloks/async_action/${action}/` } : {}),
        ...extraHeaders,
    });
    const res = await proxyRequest(
        `https://${domain}/api/v1/bloks/${kind}/${action}/`, "POST", headers, bloksBody(params, device), endpoint,
    );
    absorbCookies(jar, res.setCookies);
    absorbAuthorization(jar, res.igAuthorization);
    if (res.mid) jar.mid = res.mid;
    return { res, body: parseJson(res.text) };
}

function collectStrings(value: unknown, output: string[]): void {
    if (typeof value === "string") output.push(value);
    else if (Array.isArray(value)) for (const child of value) collectStrings(child, output);
    else if (value && typeof value === "object") for (const child of Object.values(value)) collectStrings(child, output);
}

function bloksAllText(body: Record<string, unknown>): string {
    const strings: string[] = [];
    collectStrings(body, strings);
    return strings.join("\n");
}

function extractAac(body: Record<string, unknown>): string {
    const layout = (body.layout || {}) as Record<string, unknown>;
    const payload = (layout.bloks_payload || {}) as Record<string, unknown>;
    const data = Array.isArray(payload.data) ? payload.data : [];
    for (const node of data) {
        const nodeData = (node as Record<string, unknown>)?.data as Record<string, unknown> | undefined;
        if (!nodeData || nodeData.key !== "CAA_ACCOUNT_ACCESS_CONTEXT:aac") continue;
        if (typeof nodeData.initial === "string" && nodeData.initial.trim()) return nodeData.initial;
        if (typeof nodeData.initial_lispy === "string" && nodeData.initial_lispy) {
            const value = extractFirstJsonString(nodeData.initial_lispy, 0);
            if (value) return value;
        }
    }
    return "";
}

// 以下 expression 解析移植自 instagrapi _bloks_parenthesized_expression /
// _bloks_expression_items / _bloks_extract_context_value。
function parenthesizedExpression(value: string, start: number): string {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < value.length; i++) {
        const ch = value[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') inString = true;
        else if (ch === "(") depth++;
        else if (ch === ")") {
            depth--;
            if (depth === 0) return value.slice(start, i + 1);
        }
    }
    return "";
}

function jsonStringAt(value: string, start: number): { value: string; end: number } | null {
    if (value[start] !== '"') return null;
    let escaped = false;
    for (let i = start + 1; i < value.length; i++) {
        const ch = value[i];
        if (escaped) { escaped = false; continue; }
        if (ch === "\\") { escaped = true; continue; }
        if (ch === '"') {
            try { return { value: JSON.parse(value.slice(start, i + 1)) as string, end: i + 1 }; }
            catch { return null; }
        }
    }
    return null;
}

function extractFirstJsonString(value: string, start: number): string {
    const quote = value.indexOf('"', start);
    if (quote < 0) return "";
    return jsonStringAt(value, quote)?.value || "";
}

function expressionItems(value: string): string[] {
    if (!value.startsWith("(") || !value.endsWith(")")) return [];
    const items: string[] = [];
    let index = 1;
    while (index < value.length - 1) {
        if (/\s/.test(value[index])) { index++; continue; }
        if (value[index] === "(") {
            const item = parenthesizedExpression(value, index);
            if (!item) return [];
            items.push(item);
            index += item.length;
        } else if (value[index] === '"') {
            const parsed = jsonStringAt(value, index);
            if (!parsed) return [];
            items.push(value.slice(index, parsed.end));
            index = parsed.end;
        } else {
            const atom = /^[^()\s"]+/.exec(value.slice(index));
            if (!atom) return [];
            items.push(atom[0]);
            index += atom[0].length;
        }
    }
    return items;
}

function extractContextValue(body: Record<string, unknown>, appId: string, contextKey: string): string {
    const strings: string[] = [];
    collectStrings(body, strings);
    const anchor = JSON.stringify(appId);
    const appReference = /(?<![_a-zA-Z0-9])com\.bloks\.[_a-zA-Z0-9.]+/g;
    for (const text of strings) {
        let from = 0;
        for (;;) {
            const found = text.indexOf(anchor, from);
            if (found < 0) break;
            from = found + anchor.length;
            const mapStart = text.indexOf("(f4i", from);
            if (mapStart < 0) continue;
            appReference.lastIndex = from;
            const nextApp = appReference.exec(text);
            if (nextApp && nextApp.index < mapStart) continue;
            let expression = parenthesizedExpression(text, mapStart);
            while (expression) {
                const items = expressionItems(expression);
                if (items.length !== 3 || items[0] !== "f4i") break;
                const keys = expressionItems(items[1]);
                const values = expressionItems(items[2]);
                if (keys[0] !== "dkc" || values[0] !== "dkc" || keys.length !== values.length) break;
                expression = "";
                for (let i = 1; i < keys.length; i++) {
                    if (!keys[i].startsWith('"')) continue;
                    let name = "";
                    try { name = JSON.parse(keys[i]) as string; } catch { continue; }
                    if (name === contextKey) {
                        if (!values[i].startsWith('"')) return "";
                        try { return JSON.parse(values[i]) as string; } catch { return ""; }
                    }
                    if (name === "server_params") expression = values[i];
                }
            }
        }
    }
    return "";
}

function findBloksValue(data: unknown, key: string): unknown {
    if (Array.isArray(data)) {
        for (const child of data) {
            const value = findBloksValue(child, key);
            if (value) return value;
        }
    } else if (data && typeof data === "object") {
        const obj = data as Record<string, unknown>;
        if (obj[key]) return obj[key];
        for (const child of Object.values(obj)) {
            const value = findBloksValue(child, key);
            if (value) return value;
        }
    } else if (typeof data === "string" && data.length < 10000 && data.includes(key)) {
        try { return findBloksValue(JSON.parse(data) as unknown, key); } catch { return null; }
    }
    return null;
}

function extractTwoStepContext(body: Record<string, unknown>): string {
    const value = findBloksValue(body, "two_step_verification_context");
    if (typeof value === "string" && value.trim()) return value.trim();
    return extractContextValue(body, "com.bloks.www.two_step_verification.entrypoint", "two_step_verification_context").trim();
}

// 移植 bloks_extract_login_response：action 字串內嵌 JSON 含
// login_response/headers/cookies。
function applyBloksLoginResponse(jar: Record<string, string>, body: Record<string, unknown>): Record<string, unknown> {
    const layout = (body.layout || {}) as Record<string, unknown>;
    const payload = (layout.bloks_payload || {}) as Record<string, unknown>;
    const action = typeof payload.action === "string" ? payload.action : "";
    let index = 0;
    while (index < action.length) {
        if (action[index] !== '"') { index++; continue; }
        const parsed = jsonStringAt(action, index);
        if (!parsed) { index++; continue; }
        index = Math.max(parsed.end, index + 1);
        if (!parsed.value.includes("login_response")) continue;
        try {
            const raw = JSON.parse(parsed.value) as Record<string, unknown>;
            const loginResponse = JSON.parse(String(raw.login_response || "{}")) as Record<string, unknown>;
            const headers = JSON.parse(String(raw.headers || "{}")) as Record<string, unknown>;
            const auth = headers["ig-set-authorization"] || headers["IG-Set-Authorization"];
            if (typeof auth === "string") absorbAuthorization(jar, auth);
            const rawCookies = typeof raw.cookies === "string" ? raw.cookies : "";
            for (const name of ["sessionid", "csrftoken", "ds_user_id", "mid", "ig_did"]) {
                const m = new RegExp(`(?:^|[;\\s])${name}=([^;\\s]+)`).exec(rawCookies.replace(/Set-Cookie:\s*/g, ";"));
                if (m) jar[name] = m[1];
            }
            return loginResponse;
        } catch { continue; }
    }
    return {};
}

function caaDeviceNetworkInfo(): Record<string, unknown> {
    return {
        active_subscriptions_info: null,
        default_subscription_info: {
            network_type: null, is_data_roaming: 1, is_esim: null, is_gsm_roaming: 0,
            is_sim_sms_capable: null, is_mobile_data_enabled: 1, sim_carrier_id: 1,
            sim_carrier_id_name: null, sim_state: 5, sim_operator: "310260",
            sim_operator_name: "T-Mobile", signal_strength: null, group_id_level_1: null,
            network_operator: "310260",
        },
        is_airplane_mode: 0, is_active_network_cellular: 0, is_device_sms_capable: 1,
        sim_count: 1, is_wifi: 1,
    };
}

async function usdidRegister(
    endpoint: string, device: IgDevice, jar: Record<string, string>, wwwClaim: string,
): Promise<boolean> {
    const { spki } = await usdidKeys(device);
    const pubB64 = bytesToBase64(spki);
    const kidDigest = new Uint8Array(await crypto.subtle.digest(
        "SHA-256", new TextEncoder().encode(pubB64) as BufferSource,
    ));
    const now = Math.floor(Date.now() / 1000);
    const payload = b64url(new TextEncoder().encode(JSON.stringify({
        sub: device.usdid, iat: now, aud: MOBILE_APP_ID, exp: now + 3600, pub: pubB64, alg: "ES256",
    })));
    const protectedPart = b64url(new TextEncoder().encode(JSON.stringify({
        typ: "JWT", alg: "ES256", kid: b64url(kidDigest), aid: MOBILE_APP_ID, ver: "1",
    })));
    const signature = b64url(await usdidSign(device, `${protectedPart}.${payload}`));
    const token = b64url(new TextEncoder().encode(JSON.stringify({
        payload, signatures: [{ protected: protectedPart, signature }],
    })));
    const variables = {
        input: {
            usdid_token: { sensitive_string_value: token },
            fdid: { sensitive_string_value: device.phoneId },
        },
    };
    const form = new URLSearchParams({
        method: "post", pretty: "false", format: "json", server_timestamps: "true",
        locale: "user", fb_api_req_friendly_name: "IGUSDIDRegistrationMutation",
        enable_canonical_naming: "true", enable_canonical_variable_overrides: "true",
        enable_canonical_naming_ambiguous_type_prefixing: "true",
        variables: JSON.stringify(variables), purpose: "fetch",
        client_doc_id: USDID_REGISTRATION_CLIENT_DOC_ID,
    });
    const headers = await caaHeaders(device, jar, wwwClaim, {
        "X-FB-Friendly-Name": "IGUSDIDRegistrationMutation",
        "X-Client-Doc-Id": USDID_REGISTRATION_CLIENT_DOC_ID,
        "X-Root-Field-Name": "usdid_registration",
        "X-Graphql-Client-Library": "pando",
    });
    const res = await proxyRequest(`https://${CAA_DOMAIN}/graphql_www`, "POST", headers, form.toString(), endpoint);
    absorbCookies(jar, res.setCookies);
    if (res.mid) jar.mid = res.mid;
    const body = parseJson(res.text);
    const data = (body.data || {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(data)) {
        if (key.includes("usdid_registration") && value && typeof value === "object") {
            const ok = (value as Record<string, unknown>).success === true;
            if (ok) { device.usdidRegistered = true; saveDevice(device); }
            return ok;
        }
    }
    return false;
}

const AP_2SV_ENTRYPOINT = "com.bloks.www.ap.two_step_verification.entrypoint_async";
const AP_2SV_CODE_ENTRY = "com.bloks.www.ap.two_step_verification.code_entry";
const AP_2SV_CODE_ENTRY_ASYNC = "com.bloks.www.ap.two_step_verification.code_entry_async";
const CAA_OFFLINE_GROUP = "caa_iteration_v3_perf_ig_4";

async function caaLogin(
    endpoint: string, username: string, password: string, device: IgDevice,
    jar: Record<string, string>, wwwClaimIn: string, pwKeyId: number, pwPubKey: string,
    legacyFallback: () => Promise<IgLoginResult>,
): Promise<IgLoginResult> {
    let wwwClaim = wwwClaimIn;
    const track = (call: CaaCall): CaaCall => {
        if (call.res.wwwClaim) wwwClaim = call.res.wwwClaim;
        return call;
    };
    const preflightFail = (detail: string): IgLoginResult => ({
        ok: false,
        error: `CAA 登入前置步驟失敗（${detail}），密碼沒有送出、不會鎖號。請等一段時間再登入一次，不要連按。`,
    });
    try {
        await usdidKeys(device);
        if (!device.usdidRegistered && !(await usdidRegister(endpoint, device, jar, wwwClaim))) {
            return preflightFail("USDID 裝置註冊未通過");
        }
        // 已註冊的 USDID 仍跳過註冊（上方的 if），這裡只放慢節奏。
        await caaPace();
        const waterfallId = crypto.randomUUID();
        const process = track(await bloksRequest(endpoint, device, jar, wwwClaim, "async_action",
            "com.bloks.www.bloks.caa.login.process_client_data_and_redirect", {
                is_from_logged_out: false, logged_out_user: "", qpl_join_id: null,
                family_device_id: device.phoneId, device_id: device.androidId,
                offline_experiment_group: CAA_OFFLINE_GROUP, waterfall_id: waterfallId,
                logout_source: "", show_internal_settings: false, last_auto_login_time: 0,
                disable_auto_login: false, qe_device_id: device.guid,
                use_auto_login_interstitial: true, disable_recursive_auto_login_interstitial: true,
                auto_login_interstitial_experiment_group_name: "", is_from_logged_in_switcher: false,
                switcher_logged_in_uid: "", account_list: [], blocked_uid: [],
                INTERNAL_INFRA_THEME: "THREE_NEUTRAL_GRAY",
                layered_homepage_experiment_group: "Deploy: Not in Experiment",
                launched_url: "", sim_phone_numbers: [], is_from_registration_reminder: false,
            }));
        if (process.res.status === 429) return preflightFail("HTTP 429，IP 被暫時限制");
        const aac = extractAac(process.body);
        if (!aac) return preflightFail(`拿不到 aac，HTTP ${process.res.status}`);
        await caaPace();

        const attestHeaders = await caaHeaders(device, jar, wwwClaim, {
            "X-FB-Friendly-Name": "IgApi: attestation/create_android_keystore/",
        });
        const attestRes = await proxyRequest(
            `https://${CAA_DOMAIN}/api/v1/attestation/create_android_keystore/`, "POST", attestHeaders,
            new URLSearchParams({ app_scoped_device_id: device.guid, key_hash: "" }).toString(), endpoint,
        );
        absorbCookies(jar, attestRes.setCookies);
        if (attestRes.mid) jar.mid = attestRes.mid;
        if (attestRes.wwwClaim) wwwClaim = attestRes.wwwClaim;
        const challengeNonce = String(parseJson(attestRes.text).challenge_nonce || "");
        if (!challengeNonce) return preflightFail(`拿不到 attestation nonce，HTTP ${attestRes.status}`);
        await caaPace();

        const oauth = track(await bloksRequest(endpoint, device, jar, wwwClaim, "async_action",
            "com.bloks.www.caa.login.oauth.token.fetch.async", {
                client_input_params: {
                    username_input: username, si_device_param_network_info: caaDeviceNetworkInfo(),
                    aac, lois_settings: { lois_token: "" }, cloud_trust_token: null,
                    zero_balance_state: "", network_bssid: null,
                },
                server_params: {
                    is_from_logged_out: 0, layered_homepage_experiment_group: "Deploy: Not in Experiment",
                    device_id: device.androidId, login_surface: "login_home", waterfall_id: waterfallId,
                    INTERNAL__latency_qpl_instance_id: Date.now(), is_platform_login: 0,
                    login_entry_point: "logged_out", INTERNAL__latency_qpl_marker_id: 36707139,
                    family_device_id: device.phoneId, offline_experiment_group: CAA_OFFLINE_GROUP,
                    access_flow_version: "pre_mt_behavior", is_from_logged_in_switcher: 0,
                    qe_device_id: device.guid,
                },
            }));
        if (oauth.res.status === 429) return preflightFail("HTTP 429，IP 被暫時限制");
        await caaPace();

        // 密碼只在這裡送出（enc_password 同 legacy 格式）
        const encPassword = await encryptPassword(password, pwKeyId, pwPubKey);
        const textInputId = `${randomHex(2)}ig`;
        const attestParams = JSON.stringify({
            attestation: [{
                version: 2, type: "keystore", errors: [-1013],
                challenge_nonce: challengeNonce, signed_nonce: "", key_hash: "",
            }],
        });
        const send = track(await bloksRequest(endpoint, device, jar, wwwClaim, "async_action",
            "com.bloks.www.bloks.caa.login.async.send_login_request", {
                client_input_params: {
                    blocked_uids: [], aac, sim_phones: [], aymh_accounts: [], network_bssid: null,
                    secure_family_device_id: "", has_granted_read_contacts_permissions: 0,
                    auth_secure_device_id: "", has_whatsapp_installed: 0,
                    si_device_param_network_info: caaDeviceNetworkInfo(), password: encPassword,
                    sso_token_map_json_string: "", block_store_machine_id: "",
                    ig_vetted_device_nonces: null, cloud_trust_token: null, event_flow: "login_manual",
                    password_contains_non_ascii: String(!/^[\x00-\x7F]*$/.test(password)),
                    client_known_key_hash: "", sso_accounts_auth_data: [], encrypted_msisdn: "",
                    has_granted_read_phone_permissions: 0, app_manager_id: "",
                    should_show_nested_nta_from_aymh: 0, device_id: device.androidId,
                    zero_balance_state: "", login_attempt_count: 1, machine_id: jar.mid || "",
                    flash_call_permission_status: {
                        READ_PHONE_STATE: "DENIED", READ_CALL_LOG: "DENIED", ANSWER_PHONE_CALLS: "DENIED",
                    },
                    accounts_list: [], gms_incoming_call_retriever_eligibility: "eligible",
                    family_device_id: device.phoneId, fb_ig_device_id: [], device_emails: [],
                    try_num: 1, lois_settings: { lois_token: "" }, event_step: "home_page",
                    headers_infra_flow_id: "", openid_tokens: {}, contact_point: username,
                },
                server_params: {
                    should_trigger_override_login_2fa_action: 0, is_from_logged_out: 0,
                    should_trigger_override_login_success_action: 0, login_credential_type: "none",
                    server_login_source: "login", waterfall_id: waterfallId,
                    two_step_login_type: "one_step_login", login_source: "Login", is_platform_login: 0,
                    login_entry_point: "logged_out", INTERNAL__latency_qpl_marker_id: 36707139,
                    is_from_aymh: 0, offline_experiment_group: CAA_OFFLINE_GROUP, is_from_landing_page: 0,
                    left_nav_button_action: "NONE", password_text_input_id: `${textInputId}:82`,
                    is_from_empty_password: 0, is_from_msplit_fallback: 0, ar_event_source: "login_home_page",
                    qe_device_id: device.guid, username_text_input_id: `${textInputId}:81`,
                    layered_homepage_experiment_group: "Deploy: Not in Experiment",
                    device_id: device.androidId, login_surface: "login_home",
                    INTERNAL__latency_qpl_instance_id: Date.now(),
                    reg_flow_source: "login_home_native_integration_point", is_caa_perf_enabled: 1,
                    credential_type: "password", is_from_password_entry_page: 0, caller: "gslr",
                    family_device_id: device.phoneId, is_from_assistive_id: 0,
                    access_flow_version: "pre_mt_behavior", is_from_logged_in_switcher: 0,
                },
            }, CAA_DOMAIN, { "X-IG-Attest-Params": attestParams }));

        const loginData = applyBloksLoginResponse(jar, send.body);
        const ok = successResult(jar, device, username, loginData);
        if (ok) return ok;
        if (send.res.status === 429) {
            const wait = send.res.retryAfter
                ? (/^\d+$/.test(send.res.retryAfter.trim())
                    ? `IG 要求至少等 ${send.res.retryAfter.trim()} 秒`
                    : `IG 要求等到 ${send.res.retryAfter.trim()}`)
                : "IG 沒有給冷卻秒數";
            const detail = rawSnippet(send.res.text);
            return { ok: false, error: `IG 暫時限制登入嘗試（HTTP 429）。${wait}後再試，不要反覆按登入。沒有登入成功。${detail ? `IG 回應：${detail}` : ""}` };
        }
        const allText = bloksAllText(send.body);
        const markers = [...new Set(allText.match(/CAA_[A-Z_]+:[^\s"\\]*/g) || [])].slice(0, 5);

        // AP profile-code 驗證：entrypoint → code_entry 取 submit context，
        // 之後使用者輸入信箱驗證碼（instagrapi bloks_caa_resolve_two_step_verification）
        if (allText.includes(AP_2SV_ENTRYPOINT)) {
            const entryContext = extractContextValue(send.body, AP_2SV_ENTRYPOINT, "context_data");
            if (!entryContext) return { ok: false, error: "IG 要求信箱驗證，但拿不到驗證流程參數。沒有登入成功，不要反覆重試。" };
            const entry = track(await bloksRequest(endpoint, device, jar, wwwClaim, "async_action", AP_2SV_ENTRYPOINT, {
                client_input_params: {
                    auth_secure_device_id: "", accounts_list: [], has_whatsapp_installed: 0,
                    family_device_id: device.phoneId, machine_id: jar.mid || "",
                },
                server_params: {
                    use_open_instead_of_push: 0, context_data: entryContext,
                    INTERNAL__latency_qpl_marker_id: 36707139, INTERNAL__latency_qpl_instance_id: Date.now(),
                    device_id: device.guid, use_close_instead_of_back: 0,
                },
            }));
            const entryOk = successResult(jar, device, username, applyBloksLoginResponse(jar, entry.body));
            if (entryOk) return entryOk;
            const codeContext = extractContextValue(entry.body, AP_2SV_CODE_ENTRY, "context_data");
            if (!codeContext) return { ok: false, error: "IG 要求信箱驗證，但驗證畫面參數缺失。沒有登入成功，不要反覆重試。" };
            const codeEntry = track(await bloksRequest(endpoint, device, jar, wwwClaim, "apps", AP_2SV_CODE_ENTRY, {
                client_input_params: { aac },
                server_params: {
                    context_data: codeContext, show_close_button: 0, device_id: device.guid,
                    INTERNAL_INFRA_screen_id: "generic_code_entry", is_dismissable: 1,
                },
            }));
            const codeOk = successResult(jar, device, username, applyBloksLoginResponse(jar, codeEntry.body));
            if (codeOk) return codeOk;
            const submitContext = extractContextValue(codeEntry.body, AP_2SV_CODE_ENTRY_ASYNC, "context_data");
            if (!submitContext) return { ok: false, error: "IG 要求信箱驗證，但送碼參數缺失。沒有登入成功，不要反覆重試。" };
            return {
                ok: false,
                error: "IG 已把驗證碼寄到他的 Gmail。請輸入最新一封的碼後送出（全程經同一個代理，不要去 Safari 驗證）。",
                challengeStage: "enter_code",
                challenge: {
                    endpoint, username, mode: "caa_ap", challengePath: "", jar, wwwClaim,
                    codeAttempts: 0, caaAac: aac, caaSubmitContext: submitContext,
                },
            };
        }

        // two_step 2FA（驗證器/簡訊/備用碼）
        const twoStepContext = extractTwoStepContext(send.body);
        if (twoStepContext) {
            const flag = (key: string) => {
                const v = findBloksValue(send.body, key);
                return v === true || v === 1 || v === "1" || v === "true";
            };
            return {
                ok: false,
                error: "IG 要求雙重驗證。請輸入驗證器 App 或簡訊的驗證碼後送出，不要反覆重試。",
                challengeStage: "enter_code",
                challenge: {
                    endpoint, username, mode: "caa_two_step", challengePath: "", jar, wwwClaim,
                    codeAttempts: 0, caaAac: aac, twoStepContext,
                    smsTwoFactorOn: flag("sms_two_factor_on"), totpTwoFactorOn: flag("totp_two_factor_on"),
                },
            };
        }

        if (markers.some(m => m.startsWith("CAA_LOGIN_FALLBACK:"))) {
            // IG 明確指示改走 legacy（instagrapi login() 同款 fallback）
            return await legacyFallback();
        }
        if (/incorrect password|password (is )?incorrect|wrong password|密碼不正確/i.test(allText)) {
            return { ok: false, error: "帳號或密碼不正確，IG 拒絕登入。請確認密碼後再試，不要連續猜密碼，會被鎖帳號。" };
        }
        const detail = rawSnippet(send.res.text);
        return {
            ok: false,
            error: `CAA 登入未成功（HTTP ${send.res.status}${markers.length ? `，IG 步驟 ${markers.join("、")}` : ""}${detail ? `：${detail}` : ""}）。沒有登入成功，不要反覆重試以免帳號被鎖。`,
        };
    } catch (err) {
        return { ok: false, error: `CAA 登入請求失敗（${err instanceof Error ? err.message : String(err)}）。沒有登入成功，不要反覆重試。` };
    }
}

async function submitCaaCode(state: IgChallengeState, code: string): Promise<IgLoginResult> {
    const device = loadDevice();
    let wwwClaim = state.wwwClaim;
    const track = (call: CaaCall): CaaCall => {
        if (call.res.wwwClaim) { wwwClaim = call.res.wwwClaim; state.wwwClaim = wwwClaim; }
        return call;
    };
    try {
        if (state.mode === "caa_ap") {
            const submit = track(await bloksRequest(state.endpoint, device, state.jar, wwwClaim, "async_action",
                AP_2SV_CODE_ENTRY_ASYNC, {
                    client_input_params: {
                        auth_secure_device_id: "", aac: state.caaAac || "", code,
                        family_device_id: device.phoneId, device_id: device.androidId,
                        machine_id: state.jar.mid || "",
                    },
                    server_params: {
                        context_data: state.caaSubmitContext || "",
                        INTERNAL__latency_qpl_marker_id: 36707139,
                        INTERNAL__latency_qpl_instance_id: Date.now(), device_id: device.guid,
                    },
                }));
            const ok = successResult(state.jar, device, state.username, applyBloksLoginResponse(state.jar, submit.body));
            if (ok) return ok;
            if (submit.res.status === 429) {
                return { ok: false, error: "IG 暫時限制這個 IP（HTTP 429）。先停手等冷卻，不要再送碼或登入。", challenge: state, challengeStage: "enter_code" };
            }
            const allText = bloksAllText(submit.body);
            if (/incorrect|invalid|check the code|wrong/i.test(allText)) {
                return { ok: false, error: "驗證碼不正確或已過期。請確認 Gmail 最新一封的碼再輸入（最多試 3 次）。", challenge: state, challengeStage: "enter_code" };
            }
            return { ok: false, error: `信箱驗證未完成（HTTP ${submit.res.status}）。沒有登入成功，不要反覆重試。`, challenge: state, challengeStage: "enter_code" };
        }
        // caa_two_step：entrypoint → method_picker → select_method → verify_code
        // （instagrapi _login_with_bloks_two_factor，domain 用 i.instagram.com）
        const context = state.twoStepContext || "";
        const normalized = code.replace(/[\s-]+/g, "");
        const method = /^\d{8}$/.test(normalized) ? "backup_codes"
            : state.smsTwoFactorOn && !state.totpTwoFactorOn ? "sms" : "totp";
        const domain = "i.instagram.com";
        track(await bloksRequest(state.endpoint, device, state.jar, wwwClaim, "apps",
            "com.bloks.www.two_step_verification.entrypoint", {
                client_input_params: { device_id: device.androidId, is_whatsapp_installed: 0, machine_id: state.jar.mid || "" },
                server_params: {
                    should_fallback_to_sms: 0, family_device_id: device.phoneId,
                    device_id: device.androidId, two_step_verification_context: context,
                    flow_source: "two_factor_login",
                },
            }, domain));
        track(await bloksRequest(state.endpoint, device, state.jar, wwwClaim, "apps",
            "com.bloks.www.two_step_verification.method_picker", {
                client_input_params: { is_whatsapp_installed: 0 },
                server_params: {
                    should_fallback_to_sms: 0, device_id: device.androidId,
                    two_step_verification_context: context, flow_source: "two_factor_login",
                },
            }, domain));
        track(await bloksRequest(state.endpoint, device, state.jar, wwwClaim, "async_action",
            "com.bloks.www.two_step_verification.method_picker.navigation.async", {
                client_input_params: { selected_method: method, cloud_trust_token: null, network_bssid: null },
                server_params: {
                    should_fallback_to_sms: 0, device_id: device.androidId, spectra_reg_login_data: null,
                    two_step_verification_context: context, flow_source: "two_factor_login",
                },
            }, domain));
        if (method === "backup_codes") {
            track(await bloksRequest(state.endpoint, device, state.jar, wwwClaim, "apps",
                "com.bloks.www.two_factor_login.enter_backup_code", {
                    server_params: {
                        device_id: device.androidId, two_step_verification_context: context,
                        flow_source: "two_factor_login",
                    },
                }, domain));
        }
        const verify = track(await bloksRequest(state.endpoint, device, state.jar, wwwClaim, "async_action",
            "com.bloks.www.two_step_verification.verify_code.async", {
                client_input_params: {
                    auth_secure_device_id: "", block_store_machine_id: "",
                    code: method === "backup_codes" ? normalized : code, should_trust_device: 1,
                    family_device_id: device.phoneId, device_id: device.androidId,
                    cloud_trust_token: null, network_bssid: null, machine_id: state.jar.mid || "",
                },
                server_params: {
                    should_fallback_to_sms: 0, device_id: device.androidId, spectra_reg_login_data: null,
                    challenge: method, two_step_verification_context: context,
                    flow_source: "two_factor_login",
                },
            }, domain));
        const ok = successResult(state.jar, device, state.username, applyBloksLoginResponse(state.jar, verify.body));
        if (ok) return ok;
        if (verify.res.status === 429) {
            return { ok: false, error: "IG 暫時限制這個 IP（HTTP 429）。先停手等冷卻，不要再送碼或登入。", challenge: state, challengeStage: "enter_code" };
        }
        return { ok: false, error: `雙重驗證未完成（HTTP ${verify.res.status}，方式 ${method}）。沒有登入成功，不要反覆重試。`, challenge: state, challengeStage: "enter_code" };
    } catch (err) {
        return { ok: false, error: `送出驗證碼失敗（${err instanceof Error ? err.message : String(err)}）。`, challenge: state, challengeStage: "enter_code" };
    }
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
    // 2) CAA/Bloks 登入（主要路徑）；IG 回 CAA_LOGIN_FALLBACK 才接 legacy 一次
    await caaPace(); // 探測與 CAA 流程之間也間隔一下，不要緊接著連打
    return caaLogin(endpoint, username, password, device, jar, wwwClaim, pwKeyId, pwPubKey,
        () => legacyLogin(endpoint, username, password, device, jar, wwwClaim, pwKeyId, pwPubKey));
}

// legacy accounts/login/（instagrapi login_legacy）：只在 CAA 明確指示
// fallback 時呼叫，密碼在此再送一次是 IG 指示的流程。
async function legacyLogin(
    endpoint: string, username: string, password: string, device: IgDevice,
    jar: Record<string, string>, wwwClaim: string, pwKeyId: number, pwPubKey: string,
): Promise<IgLoginResult> {
    try {
        // mobile 登入（legacy 路徑只送這一次）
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
            return { ok: false, error: "IG 要求升級登入流程（needs_upgrade），CAA 指示的 legacy fallback 也被拒。沒有登入成功、不要反覆重試。" };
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
    if (state.mode === "caa_ap" || state.mode === "caa_two_step") {
        // CAA 驗證碼由 IG 在流程中寄出/由驗證器產生，沒有另外寄碼步驟
        return { ok: false, error: "驗證碼已由 IG 寄出（或在驗證器 App）。請直接輸入碼後送出。", challenge: state, challengeStage: "enter_code" };
    }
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
    if (state.mode === "caa_ap" || state.mode === "caa_two_step") {
        return submitCaaCode(state, code);
    }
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
