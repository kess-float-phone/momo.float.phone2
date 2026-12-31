// 聊天室的失敗說明：對話裡只剩一行小字，原文收在小視窗；中轉站包好幾層的原因要拿得到
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { explainProviderError } from "../../lib/provider-error-text";
import { isTechnicalNotice, noticeKind, noticeView, staleNotices } from "../../lib/chat-line-notes";
import { failureDetail, openReplyFailures, pushReplyFailure } from "../../lib/reply-failure";
import { loadChatMessages, pushChatMessage, deleteChatMessagesByIds, type ChatMessage } from "../../lib/chat-storage";
import { beginRegenerate, finishRegenerate } from "../../lib/reply-versions";
import { saveApiConfigs } from "../../lib/settings-storage";

const relay = (inner: string, depth: number) => {
    let body = JSON.stringify({ error: { message: inner } });
    for (let i = 1; i < depth; i += 1) body = JSON.stringify({ error: { message: `bad response from the relay channel, protocol upstream 400: ${body}` } });
    return `API Error 400: ${body}`;
};
const REAL = "messages.3: tool_use ids were found without tool_result blocks";

test("包一層、兩層、三層：拿到最裡面那句", () => {
    for (const depth of [1, 2, 3]) assert.equal(explainProviderError(relay(REAL, depth)), `服務商拒絕了這次請求（400）：${REAL}`, String(depth));
});

test("包起來的原因對得上白話的照樣翻", () => {
    assert.match(explainProviderError(relay("Your credit balance is too low", 3))!, /額度用完了/);
    assert.match(explainProviderError(`API Error 400: ${JSON.stringify({ error: { message: "relay said: upstream 429: {\"error\":{\"message\":\"slow down\"}}" } })}`)!, /請求太密/);
});

test("JSON 不完整、網頁錯誤", () => {
    const cut = relay(REAL, 2).slice(0, -30);
    assert.match(explainProviderError(cut)!, /^服務商拒絕了這次請求（400）：messages\.3: tool_use/);
    assert.equal(explainProviderError("API Error 400: <!DOCTYPE html><html><style>a{}</style><body>Bad Request</body></html>"), "服務商拒絕了這次請求（400）");
    assert.equal(explainProviderError(`API Error 400: ${JSON.stringify({ message: "<html><body>nope</body></html>" })}`), "服務商拒絕了這次請求（400）");
});

const line = (content: string, extra: Partial<ChatMessage> = {}) => ({ content, ...extra });

test("一行小字和小視窗的字", () => {
    const of = (content: string) => { const v = noticeView(line(content)); return [v.label, v.action, v.page]; };
    assert.deepEqual(of("⚠️ 回覆失敗：服務商那邊暫時出錯，等一下再試（502）"), ["沒收到回覆", "重新生成", null]);
    assert.deepEqual(of("⚠️ 回覆失敗：帳號額度用完了，到服務商那邊儲值，或到「API 設定」換一組（402）"), ["API 額度用完了", "去設定", "api"]);
    assert.deepEqual(of("⚠️ 後臺回覆失敗：API Key 不對或已失效，到「API 設定」重貼一次（401）"), ["API 金鑰失效了", "去設定", "api"]);
    assert.deepEqual(of("⚠️ 回覆失敗：還沒有可用的 API，先到「API 設定」加一組"), ["API 還沒設定好", "去設定", "api"]);
    assert.deepEqual(of("⚠️ 回覆失敗：找不到這個模型，到「API 設定」檢查模型名稱（404）"), ["找不到這個模型", "去設定", "api"]);
    assert.deepEqual(of("⚠️ 收到一半斷線了，下面只有前面那段；想要完整的可以長按重試（會再算一次）"), ["只收到一半", "重新生成", null]);
    assert.deepEqual(of("⚠️ 上次收到一半 App 就被關掉了，下面是已經收到的部分；想要完整的可以長按重試（會再算一次）"), ["只收到一半", "重新生成", null]);
    assert.deepEqual(of("⚠️ 動作沒有完成：沒有成功"), ["動作沒做完", "重新生成", null]);
    // 連不上是暫時的，不叫她去設定
    assert.equal(noticeView(line("⚠️ 回覆失敗：連不上服務商，先看網路；網路正常就到「API 設定」檢查 Base URL")).action, "重新生成");
    // 對不上白話
    const unknown = noticeView(line("⚠️ 回覆失敗：服務商拒絕了這次請求（400）：weird thing", { noticeDetail: relay(REAL, 2) }));
    assert.equal(unknown.reason, "模型那邊拒絕了這次請求");
    assert.ok(unknown.detail.includes(REAL));
    assert.equal(noticeView(line("⚠️ 回覆失敗：Cannot read properties of undefined")).reason, "這次沒有成功，再試一次");
    // 舊資料只有原始代碼的也翻成白話
    assert.equal(noticeView(line(`⚠️ 回覆失敗：API 錯誤 401: {"error":{"message":"bad key"}}`)).label, "API 金鑰失效了");
});

const SECRET = "relaykey-0123456789abcdef";
test("完整訊息和複製的內容不帶金鑰", () => {
    saveApiConfigs([{ id: "a1", name: "示範", provider: "openai", apiKey: SECRET, baseUrl: "https://x.test/v1", defaultModel: "m" } as never]);
    const raw = `API Error 401: ${SECRET} https://x.test/v1/chat?key=abcdef123456789 and ?key=zzzzzzzzzz9999 Bearer abcdefgh12345678 sk-abcdefghijklmnop1234`;
    for (const out of [failureDetail(new Error(raw))!, noticeView(line(`⚠️ 回覆失敗：${raw.replace(SECRET, "x")}`)).detail])
        assert.doesNotMatch(out, /0123456789abcdef|abcdef123456789|zzzzzzzzzz|abcdefgh12345678|abcdefghijklmnop/);
});

let n = 0;
let sessionId = "";
const push = (role: ChatMessage["role"], content: string, extra: Partial<ChatMessage> = {}) => pushChatMessage({ sessionId, role, content, ...extra });
const shown = () => { const all = loadChatMessages(sessionId), stale = staleNotices(all); return all.filter(m => isTechnicalNotice(m) && !stale.has(m.id)); };
beforeEach(() => { sessionId = `s${n += 1}`; });
const FAIL = "⚠️ 回覆失敗：服務商那邊暫時出錯，等一下再試（502）";

test("失敗兩次只有一行；成功後消失", () => {
    push("user", "在嗎");
    pushReplyFailure(sessionId, FAIL, undefined, new Error("API Error 502: boom"));
    pushReplyFailure(sessionId, FAIL, "tool_notice");
    assert.equal(shown().length, 1);
    assert.equal(openReplyFailures(sessionId).length, 1);
    push("assistant", "在");
    assert.equal(shown().length, 0);
});

test("舊說明只變樣子：最多一行、被後面回覆取代的不顯示、資料一個字沒動", () => {
    push("user", "一"); push("system", FAIL); push("assistant", "好", { responseBatchId: "b1" });
    push("system", "⚠️ 主動聯絡失敗：連線逾時（稍後會自動重試，不再重複提示）");
    push("system", "⚠️ 追發失敗：連線逾時");
    push("system", "⚠️ 群聊後私下找你失敗：連線逾時（不會重送）");
    push("user", "二"); push("system", FAIL); push("system", FAIL);
    const before = JSON.stringify(loadChatMessages(sessionId));
    assert.deepEqual(shown().map(m => m.content), [FAIL]);
    assert.equal(shown()[0].id, loadChatMessages(sessionId).at(-1)!.id);
    assert.equal(JSON.stringify(loadChatMessages(sessionId)), before);
});

test("收到一半：下面是前半段時還在，她又聊過、或換了一輪就收掉", () => {
    const CUT = "⚠️ 收到一半斷線了，下面只有前面那段；想要完整的可以長按重試（會再算一次）";
    push("user", "說故事"); push("system", CUT, { mediaType: "tool_notice" }); push("assistant", "從前", { responseBatchId: "b1" });
    assert.equal(shown().length, 1);
    push("user", "然後呢");
    assert.equal(shown().length, 1);
    push("assistant", "沒有然後", { responseBatchId: "b2" });
    assert.equal(shown().length, 0);
    deleteChatMessagesByIds(sessionId, loadChatMessages(sessionId).filter(m => m.role === "user").slice(-1).map(m => m.id));
    assert.equal(shown().length, 0);
});

test("重新生成成功：上面那行收到一半跟著收掉；沒生成就留著", () => {
    for (const ok of [false, true]) {
        sessionId = `r${ok}`;
        push("user", "說故事"); push("system", "⚠️ 收到一半斷線了，下面只有前面那段", { mediaType: "tool_notice" });
        const cut = push("assistant", "從前", { responseBatchId: "b1" });
        assert.ok(beginRegenerate(sessionId, cut.id));
        if (ok) push("assistant", "很久很久以前", { responseBatchId: "b2" });
        assert.equal(finishRegenerate(sessionId), ok ? "new" : "restored");
        assert.equal(loadChatMessages(sessionId).some(m => m.role === "system"), !ok);
    }
});

test("背景失敗不寫進對話，原因進底層呼叫大模型日誌；她自己按的才寫", () => {
    const code = readFileSync("lib/follow-up-service.ts", "utf8");
    assert.doesNotMatch(code, /⚠️ (?:追發|主動聯絡|經期關心|群聊後私下找你|\$\{failureLabel\})/);
    assert.equal(code.split("logBackgroundFailure(").length - 1, 6);
    assert.equal(noticeKind("⚠️ 晚點來找你失敗：x"), "background");
});

test("失敗說明不進提示詞", () => {
    for (const content of [FAIL, "⚠️ 收到一半斷線了，下面只有前面那段", "⚠️ 動作沒有完成：沒有成功"]) assert.ok(isTechnicalNotice({ role: "system", content }));
    for (const file of ["lib/llm-prompt-assembler.ts", "lib/short-term-assembler.ts"]) assert.match(readFileSync(file, "utf8"), /isTechnicalNotice/);
});

test("泡泡上下間距照 LINE：同一人 6、換人 7、小字上下 12（列表本身隔 16）", () => {
    const css = readFileSync("styles/chat.css", "utf8"), art = readFileSync("styles/chat-room-art.css", "utf8");
    assert.match(art, /--chat-row-offset: -9px;/);
    assert.match(css, /data-role="user"\]\[data-consecutive\]\) \{\n  --chat-row-offset: -10px;/);
    assert.match(css, /\[data-after-note\]\) \{ --chat-row-offset: -4px; \}/);
});
