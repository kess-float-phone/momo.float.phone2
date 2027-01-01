// 离线推送·兜底生成执行器（Supabase Edge Function 版）
// 部署：Dashboard → Edge Functions → 新建函数 push-generate → 粘贴本文件 →
//      关闭 JWT 校验（Enforce JWT verification = off，本函数用 cron_secret 自校验）
// 职责：认领预约 → 解密快照 → 原样重放 LLM 请求 → 原始输出写 push_outbox →
//      分条推送（800ms 节奏）→ 标记完成。逻辑与 netlify 版一致。
// 注意：本文件为自包含移植，若改动 lib/llm-provider-adapter 的解析或
//      lib/push-preview-split 的分条规则，需同步更新这里。

type ProviderKind = "openai-compatible" | "anthropic" | "gemini";

// ── 内嵌：Web Push 协议原生实现（RFC8291 aes128gcm + RFC8292 VAPID）──
// npm:web-push 依赖 Node 加密接口，在 Deno Edge 运行时不可靠，这里用 WebCrypto 手写。

function b64urlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes: Uint8Array): string {
  let raw = "";
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

const utf8 = (value: string) => new TextEncoder().encode(value);

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm as unknown as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: salt as unknown as BufferSource, info: info as unknown as BufferSource },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

async function encryptWebPushPayload(p256dhB64: string, authB64: string, payload: string): Promise<Uint8Array> {
  const uaPublic = b64urlToBytes(p256dhB64);
  const authSecret = b64urlToBytes(authB64);
  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic as unknown as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, ephemeral.privateKey, 256));
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));

  const ikm = await hkdf(authSecret, ecdh, concatBytes(utf8("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", cek as unknown as BufferSource, "AES-GCM", false, ["encrypt"]);
  const plaintext = concatBytes(utf8(payload), new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce as unknown as BufferSource },
    aesKey,
    plaintext as unknown as BufferSource,
  ));

  // aes128gcm 头：salt(16) + rs(4, 4096) + idlen(1) + as_public(65)
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concatBytes(header, ciphertext);
}

async function buildVapidAuth(endpoint: string, subject: string, publicKeyB64: string, privateKeyB64: string): Promise<string> {
  const pub = b64urlToBytes(publicKeyB64);
  const jwk = {
    kty: "EC",
    crv: "P-256",
    d: privateKeyB64,
    x: bytesToB64url(pub.slice(1, 33)),
    y: bytesToB64url(pub.slice(33, 65)),
  };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = bytesToB64url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64url(utf8(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject,
  })));
  const signingInput = `${header}.${claims}`;
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    utf8(signingInput) as unknown as BufferSource,
  ));
  return `vapid t=${signingInput}.${bytesToB64url(signature)}, k=${publicKeyB64}`;
}

/** 发送一条 Web Push；返回 HTTP 状态码（201=成功，404/410=订阅失效）。 */
async function sendWebPushRaw(
  sub: { endpoint: string; p256dh: string; auth: string },
  payload: string,
  vapid: { publicKey: string; privateKey: string; subject: string },
  ttl: number,
): Promise<number> {
  const body = await encryptWebPushPayload(sub.p256dh, sub.auth, payload);
  const authorization = await buildVapidAuth(sub.endpoint, vapid.subject, vapid.publicKey, vapid.privateKey);
  const response = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttl),
      Urgency: "high",
    },
    body: body as unknown as BodyInit,
  });
  await response.text().catch(() => "");
  return response.status;
}

// ── 内嵌：lib/llm-provider-adapter 的响应文本提取 ──
function stripHallucinatedTimestamps(text: string): string {
  return text
    .replace(/[（(]\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?(?:\s+[^)）]*)?[)）]\s*/g, "")
    .replace(/\(system\s*time\s*[:：][^)]*\)\s*/gi, "");
}

function textFromUnknownContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      const item = part && typeof part === "object" ? part as Record<string, unknown> : {};
      if (typeof item.text === "string") return item.text;
      return "";
    }).filter(Boolean).join("\n");
  }
  return content == null ? "" : String(content);
}

function extractResponseText(providerKind: ProviderKind, data: unknown): string {
  if (providerKind === "anthropic") {
    const blocks = (data as { content?: unknown[] }).content;
    let text = "";
    for (const block of Array.isArray(blocks) ? blocks : []) {
      const item = block as { type?: string; text?: string };
      if (item.type === "text") text += item.text ?? "";
    }
    return stripHallucinatedTimestamps(text);
  }
  if (providerKind === "gemini") {
    const parts = (data as { candidates?: Array<{ content?: { parts?: unknown[] } }> }).candidates?.[0]?.content?.parts || [];
    let text = "";
    for (const part of parts) {
      const item = part as { text?: string; thought?: boolean; functionCall?: unknown };
      if (!item.functionCall && !item.thought) text += item.text ?? "";
    }
    return stripHallucinatedTimestamps(text);
  }
  const d = data as { choices?: Array<{ message?: { content?: unknown }; text?: string }>; output?: { text?: string }; response?: string };
  const messageText = textFromUnknownContent(d.choices?.[0]?.message?.content).trim();
  const text = messageText
    || (typeof d.choices?.[0]?.text === "string" ? d.choices[0].text.trim() : "")
    || (typeof d.output?.text === "string" ? d.output.text.trim() : "")
    || (typeof d.response === "string" ? d.response.trim() : "");
  return stripHallucinatedTimestamps(text);
}

// ── 内嵌：lib/push-preview-split 的弹窗预览分条 ──
// 模型照提示詞多半輸出繁體標籤，舊對話裡也可能是簡體：兩種都認
const RICH_MEDIA_NAMES = new Set([
  "红包", "转账", "照片", "位置", "表情包", "引用", "语音", "音乐",
  "紅包", "轉賬", "轉帳", "語音", "音樂",
]);

function stripStateValues(text: string): string {
  const regex = /\[([^\[\]:：]+)[：:](\d+(?:\.\d+)?)\]/g;
  return text.replace(regex, (m, rawName: string) => {
    const name = rawName.trim();
    if (!name || /^\d+$/.test(name) || RICH_MEDIA_NAMES.has(name)) return m;
    return "";
  });
}

function stripBracketBlock(text: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fields = /心$/.test(tag) ? "" : "(?:\\n[^\\s：:=\\[]{1,12}[：:=][^\\n]*)*";
  return text
    .replace(new RegExp(`\\[${escaped}\\]([\\s\\S]*?)\\[\\/${escaped}\\]`, "g"), "")
    // 漏写收尾：只拿掉这一行（状态列连同后面的字段行），后面的话照留
    .replace(new RegExp(`\\[${escaped}\\][ \\t]*\\n?[^\\n\\[]*${fields}`, "g"), "")
    .replace(new RegExp(`\\[\\/${escaped}\\]`, "g"), "");
}

function humanizeSegment(segment: string): string {
  const marker = segment.match(/^\[([^\][：:]{1,12})[：:]([\s\S]*?)\]$/);
  if (!marker) return segment;
  const kind = marker[1];
  if (/表情包/.test(kind)) return "[表情包]";
  if (/图片|圖片|照片/.test(kind)) return `傳了一張照片：${marker[2].slice(0, 40)}`;
  if (/语音通话|語音通話/.test(kind)) return "發起了語音通話";
  if (/视频通话|視頻通話|視訊通話/.test(kind)) return "發起了視訊通話";
  if (/语音|語音/.test(kind)) return "[語音]";
  if (/红包|紅包/.test(kind)) return "[紅包]";
  if (/转账|轉賬|轉帳/.test(kind)) return "[轉帳]";
  if (/位置/.test(kind)) return "[位置]";
  if (/拍一拍|拍了拍/.test(kind)) return "拍了拍你";
  return segment;
}

function splitResponseForPushPreview(rawText: string): string[] {
  let text = stripStateValues(rawText);
  for (const tag of ["状态栏", "狀態列", "狀態欄", "内心", "內心"]) text = stripBracketBlock(text, tag);
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return text
    .split(/\n\n+/)
    .map(segment => humanizeSegment(segment.trim()))
    .map(segment => segment.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

// ── 内嵌：lib/server/push-job-crypto 的解密（Web Crypto 实现，格式兼容） ──
type EncryptedPayload = { v: 1; iv: string; tag: string; ct: string };

function base64ToBytes(value: string): Uint8Array {
  const raw = atob(value);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

async function encryptPayload(plain: string, secret: string): Promise<EncryptedPayload> {
  const keyBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${secret}:push-job-v1`));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const combined = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(plain) as unknown as BufferSource,
  ));
  const ct = combined.slice(0, combined.length - 16);
  const tag = combined.slice(combined.length - 16);
  const toB64 = (bytes: Uint8Array) => {
    let raw = "";
    for (const b of bytes) raw += String.fromCharCode(b);
    return btoa(raw);
  };
  return { v: 1, iv: toB64(iv), tag: toB64(tag), ct: toB64(ct) };
}

async function decryptPayload(payload: EncryptedPayload, serviceKey: string): Promise<string> {
  const keyBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${serviceKey}:push-job-v1`));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
  const ct = base64ToBytes(payload.ct);
  const tag = base64ToBytes(payload.tag);
  const combined = new Uint8Array(ct.length + tag.length);
  combined.set(ct);
  combined.set(tag, ct.length);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(payload.iv) as unknown as BufferSource },
    key,
    combined as unknown as BufferSource,
  );
  return new TextDecoder().decode(plain);
}

// ── 主流程 ──
type JobRow = { id: string; user_id: string; trigger_key: string; kind: string; payload: EncryptedPayload };
type SubscriptionRow = { endpoint: string; p256dh: string; auth: string };
type JobPayload = {
  request: { url: string; headers: Record<string, string>; body: Record<string, unknown>; providerKind: ProviderKind };
  shortcut?: {
    commandId: string;
    actionName: string;
    resultMode: "none" | "text" | "image";
    resultMarker: string;
    imageMarker?: string;
    style: "text" | "native";
  };
  notify?: { title?: string; url?: string };
  /** 角色绑定的微信 bot：force 用于真实微信快捷动作结果续跑，保证第二轮仍回到微信。 */
  weixin?: { botId?: string; force?: boolean };
  /** 离线快捷动作的结果续跑快照：客户端预挂，AI 调用需回传的动作时武装 shortcut_resume */
  shortcutContinuation?: {
    request: { url: string; headers: Record<string, string>; body: Record<string, unknown>; providerKind: ProviderKind };
    replyMarker: string;
    resultMarker: string;
    imageMarker?: string;
    /** 角色 API 的图像识别开关（客户端挂快照时写入）；缺省视为开，兼容老快照 */
    visionEnabled?: boolean;
  };
  merge?: Record<string, unknown> & { sessionId?: string };
  /** 客戶端設定的每日上限（設定 → 離線推送）；沒帶（舊客戶端）就用預設 */
  limits?: { dailyModelCalls?: number; tzOffsetMin?: number };
};

type ShortcutCommandRow = {
  id: string;
  status: "pending" | "claimed" | "succeeded" | "failed" | "expired" | "cancelled";
  action_name: string;
  result_mode: "none" | "text" | "image";
  result: Record<string, unknown> | null;
  error: string | null;
  expires_at: string;
};

// 【快捷动作：名称】与带参数的【快捷动作：名称({...})】都要认。参数允许换行
// （模型爱把 JSON 展开写），所以参数段用 [\s\S] 而不是 [^\n]。
/** 识图关着时代替截图进上下文的说明：不留这句话，模型面对的是空白，
 *  既不知道图回没回来，也不知道自己为什么看不见。 */
const SHORTCUT_VISION_OFF_NOTE = "（系統記錄：未配置或未啟用影像識別，本輪回傳的圖片沒有交給你；請結合上一條的文字內容回應。）";

const SHORTCUT_MARKER_RE = /【快捷(?:动|動)作[：:]\s*([^(（）)】\n]{1,60}?)\s*(?:[(（]([\s\S]{0,2000}?)[)）])?\s*】/;
const SHORTCUT_MARKER_STRIP_RE = new RegExp(SHORTCUT_MARKER_RE.source, "g");

/** 标记括号里的 JSON 参数。写坏了就当没带参数——宁可少传，也不要整条动作失败。 */
function parseShortcutMarkerArgs(raw: string | undefined): Record<string, unknown> {
  const text = (raw ?? "").trim();
  if (!text) return {};
  // 模型爱用全角标点（中文引号/冒号/逗号），原文解析失败就按归一化后的再试一次
  const candidates = [text, text.replace(/[\u201c\u201d\u201e\u201f]/g, '"').replace(/\uff1a/g, ":").replace(/\uff0c/g, ",")];
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { /* try next */ }
  }
  console.warn(`[push-generate] 快捷動作參數解析失敗 raw=${text.slice(0, 200)}`);
  return {};
}

function shortcutResultText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const text = record.text ?? record.message ?? record.value;
    if (typeof text === "string" && text.trim()) return text.trim();
  }
  try { return JSON.stringify(value ?? {}); } catch { return String(value ?? ""); }
}

function formatShortcutResult(command: ShortcutCommandRow, style: "text" | "native"): string {
  const actionName = String(command.action_name || "快捷動作").replace(/"/g, "&quot;");
  const success = command.status === "succeeded";
  const detail = success
    ? shortcutResultText(command.result) || "快捷指令已執行成功。"
    : command.error || (command.status === "expired" ? "等待手機執行超時。" : `命令狀態：${command.status}`);
  if (style === "native") {
    return [
      `<action_result name="${actionName}" success="${success ? "true" : "false"}">`,
      detail,
      "</action_result>",
      "工具結果已經返回給你，不要重複你之前已經說過的內容，不要再次執行相同的動作。",
    ].join("\n");
  }
  const resultTag = success
    ? `<action_result name="${actionName}">${detail}</action_result>`
    : `<action_result name="${actionName}" error="${detail.replace(/"/g, "&quot;")}"></action_result>`;
  return `以下是系統處理結果：\n${resultTag}\n請基於以上結果，繼續以角色身份回覆使用者。不要重複你之前已經說過的內容，不要再次執行相同的動作。`;
}

function replaceMarker(value: unknown, marker: string, replacement: string): boolean {
  if (!value || typeof value !== "object") return false;
  let replaced = false;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      if (value[index] === marker) {
        value[index] = replacement;
        replaced = true;
      } else if (replaceMarker(value[index], marker, replacement)) {
        replaced = true;
      }
    }
    return replaced;
  }
  const record = value as Record<string, unknown>;
  for (const [key, item] of Object.entries(record)) {
    if (item === marker) {
      record[key] = replacement;
      replaced = true;
    } else if (replaceMarker(item, marker, replacement)) {
      replaced = true;
    }
  }
  return replaced;
}

function bytesToBase64(bytes: Uint8Array): string {
  let raw = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    raw += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(raw);
}

/** 与网关 encryptPayload 同格式：武装续跑任务时给快照加密落库。 */
async function encryptJobPayload(plain: string, secret: string): Promise<EncryptedPayload> {
  const keyBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${secret}:push-job-v1`));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const combined = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(plain) as unknown as BufferSource,
  ));
  return {
    v: 1,
    iv: bytesToBase64(iv),
    tag: bytesToBase64(combined.slice(combined.length - 16)),
    ct: bytesToBase64(combined.slice(0, combined.length - 16)),
  };
}

type IdleChainMeta = {
  intervalMs?: number;
  remaining?: number;
  quietWin?: QuietWin | null;
  /** 使用者那边相对 UTC 的分钟数，用来写下一发的「现在几点」 */
  tzOffsetMin?: number;
  /** 手機預先算好的作息與此刻（lib/push-idle-chain.ts）；舊版 App 沒有 */
  nowSlots?: IdleNowSlots;
};

// ── idle-chain-plan:begin（tests/memory/push-idle-chain.test.ts 直接取這段來測） ──
type QuietWin = { startMin: number; endMin: number; tzOffsetMin: number };

/** 和 lib/push-idle-chain.ts 的 IdleNowSlots 同一格式，改一处要一起改。 */
type IdleNowSlots = {
  v?: number;
  startMs?: number;
  stepMs?: number;
  /** 每格一字："1" 他在睡觉或繁忙行程、"0" 醒着 */
  resting?: string;
  lines?: string[];
  slots?: Array<number[] | null>;
};

/** 落在安静时段内就顺延到时段结束（不在时段内原样返回）。 */
function rollPastQuietWin(atMs: number, quiet: QuietWin | null | undefined): number {
  if (!quiet || !Number.isFinite(quiet.startMin) || !Number.isFinite(quiet.endMin)) return atMs;
  const offset = Number.isFinite(quiet.tzOffsetMin) ? quiet.tzOffsetMin : 0;
  const localMinutes = ((Math.floor(atMs / 60000) + offset) % 1440 + 1440) % 1440;
  const inQuiet = quiet.startMin < quiet.endMin
    ? localMinutes >= quiet.startMin && localMinutes < quiet.endMin
    : localMinutes >= quiet.startMin || localMinutes < quiet.endMin;
  if (!inQuiet) return atMs;
  return atMs + ((quiet.endMin - localMinutes + 1440) % 1440) * 60000;
}

function validNowSlots(slots: IdleNowSlots | undefined): slots is Required<Pick<IdleNowSlots, "startMs" | "stepMs" | "resting">> & IdleNowSlots {
  return Boolean(slots && Number.isFinite(slots.startMs) && Number(slots.stepMs) > 0
    && typeof slots.resting === "string" && slots.resting.length > 0);
}

/**
 * 下一发几点送：先避开安静时段；手机算好作息时，再对齐到那一格、他在睡觉或繁忙就挪到他醒着的第一格
 * （和小手机本地 nextAwakeAt 同一套判断）。超出算好的范围或一直没醒，照只避开安静时段的时间。
 */
function planIdleChainFire(baseMs: number, quiet: QuietWin | null | undefined, slots?: IdleNowSlots): { fireAt: number; slotIndex: number } {
  let at = rollPastQuietWin(baseMs, quiet);
  if (!validNowSlots(slots)) return { fireAt: at, slotIndex: -1 };
  const fallback = at;
  const count = slots.resting.length;
  for (let guard = 0; guard < 4; guard += 1) {
    let index = Math.max(0, Math.ceil((at - slots.startMs) / slots.stepMs));
    if (index >= count) return { fireAt: at, slotIndex: -1 };
    while (index < count && slots.resting[index] === "1") index += 1;
    if (index >= count) return { fireAt: fallback, slotIndex: -1 };
    const slotAt = slots.startMs + index * slots.stepMs;
    const rolled = rollPastQuietWin(slotAt, quiet);
    if (rolled === slotAt) return { fireAt: slotAt, slotIndex: index };
    at = rolled;
  }
  return { fireAt: fallback, slotIndex: -1 };
}

/** 那一格手机算好的「此刻」段（他的作息状态、时区、关心规则都在），加上对方一直没回；没有就回 null。 */
function idleSlotNowSection(slots: IdleNowSlots | undefined, index: number): string | null {
  if (!slots || index < 0 || !Array.isArray(slots.lines) || !Array.isArray(slots.slots)) return null;
  const cell = slots.slots[index];
  if (!Array.isArray(cell) || cell.length < 2) return null;
  const lines = cell.map(lineIndex => slots.lines?.[lineIndex]);
  if (lines[0] !== "### 此刻" || lines.slice(1).some(line => typeof line !== "string" || !line.startsWith("- "))) return null;
  return `${[lines[0], lines[1], "- 你上一則訊息之後，對方一直沒有回覆。", ...lines.slice(2)].join("\n")}\n`;
}
// ── idle-chain-plan:end ──

/** 冷场连发的下一发：告诉角色现在几点、隔了多久，上一则对方还没回。 */
function idleContinuationNote(fireAtMs: number, gapMs: number, tzOffsetMin?: number): string {
  const minutes = Math.max(1, Math.round(gapMs / 60000));
  const offset = Number.isFinite(tzOffsetMin) ? Number(tzOffsetMin) : 0;
  const local = new Date(fireAtMs + offset * 60000);
  const hhmm = `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
  return `[對方還是沒有回覆你上一則訊息。現在是 ${hhmm}，距你上一則已過約 ${minutes} 分鐘。不要重複上一則說過的話；也可以就此打住，不一定要再傳。]`;
}

/** 下一发的「现在」：快照里「### 此刻」段写的是上一发的时间与间隔，整段换成下一发的时间。 */
const NOW_SECTION_PATTERN = /### 此刻\r?\n(?:- [^\n]*(?:\r?\n|$))*/g;

function idleNowSection(fireAtMs: number, tzOffsetMin?: number): string {
  const offset = Number.isFinite(tzOffsetMin) ? Number(tzOffsetMin) : 0;
  const local = new Date(fireAtMs + offset * 60000);
  const hhmm = `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`;
  return `### 此刻\n- 現在是 ${hhmm}；你上一則訊息之後，對方一直沒有回覆。\n`;
}

function refreshNowSection(value: unknown, section: string): unknown {
  if (typeof value === "string") {
    return value.includes("### 此刻") ? value.replace(NOW_SECTION_PATTERN, section) : value;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) value[index] = refreshNowSection(value[index], section);
    return value;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["text", "content", "parts", "messages", "contents", "system", "systemInstruction"]) {
      if (key in record) record[key] = refreshNowSection(record[key], section);
    }
  }
  return value;
}

/** 把这一发刚说的话（assistant）和沉默提示（user）接到请求尾端，三种格式各自的写法。 */
function appendIdleContinuation(
  body: Record<string, unknown>,
  providerKind: ProviderKind,
  assistantText: string,
  note: string,
): Record<string, unknown> {
  // Gemini / Anthropic 要角色交替：尾端已经是同一个角色就并进去
  const pushTurn = (list: unknown[], role: string, key: "parts" | "content", part: Record<string, unknown>) => {
    const last = list[list.length - 1] as { role?: string; parts?: unknown; content?: unknown } | undefined;
    if (last && last.role === role) {
      const existing = last[key];
      last[key] = Array.isArray(existing)
        ? [...existing, part]
        : typeof existing === "string" ? [{ type: "text", text: existing }, part] : [part];
      return;
    }
    list.push({ role, [key]: [part] });
  };
  if (providerKind === "gemini") {
    const contents = Array.isArray(body.contents) ? body.contents as unknown[] : [];
    // Gemini 的第一轮必须是 user：快照里没有任何对话时先垫一句
    if (contents.length === 0) contents.push({ role: "user", parts: [{ text: "（對話開始）" }] });
    pushTurn(contents, "model", "parts", { text: assistantText });
    pushTurn(contents, "user", "parts", { text: note });
    if ((contents[0] as { role?: string } | undefined)?.role !== "user") {
      contents.unshift({ role: "user", parts: [{ text: "（對話開始）" }] });
    }
    body.contents = contents;
  } else if (providerKind === "anthropic") {
    const messages = Array.isArray(body.messages) ? body.messages as unknown[] : [];
    if (messages.length === 0) messages.push({ role: "user", content: [{ type: "text", text: "（對話開始）" }] });
    pushTurn(messages, "assistant", "content", { type: "text", text: assistantText });
    pushTurn(messages, "user", "content", { type: "text", text: note });
    body.messages = messages;
  } else {
    const messages = Array.isArray(body.messages) ? body.messages as unknown[] : [];
    messages.push({ role: "assistant", content: assistantText }, { role: "user", content: note });
    body.messages = messages;
  }
  return body;
}

function injectShortcutImage(
  body: Record<string, unknown>,
  providerKind: ProviderKind,
  marker: string,
  image: { mimeType: string; base64: string } | null,
): void {
  const text = image ? "系統記錄：這是快捷指令剛剛回傳的截圖。" : "系統記錄：快捷指令截圖讀取失敗。";
  if (providerKind === "anthropic") {
    for (const message of Array.isArray(body.messages) ? body.messages : []) {
      const content = (message as { content?: unknown[] }).content;
      if (!Array.isArray(content)) continue;
      const index = content.findIndex(part => (part as { text?: unknown })?.text === marker);
      if (index < 0) continue;
      content.splice(index, 1,
        { type: "text", text },
        ...(image ? [{ type: "image", source: { type: "base64", media_type: image.mimeType, data: image.base64 } }] : []),
      );
      return;
    }
  } else if (providerKind === "gemini") {
    for (const message of Array.isArray(body.contents) ? body.contents : []) {
      const parts = (message as { parts?: unknown[] }).parts;
      if (!Array.isArray(parts)) continue;
      const index = parts.findIndex(part => (part as { text?: unknown })?.text === marker);
      if (index < 0) continue;
      parts.splice(index, 1,
        { text },
        ...(image ? [{ inlineData: { mimeType: image.mimeType, data: image.base64 } }] : []),
      );
      return;
    }
  } else {
    for (const message of Array.isArray(body.messages) ? body.messages : []) {
      const record = message as { content?: unknown };
      if (record.content !== marker) continue;
      record.content = image ? [
        { type: "text", text },
        { type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.base64}`, detail: "low" } },
      ] : text;
      return;
    }
  }
  replaceMarker(body, marker, text);
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// ── 每日上限：每個帳號每天最多呼叫模型幾次（成功、失敗都算） ──
// 次數記在 push_outbox 的帳目列：建立時就標成已消費，客戶端拉 outbox 讀不到，不用新增欄位。
const DEFAULT_DAILY_MODEL_CALL_CAP = 200;
const MIN_DAILY_MODEL_CALL_CAP = 10;
const MAX_DAILY_MODEL_CALL_CAP = 2000;
const MODEL_CALL_LEDGER_KIND = "push_generate_call";
const MODEL_CALL_CAP_NOTICE_KIND = "push_generate_cap";

function resolveDailyModelCallCap(limits: JobPayload["limits"]): number {
  const raw = Number(limits?.dailyModelCalls);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_DAILY_MODEL_CALL_CAP;
  return Math.max(MIN_DAILY_MODEL_CALL_CAP, Math.min(MAX_DAILY_MODEL_CALL_CAP, Math.round(raw)));
}

function resolveTzOffsetMin(limits: JobPayload["limits"]): number {
  const raw = Number(limits?.tzOffsetMin);
  return Number.isFinite(raw) && Math.abs(raw) <= 14 * 60 ? Math.round(raw) : 0;
}

/** 使用者當地這一天 0 點（UTC ISO）。與 lib/push-cloud-cap.ts localDayStartIso 同一算法。 */
function localDayStartIso(nowMs: number, tzOffsetMin: number): string {
  const offsetMs = tzOffsetMin * 60_000;
  const dayMs = 86_400_000;
  return new Date(Math.floor((nowMs + offsetMs) / dayMs) * dayMs - offsetMs).toISOString();
}

/**
 * 拿掉 Anthropic 提示快取標記（cache_control）。雲端是幾分鐘到幾小時後才重送，
 * 快取早就過期，留著只會多付寫入快取的費用；冷場連發的下一發也從這份複製。
 * system 陣列只剩純文字時併回字串。與 lib/llm-provider-adapter.ts stripPromptCacheControl 同一做法。
 */
function stripPromptCacheControl(value: unknown): void {
  if (Array.isArray(value)) { value.forEach(stripPromptCacheControl); return; }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  delete record.cache_control;
  for (const key of Object.keys(record)) stripPromptCacheControl(record[key]);
  const system = record.system;
  if (Array.isArray(system) && system.length > 0 && system.every(part => part && typeof part === "object"
    && (part as { type?: unknown }).type === "text" && Object.keys(part).length === 2)) {
    record.system = system.map(part => String((part as { text?: unknown }).text ?? "")).join("\n\n");
  }
}

function localDayKey(nowMs: number, tzOffsetMin: number): string {
  return new Date(nowMs + tzOffsetMin * 60_000).toISOString().slice(0, 10);
}

Deno.serve(async (req: Request) => {
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return new Response("missing env", { status: 200 });

  const { jobId, token } = await req.json().catch(() => ({})) as { jobId?: string; token?: string };
  if (!jobId || !token) return new Response("bad request", { status: 400 });

  const restHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };
  const rest = (path: string, init?: RequestInit) => fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...init,
    headers: { ...restHeaders, ...(init?.headers ?? {}) },
  });

  const secretResponse = await rest("push_server_config?id=eq.main&select=cron_secret,payload_key,site_origin&limit=1");
  const secretRows = secretResponse.ok ? await secretResponse.json() as { cron_secret?: string | null; payload_key?: string | null; site_origin?: string | null }[] : [];
  const cronSecret = secretRows[0]?.cron_secret || "";
  const payloadKey = secretRows[0]?.payload_key || "";
  const siteOrigin = secretRows[0]?.site_origin || "";
  if (!cronSecret || String(token) !== cronSecret) {
    return new Response("forbidden", { status: 403 });
  }

  const claim = await rest(`push_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.pending&kind=neq.bridge_scan`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ status: "running", updated_at: new Date().toISOString() }),
  });
  const claimed = claim.ok ? await claim.json() as JobRow[] : [];
  const job = claimed[0];
  if (!job) return new Response("already claimed", { status: 200 });

  const finish = (status: "done" | "failed", note: string) => rest(`push_jobs?id=eq.${encodeURIComponent(job.id)}`, {
    method: "PATCH",
    body: JSON.stringify({ status, result_note: note.slice(0, 300), updated_at: new Date().toISOString() }),
  }).catch(() => undefined);

  // 分段进度：卡死时 result_note 会停在最后完成的一步，精确定位死点
  const startedAt = Date.now();
  const progress = (note: string) => rest(`push_jobs?id=eq.${encodeURIComponent(job.id)}`, {
    method: "PATCH",
    body: JSON.stringify({ result_note: `[${Math.round((Date.now() - startedAt) / 1000)}s] ${note}`.slice(0, 300), updated_at: new Date().toISOString() }),
  }).catch(() => undefined);

  // pg_net 的请求超时只有几秒：必须立即响应，重活放进 waitUntil 后台继续。
  const runJob = async (): Promise<void> => {
  try {
    if (!payloadKey) {
      await finish("failed", "payload_key missing (open push settings once to bootstrap)");
      return;
    }
    const payload = JSON.parse(await decryptPayload(job.payload, payloadKey)) as JobPayload;
    stripPromptCacheControl(payload.request?.body);
    stripPromptCacheControl(payload.shortcutContinuation);
    let shortcutStoragePath = "";

    if (job.kind === "shortcut_resume" && payload.shortcut) {
      const commandResponse = await rest(
        `push_shortcut_commands?id=eq.${encodeURIComponent(payload.shortcut.commandId)}`
        + `&user_id=eq.${encodeURIComponent(job.user_id)}`
        + "&select=id,status,action_name,result_mode,result,error,expires_at&limit=1",
      );
      const commandRows = commandResponse.ok ? await commandResponse.json() as ShortcutCommandRow[] : [];
      const command = commandRows[0];
      if (!command) {
        await finish("failed", "shortcut command missing");
        return;
      }

      if (command.status === "pending" || command.status === "claimed") {
        const expiresAt = Date.parse(command.expires_at);
        if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
          const retryAt = new Date(Math.min(expiresAt + 5_000, Date.now() + 15_000)).toISOString();
          await rest(`push_jobs?id=eq.${encodeURIComponent(job.id)}`, {
            method: "PATCH",
            body: JSON.stringify({
              status: "pending",
              execute_at: retryAt,
              result_note: "waiting for shortcut result",
              updated_at: new Date().toISOString(),
            }),
          });
          return;
        }
        command.status = "expired";
        command.error = "等待手機執行超時。";
        await rest(`push_shortcut_commands?id=eq.${encodeURIComponent(command.id)}&status=in.(pending,claimed)`, {
          method: "PATCH",
          body: JSON.stringify({ status: "expired", error: command.error, updated_at: new Date().toISOString() }),
        }).catch(() => undefined);
      }

      const resultContent = formatShortcutResult(command, payload.shortcut.style);
      if (!replaceMarker(payload.request.body, payload.shortcut.resultMarker, resultContent)) {
        await finish("failed", "shortcut result marker missing");
        return;
      }

      if (payload.shortcut.imageMarker) {
        let image: { mimeType: string; base64: string } | null = null;
        const result = command.result && typeof command.result === "object" ? command.result : {};
        const rawPath = typeof result.storagePath === "string" ? result.storagePath : "";
        const expectedPrefix = `${job.user_id}/${command.id}.`;
        if (command.status === "succeeded" && rawPath.startsWith(expectedPrefix) && /\.(?:jpg|png|webp)$/.test(rawPath)) {
          const storagePath = rawPath.split("/").map(encodeURIComponent).join("/");
          const file = await fetch(`${supabaseUrl}/storage/v1/object/shortcut-command-media/${storagePath}`, {
            headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
          });
          if (file.ok) {
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (bytes.length > 0 && bytes.length <= 8 * 1024 * 1024) {
              image = {
                mimeType: file.headers.get("content-type") || String(result.mimeType || "image/jpeg"),
                base64: bytesToBase64(bytes),
              };
              shortcutStoragePath = storagePath;
            }
          }
        }
        injectShortcutImage(payload.request.body, payload.request.providerKind, payload.shortcut.imageMarker, image);
      }
    }

    const subsResponse = await rest(`push_subscriptions?user_id=eq.${encodeURIComponent(job.user_id)}&select=endpoint,p256dh,auth`);
    const subs = subsResponse.ok ? await subsResponse.json() as SubscriptionRow[] : [];
    if (subs.length === 0 && payload.weixin?.force !== true) {
      await finish("done", "no_subscription");
      return;
    }

    // 硬閘：每個帳號每天最多呼叫模型幾次（預設 200，設定 → 離線推送可調）。成功、失敗都算，
    // API 壞掉時不會無限重試。到上限就停：這一發不生成，冷場連發也不再排下一發——
    // 連發要等使用者再打開 App、客戶端重掛時才會接上；隔天（當地日期）計數歸零。
    const dailyCap = resolveDailyModelCallCap(payload.limits);
    const tzOffsetMin = resolveTzOffsetMin(payload.limits);
    const nowMs = Date.now();
    const dayStart = localDayStartIso(nowMs, tzOffsetMin);
    const userFilter = `user_id=eq.${encodeURIComponent(job.user_id)}`;
    // 只問「今天第 cap 筆帳目存不存在」：PostgREST 一次最多回 1000 列，直接數列數會讓 1000 以上的上限失效
    const capResponse = await rest(
      `push_outbox?${userFilter}&created_at=gte.${encodeURIComponent(dayStart)}&meta->>kind=eq.${MODEL_CALL_LEDGER_KIND}`
      + `&select=id&order=created_at.asc&offset=${dailyCap - 1}&limit=1`,
    );
    const capRows = capResponse.ok ? await capResponse.json() as unknown[] : [];
    if (capRows.length > 0) {
      // 一天只記一則提示：設定頁顯示「今天已達上限」，不在聊天裡洗錯誤
      const noticeResponse = await rest(
        `push_outbox?${userFilter}&created_at=gte.${encodeURIComponent(dayStart)}&meta->>kind=eq.${MODEL_CALL_CAP_NOTICE_KIND}&select=id&limit=1`,
      );
      const notices = noticeResponse.ok ? await noticeResponse.json() as unknown[] : [null];
      if (notices.length === 0) {
        await rest("push_outbox", {
          method: "POST",
          body: JSON.stringify([{
            id: `out_${crypto.randomUUID()}`,
            user_id: job.user_id,
            job_id: job.id,
            session_id: null,
            trigger_key: null,
            raw_text: `今天的雲端主動訊息已達上限（${dailyCap} 次），明天自動恢復。`,
            meta: { kind: MODEL_CALL_CAP_NOTICE_KIND, cap: dailyCap, day: localDayKey(nowMs, tzOffsetMin) },
            // 建立時就標成已消費：舊版 App 不認得這種列，留在待處理會一直卡著；
            // 新版 App 從閘道 status 讀最近一則提示，顯示在設定頁
            consumed_at: new Date(nowMs).toISOString(),
          }]),
        }).then(response => response.text()).catch(() => undefined);
      }
      await finish("done", `daily cap (${dailyCap}) reached`);
      return;
    }
    // 先記帳再呼叫模型：呼叫失敗也算一次
    await rest("push_outbox", {
      method: "POST",
      body: JSON.stringify([{
        id: `out_${crypto.randomUUID()}`,
        user_id: job.user_id,
        job_id: job.id,
        session_id: null,
        trigger_key: null,
        raw_text: "model call",
        meta: { kind: MODEL_CALL_LEDGER_KIND },
        consumed_at: new Date(nowMs).toISOString(),
      }]),
    }).then(response => response.text()).catch(() => undefined);
    // 三天前的帳目列用不到了，順手清掉（失敗無妨）
    await rest(
      `push_outbox?${userFilter}&meta->>kind=eq.${MODEL_CALL_LEDGER_KIND}&created_at=lt.${encodeURIComponent(new Date(nowMs - 3 * 86_400_000).toISOString())}`,
      { method: "DELETE" },
    ).then(response => response.text()).catch(() => undefined);

    await progress("llm request started");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 300_000);
    let llmResponse: Response;
    try {
      llmResponse = await fetch(payload.request.url, {
        method: "POST",
        headers: payload.request.headers,
        body: JSON.stringify(payload.request.body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!llmResponse.ok) {
      const errorText = await llmResponse.text().catch(() => "");
      await finish("failed", `api ${llmResponse.status}: ${errorText.slice(0, 200)}`);
      return;
    }
    const data = await llmResponse.json();
    let rawText = extractResponseText(payload.request.providerKind, data).trim();
    if (!rawText) {
      await finish("failed", "empty response");
      return;
    }

    // 生成的這段時間她又說了話、或這個聊天刪掉了：手機會把這一筆撤掉，寫好的這份就不送，也不跳通知
    const stillResponse = await rest(`push_jobs?id=eq.${encodeURIComponent(job.id)}&select=status`);
    const still = stillResponse.ok ? await stillResponse.json().catch(() => null) as { status?: string }[] | null : null;
    if (still && still[0]?.status !== "running") return;

    // ── 离线来电：复用小手机既有的通话协议，并兼容已经预约的旧任务 ──
    // 仅在回复开头 200 字内识别严格的「我（向某人）发起了语音通话」标签，
    // 普通叙述中的“某人发起了通话”不会误触发。标签从正文剥离，不进聊天记录。
    // 提示詞教的是繁體「發起了語音通話」，舊快照可能是簡體：兩種都認
    const callMarkers = [
      /\[我向[^\]\r\n]{1,80}(?:发起了语音通话|發起了語音通話)\]/,
      /【我向[^】\r\n]{1,80}(?:发起了语音通话|發起了語音通話)】/,
      /\[我(?:发起了语音通话|發起了語音通話)\]/,
      /【我(?:发起了语音通话|發起了語音通話)】/,
      /【(?:拨打电话|撥打電話)】/,
    ];
    let deliverAsCall = false;
    {
      const head = rawText.slice(0, 200);
      const matched = callMarkers
        .map(pattern => {
          const match = pattern.exec(head);
          return match ? { marker: match[0], index: match.index } : null;
        })
        .filter((item): item is { marker: string; index: number } => item !== null)
        .sort((a, b) => a.index - b.index)[0];
      if (matched) {
        deliverAsCall = true;
        rawText = (rawText.slice(0, matched.index) + rawText.slice(matched.index + matched.marker.length)).trim();
        if (!rawText) rawText = "……";
      }
    }

    // ── 离线快捷动作：AI 输出【快捷动作：名称】则经本项目网关创建命令并推送运行通知 ──
    // 动作目录在 push_bridge_config.shortcut_actions（个人云由客户端同步；
    // 老库/站点库无此列时查询失败即视为无目录，不执行）。标记一律从正文剥离。
    let shortcutActionNote = "";
    // 实际执行过的快捷动作标记（原文+在剥离后正文中的位置）：随 outbox 带回
    // 小手机，在原始位置落一对 tool_call/tool_notice——上下文里是标记原文，
    // 角色下一轮才知道自己传过什么参数（否则「换一首歌」会换出同一首）
    let executedShortcutMarker: { text: string; insertAt: number; name: string } | null = null;
    let deferredShortcutCommandId = "";
    let deferredShortcutActionName = "";
    type DeferredShortcutEmail = {
      userId: string;
      commandId: string;
      resultUrl: string;
      actionId: string;
      actionName: string;
      args: Record<string, unknown>;
    };
    let deferredShortcutEmail: DeferredShortcutEmail | null = null;
    // 送达失败要让用户看得见：shortcutActionNote 只进任务日志（result_note），
    // 而角色已经说了"我去看一眼"。把失败摘要挂进 outbox meta 带回客户端，
    // 由客户端写进现实桥动态。成功则保持空串，不打扰。
    let shortcutDeliveryError = "";
    const noteShortcutDelivery = (actionName: string, note: string): string => {
      // 按「成功」反向判断，别去枚举失败关键词——投递路径的文案有中有英，
      // 加一句新的失败文案就会从关键词表里漏出去，静默丢掉本该给用户的提示。
      // 这里只在真正投递出去时收到含 delivered 的 note。
      if (!/delivered/.test(note)) {
        shortcutDeliveryError = `快捷動作「${actionName}」未能送達：${note.replace(/^, /, "")}`.slice(0, 300);
      }
      return note;
    };
    /**
     * 邮件模式的触发信请站点代发。个人云自己发不了信——RESEND_API_KEY 和
     * REALITY_BRIDGE_EMAIL_FROM 是站点的环境变量，用户的 Supabase 边缘函数里
     * 没有也不该有。命令行、结果回传、续跑快照全部留在本项目，站点只发那封信。
     * 失败一律只回一句 note：邮件没发出去不该让整个生成任务失败。
     */
    const deliverShortcutEmailViaSite = async (input: {
      userId: string;
      commandId: string;
      resultUrl: string;
      actionId: string;
      actionName: string;
      args: Record<string, unknown>;
    }): Promise<string> => {
      if (!siteOrigin) return ", shortcut email skipped: site origin unknown";
      if (!input.commandId || !input.resultUrl) return ", shortcut email skipped: command incomplete";
      try {
        const tokenResponse = await rest(
          `push_bridge_config?user_id=eq.${encodeURIComponent(input.userId)}&select=site_bridge_token&limit=1`,
        );
        const tokenRows = tokenResponse.ok
          ? await tokenResponse.json() as { site_bridge_token?: string | null }[]
          : [];
        const siteBridgeToken = String(tokenRows[0]?.site_bridge_token || "");
        // 令牌没同步上来，绝大多数是个人云还没跑过新版 schema（site_bridge_token
        // 是后加的列）。这句会经 outbox meta 显示给用户，所以要写成可操作的。
        if (!siteBridgeToken) {
          return ", 站點代發未啟用：請到「設定 → 雲服務部署」重新部署個人雲";
        }

        const response = await fetch(`${siteOrigin}/api/push/shortcut-commands/deliver-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: siteBridgeToken,
            actionId: input.actionId,
            actionName: input.actionName,
            commandId: input.commandId,
            resultUrl: input.resultUrl,
            arguments: input.args,
          }),
        });
        const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
        return response.ok && data.ok === true
          ? ", shortcut email delivered by site"
          : `, shortcut email failed: ${String(data.error || response.status).slice(0, 80)}`;
      } catch (error) {
        return `, shortcut email failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 80)}`;
      }
    };
    /**
     * 快捷动作投递失败时单独落一条诊断行，而不是往角色那条消息的 meta 上补写。
     *
     * 补写会输给一个竞态：消息行落库并推送之后，用户点开通知，客户端可能在服务端
     * PATCH 之前就把那行读走并 ACK 掉——恰好在"投递失败 + 用户立刻点通知"这种
     * 情况下丢掉错误。诊断行是在投递之后才创建的，不存在赶不上的问题。
     *
     * trigger_key 必须留空：客户端按 trigger_key 去重，跟消息行同键会被当成重复
     * 直接消费掉，根本走不到写动态那段。raw_text 只是占位（列是 NOT NULL），
     * 客户端认 meta.kind 后就短路了，不会生成聊天消息。
     */
    const writeShortcutDeliveryDiagnostic = async () => {
      if (!shortcutDeliveryError) return;
      await rest("push_outbox", {
        method: "POST",
        body: JSON.stringify([{
          id: `out_${crypto.randomUUID()}`,
          user_id: job.user_id,
          job_id: job.id,
          session_id: payload.merge?.sessionId ?? null,
          trigger_key: null,
          raw_text: shortcutDeliveryError,
          meta: { kind: "shortcut_delivery_error", shortcutDeliveryError },
        }]),
      }).catch(() => undefined);
    };

    const deliverDeferredShortcut = async () => {
      // 邮件命令绝不能落到下面的 shortcut-deliver：本网关只发 Web Push，
      // 邮件模式在那边是 409。这里改请站点代发。
      if (deferredShortcutEmail) {
        const pending = deferredShortcutEmail;
        deferredShortcutEmail = null;
        shortcutActionNote += noteShortcutDelivery(pending.actionName, await deliverShortcutEmailViaSite(pending));
        await progress(shortcutActionNote);
        return;
      }
      if (!deferredShortcutCommandId) return;
      const commandId = deferredShortcutCommandId;
      const actionName = deferredShortcutActionName || "快捷動作";
      deferredShortcutCommandId = "";
      deferredShortcutActionName = "";
      try {
        const response = await fetch(`${supabaseUrl}/functions/v1/ai-phone-push?action=shortcut-deliver`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-ai-phone-service-key": serviceKey,
            "x-ai-phone-origin": siteOrigin,
          },
          body: JSON.stringify({ commandId }),
        });
        const data = await response.json().catch(() => ({})) as { ok?: boolean; delivered?: boolean; error?: string };
        const delivered = response.ok && data.ok === true && data.delivered === true;
        shortcutActionNote += delivered
          ? ", shortcut delivered after first reply"
          : noteShortcutDelivery(actionName, `, shortcut delivery failed: ${String(data.error || response.status).slice(0, 80)}`);
        await progress(shortcutActionNote);
      } catch (error) {
        shortcutActionNote += noteShortcutDelivery(actionName, `, shortcut delivery failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 80)}`);
        await progress(shortcutActionNote);
      }
    };
    // shortcut_resume 已经是一次动作结果后的第二轮，禁止它再次解析动作标记，
    // 避免模型不守“不要重复执行”提示时形成递归快捷动作。
    if (!payload.shortcut) {
      const markerMatch = rawText.match(SHORTCUT_MARKER_RE);
      if (markerMatch) {
        const markerText = markerMatch[0];
        // 标记在剥离后正文中的原始位置：对前缀做同一套清洗后取长度（尾部 trim 不影响前缀）
        const cleanedPrefix = rawText.slice(0, markerMatch.index ?? 0)
          .replace(SHORTCUT_MARKER_STRIP_RE, "")
          .replace(/\n{3,}/g, "\n\n")
          .replace(/^\s+/, "");
        rawText = rawText.replace(SHORTCUT_MARKER_STRIP_RE, "").replace(/\n{3,}/g, "\n\n").trim();
        if (!rawText) rawText = "……";
        const markerInsertAt = Math.min(cleanedPrefix.length, rawText.length);
        const wanted = markerMatch[1].trim();
        const wantedArgs = parseShortcutMarkerArgs(markerMatch[2]);
        try {
          const catalogResponse = await rest(
            `push_bridge_config?user_id=eq.${encodeURIComponent(job.user_id)}&select=shortcut_actions&limit=1`,
          );
          const catalogRows = catalogResponse.ok ? await catalogResponse.json() as { shortcut_actions?: unknown }[] : [];
          const catalog = Array.isArray(catalogRows[0]?.shortcut_actions)
            ? catalogRows[0].shortcut_actions as Array<Record<string, unknown>>
            : [];
          const action = catalog.find(entry => String(entry.name ?? "") === wanted);
          if (action) {
            const resultMode = String(action.resultMode ?? "none");
            // 目录里没有 deliveryMode 的是同步过来的老快照（该字段是后加的）。
            // 退回推送仍然能用（只是要对方点一下通知，而不是自动执行），比不投递好；
            // 但要在任务日志里留痕，否则「提示词说自动执行、实际弹了通知」查不出原因。
            // 用户改动作或下一轮桥同步时目录会补上这个字段，属自愈。
            const catalogHasDeliveryMode = typeof action.deliveryMode === "string";
            const deliveryMode = String(action.deliveryMode ?? "push") === "email" ? "email" : "push";
            if (!catalogHasDeliveryMode) shortcutActionNote += ", catalog missing deliveryMode (fell back to push)";
            const continuation = payload.shortcutContinuation;
            const canContinue = resultMode !== "none"
              && Boolean(continuation?.request && continuation.replyMarker && continuation.resultMarker);
            const createResponse = await fetch(`${supabaseUrl}/functions/v1/ai-phone-push?action=shortcut-create`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-ai-phone-service-key": serviceKey,
                "x-ai-phone-origin": siteOrigin,
              },
              body: JSON.stringify({
                actionId: String(action.actionId ?? ""),
                actionName: String(action.name ?? ""),
                shortcutName: String(action.shortcutName ?? ""),
                arguments: wantedArgs,
                resultMode,
                deliveryMode,
                expiresInSeconds: Number(action.expiresInSeconds) || undefined,
                deferDelivery: canContinue,
              }),
            });
            const createData = await createResponse.json().catch(() => ({})) as {
              ok?: boolean;
              command?: { id?: string };
              resultUrl?: string;
            };
            shortcutActionNote = createResponse.ok && createData.ok
              ? `shortcut sent: ${wanted}`
              : `shortcut failed: http ${createResponse.status}`;
            if (createResponse.ok && createData.ok) {
              executedShortcutMarker = { text: markerText, insertAt: markerInsertAt, name: wanted };
            }

            // 邮件模式：个人云没有发信服务（RESEND_API_KEY 是站点的环境变量），
            // 请站点凭 site_bridge_token 代发那封信。命令行与结果回传仍留在本项目。
            // 有续跑的动作等续跑任务挂稳、首条回复送达之后再发（与推送模式同序），
            // 见下方 armed.ok 分支；这里只处理不回传结果、可以立刻触发的动作。
            const emailDelivery: DeferredShortcutEmail = {
              userId: job.user_id,
              commandId: String(createData.command?.id || ""),
              resultUrl: String(createData.resultUrl || ""),
              actionId: String(action.actionId ?? ""),
              actionName: String(action.name ?? ""),
              args: wantedArgs,
            };
            if (createResponse.ok && createData.ok && deliveryMode === "email" && !canContinue) {
              shortcutActionNote += noteShortcutDelivery(
                emailDelivery.actionName,
                await deliverShortcutEmailViaSite(emailDelivery),
              );
            }

            // 需回传结果的动作：武装 shortcut_resume 续跑任务——把刚生成的
            // 回复代入续跑快照的回复占位；结果回传后由本函数把结果代入生成下一轮。
            const commandId = String(createData.command?.id || "");
            if (createResponse.ok && createData.ok && canContinue && commandId && continuation) {
              try {
                const contRequest = JSON.parse(JSON.stringify(continuation.request)) as JobPayload["request"];
                replaceMarker(contRequest.body, continuation.replyMarker, rawText);
                const isImage = resultMode === "image";
                // 识图关着就不送图：送了轻则被模型忽略，重则接口直接 400 让整个
                // 第二轮失败（角色说了"我去看一眼"然后没有下文）。图片位改放一句
                // 说明，OCR 之类的附带文字仍照常经 resultMarker 抵达。
                const canSendImage = isImage && continuation.visionEnabled !== false;
                if (!canSendImage && continuation.imageMarker) {
                  replaceMarker(
                    contRequest.body,
                    continuation.imageMarker,
                    isImage ? SHORTCUT_VISION_OFF_NOTE : "（該動作沒有圖片回傳）",
                  );
                }
                const expiresIn = Math.max(30, Math.min(900, Number(action.expiresInSeconds) || 120));
                const contPayload = {
                  request: contRequest,
                  ...(payload.limits ? { limits: payload.limits } : {}),
                  shortcut: {
                    commandId,
                    actionName: String(action.name ?? "快捷動作"),
                    resultMode,
                    resultMarker: continuation.resultMarker,
                    ...(canSendImage && continuation.imageMarker ? { imageMarker: continuation.imageMarker } : {}),
                    style: "text",
                  },
                  notify: payload.notify,
                  merge: { ...(payload.merge ?? {}), shortcutCommandId: commandId },
                };
                const triggerKey = `shortcut:${commandId}`;
                await rest(
                  `push_jobs?user_id=eq.${encodeURIComponent(job.user_id)}&trigger_key=eq.${encodeURIComponent(triggerKey)}`,
                  { method: "DELETE" },
                ).catch(() => undefined);
                const armed = await rest("push_jobs", {
                  method: "POST",
                  body: JSON.stringify([{
                    id: `job_${crypto.randomUUID()}`,
                    user_id: job.user_id,
                    trigger_key: triggerKey,
                    kind: "shortcut_resume",
                    execute_at: new Date(Date.now() + (expiresIn + 90) * 1000).toISOString(),
                    status: "pending",
                    result_note: "cloud_shortcut_resume",
                    payload: await encryptJobPayload(JSON.stringify(contPayload), payloadKey),
                  }]),
                });
                await armed.text().catch(() => "");
                // 挂载成功与否都要把命令投递出去——命令已经以 deferDelivery 建好，
                // 不投递它就只会静默过期：角色说了"我去看一下"，用户手机什么都收不到。
                // 挂载失败时降级为"没有第二轮"，动作照跑，只是结果不会自动交回角色。
                if (deliveryMode === "email") {
                  deferredShortcutEmail = emailDelivery;
                } else {
                  deferredShortcutCommandId = commandId;
                  deferredShortcutActionName = emailDelivery.actionName;
                }
                shortcutActionNote += armed.ok
                  ? ", continuation armed"
                  : ", continuation arm failed (degraded to one-shot)";
              } catch {
                if (deliveryMode === "email") {
                  deferredShortcutEmail = emailDelivery;
                } else {
                  deferredShortcutCommandId = commandId;
                  deferredShortcutActionName = emailDelivery.actionName;
                }
                shortcutActionNote += ", continuation arm failed (degraded to one-shot)";
              }
            }
          } else {
            shortcutActionNote = `shortcut unknown: ${wanted}`;
          }
        } catch {
          shortcutActionNote = "shortcut catalog unavailable";
        }
      }
    } else {
      // 结果续跑即使被模型诱导再次输出动作标记，也只剥离控制文本，不执行。
      rawText = rawText.replace(/【快捷(?:动|動)作[：:][^】\n]{1,60}】/g, "").replace(/\n{3,}/g, "\n\n").trim();
      if (!rawText) rawText = "……";
    }
    if (shortcutActionNote) await progress(shortcutActionNote);

    // ── 离线改送微信：普通任务由 AI 首行【发到微信】选择；真实微信快捷动作
    // 的结果续跑使用 force，保证第二轮无需模型再次决定渠道也回到同一 bot。 ──
    // 提示詞教的是繁體【發到微信】；簡繁兩種同長度，認得哪個就用哪個
    const WEIXIN_MARKER = ["【发到微信】", "【發到微信】"].find(marker => rawText.slice(0, 200).includes(marker)) ?? "【發到微信】";
    let deliveredViaWeixin = false;
    {
      const head = rawText.slice(0, 200);
      const markerAt = head.indexOf(WEIXIN_MARKER);
      const forceWeixin = payload.weixin?.force === true;
      if (markerAt >= 0 || forceWeixin) {
        if (markerAt >= 0) {
          rawText = (rawText.slice(0, markerAt) + rawText.slice(markerAt + WEIXIN_MARKER.length)).trim();
          if (!rawText) rawText = "……";
          // 微信标记被剥掉后，快捷动作标记的还原位置要跟着前移（消费端还会钳位兜底）
          if (executedShortcutMarker && markerAt < executedShortcutMarker.insertAt) {
            executedShortcutMarker.insertAt = Math.max(0, executedShortcutMarker.insertAt - WEIXIN_MARKER.length);
          }
        }
        const weixinBotId = typeof payload.weixin?.botId === "string" ? payload.weixin.botId : "";
        if (!weixinBotId) await progress(`${forceWeixin ? "forced weixin" : "weixin marker"} but no bot in snapshot`);
        if (weixinBotId) {
          try {
            const secretResponse = await fetch(
              `${supabaseUrl}/storage/v1/object/ai-phone-backup/weixin-cloud/cron-secret.json`,
              { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
            );
            const secret = secretResponse.ok
              ? String(((await secretResponse.json().catch(() => ({}))) as { token?: unknown }).token || "")
              : "";
            if (secret) {
              const sendResponse = await fetch(`${supabaseUrl}/functions/v1/weixin-assistant`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "send-text",
                  token: secret,
                  bot: weixinBotId,
                  text: rawText,
                  ...(typeof payload.merge?.replyAfterLocalMessageId === "string"
                    && typeof payload.merge?.replyAfterCreatedAt === "string"
                    ? {
                        replyAfterLocalMessageId: payload.merge.replyAfterLocalMessageId,
                        replyAfterCreatedAt: payload.merge.replyAfterCreatedAt,
                      }
                    : {}),
                }),
              });
              const sendData = await sendResponse.json().catch(() => ({})) as { ok?: boolean; error?: string };
              deliveredViaWeixin = sendResponse.ok && sendData.ok === true;
              await progress(deliveredViaWeixin
                ? "delivered via weixin"
                : `weixin send failed: ${String(sendData.error || sendResponse.status).slice(0, 120)}`);
            } else {
              await progress("weixin secret missing");
            }
          } catch (err) {
            await progress(`weixin send failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`);
          }
        }
      }
    }
    if (deliveredViaWeixin) {
      if (shortcutStoragePath) {
        await fetch(`${supabaseUrl}/storage/v1/object/shortcut-command-media/${shortcutStoragePath}`, {
          method: "DELETE",
          headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        }).catch(() => undefined);
      }
      await deliverDeferredShortcut();
      await writeShortcutDeliveryDiagnostic();
      await finish("done", `sent via weixin${shortcutActionNote ? `, ${shortcutActionNote}` : ""}`);
      return;
    }

    // 冷场重连的下一发：连发上限内自动排队（用户回来后客户端会撤销并按新周期重挂）。
    // 必须在写 outbox、推送之前排好：用户一点推送就会回到前台消费 outbox 并撤销旧链，
    // 下一发要是那之后才插入，就撤不到，会和客户端新挂的冷场单各跑一条。
    // idleChain（新）：下一发的请求接上这一发刚说的话和新的「现在」，不会重复同一句；
    // idleRepeat（旧客户端挂的单）：原样重放同一份快照，只为兼容已经排队的旧任务。
    let chainJobId = "";
    const idleChain = payload.merge?.idleChain as IdleChainMeta | undefined;
    const idleRepeat = (idleChain ?? payload.merge?.idleRepeat) as IdleChainMeta | undefined;
    if (idleRepeat && Number(idleRepeat.remaining) > 0 && Number(idleRepeat.intervalMs) > 0) {
      const intervalMs = Number(idleRepeat.intervalMs);
      // 落在安静时段内则顺延到时段结束；新版 App 带了作息（nowSlots）时，他在睡觉或繁忙也挪到他醒着
      const plan = planIdleChainFire(Date.now() + intervalMs, idleRepeat.quietWin, idleChain?.nowSlots);
      const nextFire = plan.fireAt;
      const nextMerge = {
        ...payload.merge,
        armAt: new Date(nextFire).toISOString(),
        idleReconnect: { ...(payload.merge?.idleReconnect as Record<string, unknown> ?? {}), firedAt: nextFire },
        idleRepeat: !idleChain && Number(idleRepeat.remaining) - 1 > 0
          ? { ...idleRepeat, remaining: Number(idleRepeat.remaining) - 1 }
          : undefined,
        idleChain: idleChain && Number(idleChain.remaining) - 1 > 0
          ? { ...idleChain, remaining: Number(idleChain.remaining) - 1 }
          : undefined,
      };
      const nextPayload = idleChain
        ? {
          ...payload,
          merge: nextMerge,
          request: {
            ...payload.request,
            // 系统提示里的「此刻」也换成下一发的时间，不留上一发的时间与间隔
            body: refreshNowSection(
              appendIdleContinuation(
                JSON.parse(JSON.stringify(payload.request.body)) as Record<string, unknown>,
                payload.request.providerKind,
                rawText,
                idleContinuationNote(nextFire, nextFire - Date.now(), idleChain.tzOffsetMin),
              ),
              idleSlotNowSection(idleChain.nowSlots, plan.slotIndex) ?? idleNowSection(nextFire, idleChain.tzOffsetMin),
            ) as Record<string, unknown>,
          },
        }
        : { ...payload, merge: nextMerge };
      chainJobId = `job_${crypto.randomUUID()}`;
      await rest("push_jobs", {
        method: "POST",
        body: JSON.stringify([{
          id: chainJobId,
          user_id: job.user_id,
          trigger_key: `${job.trigger_key}+`,
          kind: "timed_task",
          execute_at: new Date(nextFire + 15_000).toISOString(),
          status: "pending",
          payload: await encryptPayload(JSON.stringify(nextPayload), payloadKey),
        }]),
      }).catch(() => undefined);
    }


    await progress(`llm ok, ${rawText.length} chars${deliverAsCall ? ", call" : ""}`);
    const outboxResponse = await rest("push_outbox", {
      method: "POST",
      body: JSON.stringify([{
        id: `out_${crypto.randomUUID()}`,
        user_id: job.user_id,
        job_id: job.id,
        session_id: payload.merge?.sessionId ?? null,
        trigger_key: job.trigger_key,
        raw_text: rawText,
        meta: {
          ...(payload.merge ?? {}),
          pushGenerated: true,
          ...(executedShortcutMarker ? { shortcutMarker: executedShortcutMarker } : {}),
        },
      }]),
    });
    if (!outboxResponse.ok) {
      const detail = await outboxResponse.text().catch(() => "");
      // 这一发没送出去，先排好的下一发也撤掉
      if (chainJobId) await rest(`push_jobs?id=eq.${encodeURIComponent(chainJobId)}`, { method: "DELETE" }).catch(() => undefined);
      await finish("failed", `outbox write failed: ${detail.slice(0, 180) || outboxResponse.status}`);
      return;
    }
    await progress("outbox written, pushing");

    if (shortcutStoragePath) {
      await fetch(`${supabaseUrl}/storage/v1/object/shortcut-command-media/${shortcutStoragePath}`, {
        method: "DELETE",
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      }).catch(() => undefined);
    }

    const vapidResponse = await rest("push_server_config?id=eq.main&select=vapid_public_key,vapid_private_key&limit=1");
    const vapidRows = vapidResponse.ok ? await vapidResponse.json() as { vapid_public_key: string; vapid_private_key: string }[] : [];
    const vapidRow = vapidRows[0];
    let pushed = 0;
    const pushErrors: string[] = [];
    // 安卓壳（FloatShell App）的合成订阅（endpoint 以 shell: 开头）不走 Web Push，
    // 改由 Supabase Realtime 广播送达壳内长连接。
    const webSubs = subs.filter(sub => !sub.endpoint.startsWith("shell:"));
    const hasShellSub = webSubs.length < subs.length;
    const vapid = vapidRow
      ? { publicKey: vapidRow.vapid_public_key, privateKey: vapidRow.vapid_private_key, subject: siteOrigin || "mailto:push@ai-phone.local" }
      : null;
    if (!vapid && webSubs.length > 0) pushErrors.push("no vapid config");
    const title = payload.notify?.title || "小手機";
    const callSessionId = typeof payload.merge?.sessionId === "string" ? payload.merge.sessionId : "";
    // 来电：单条推送（不分段），点开带 ring 参数直达振铃；正文照常进 outbox
    const targetUrl = deliverAsCall && callSessionId
      ? `/?ring=${encodeURIComponent(callSessionId)}&rt=${Date.now()}`
      : (payload.notify?.url || "/");
    let parts = deliverAsCall
      ? ["來電話了…"]
      : splitResponseForPushPreview(rawText).slice(0, 6);
    if (parts.length === 0) parts = ["傳來一則訊息"];

    for (let index = 0; index < parts.length; index += 1) {
      if (index > 0) await sleep(500);
      const partBody = parts[index].slice(0, 80);
      const message = JSON.stringify({
        type: deliverAsCall ? "incoming_call" : "chat_outbox",
        title: deliverAsCall ? `📞 ${title}` : title,
        body: partBody,
        tag: `${job.id}-${index}`,
        url: targetUrl,
        ...(deliverAsCall ? { sessionId: callSessionId, callTs: Date.now() } : {}),
      });
      if (vapid) {
        for (const sub of webSubs) {
          try {
            const status = await sendWebPushRaw(sub, message, vapid, 3600);
            if (status === 404 || status === 410) {
              await rest(`push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, { method: "DELETE" }).catch(() => undefined);
            } else if (status >= 400) {
              pushErrors.push(`http ${status}`);
            } else {
              pushed += 1;
            }
          } catch (err) {
            pushErrors.push((err instanceof Error ? err.message : String(err)).slice(0, 80));
          }
        }
      }
      if (hasShellSub) {
        try {
          const response = await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
            method: "POST",
            headers: restHeaders,
            body: JSON.stringify({
              messages: [{
                topic: `shellpush:${job.user_id}`,
                event: "notify",
                payload: {
                  title: deliverAsCall ? `📞 ${title}` : title,
                  body: partBody,
                  url: targetUrl,
                  // 老壳不认识这些字段 → 照常显示普通通知，自然向下兼容
                  ...(deliverAsCall ? { kind: "call", characterName: title, sessionId: callSessionId, callTs: Date.now() } : {}),
                },
              }],
            }),
          });
          await response.text().catch(() => undefined);
          if (response.ok) pushed += 1;
          else pushErrors.push(`shell http ${response.status}`);
        } catch (err) {
          pushErrors.push(`shell ${(err instanceof Error ? err.message : String(err)).slice(0, 60)}`);
        }
      }
      await progress(`pushed ${index + 1}/${parts.length}${pushErrors.length ? `, errors: ${pushErrors[0]}` : ""}`);
    }

    // 第一轮正文已经落库并完成推送后，再发“运行快捷指令”通知。用户看到的
    // 顺序稳定为：角色先说话 → 运行动作 → 结果回来后角色再说话。
    await deliverDeferredShortcut();

    await writeShortcutDeliveryDiagnostic();

    await finish("done", `generated, pushed ${pushed}${shortcutActionNote ? `, ${shortcutActionNote}` : ""}${pushErrors.length ? `, errors: ${pushErrors.slice(0, 3).join(" | ")}` : ""}`);
  } catch (err) {
    await finish("failed", err instanceof Error ? err.message : String(err));
  }
  };

  const work = runJob();
  const edgeRuntime = (globalThis as { EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void } }).EdgeRuntime;
  if (edgeRuntime?.waitUntil) edgeRuntime.waitUntil(work);
  else await work;
  return new Response("accepted", { status: 200 });
});
