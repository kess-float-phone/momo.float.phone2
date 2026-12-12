import { NextResponse } from "next/server";

import { cleanAccountText } from "@/lib/server/account-auth";
import { shortcutEmailSubjectTag } from "@/lib/shortcut-email";
import { getVerifiedShortcutEmailRecipient, sendShortcutEmail } from "@/lib/server/shortcut-email-service";
import { encodeSupabaseFilter, formatSupabaseRestError, getSupabaseServerConfig, supabaseRestFetch } from "@/lib/server/supabase-rest";

/**
 * 雲端代發觸發郵件（無登入態，憑 bridge_token 認賬號）。
 *
 * 為什麼要有這條路由：郵件模式的快捷動作靠 iOS 自動化「收到信就跑」，是唯一
 * 無需使用者點確認的通道，恰恰最適合 App 被殺、由雲端接管生成的場景。但發信要
 * RESEND_API_KEY / REALITY_BRIDGE_EMAIL_FROM，這是站點的環境變數，使用者自己的
 * Supabase 邊緣函數里沒有（ai-phone-push 的投遞實現只會發 Web Push）。所以讓
 * 個人雲把「發這封信」外包給站點：站點只管發信，命令列、結果回傳、續跑快照
 * 全部留在個人雲閉環，這邊不碰命令表也不寫命令狀態。
 *
 * 自部署使用者的「站點」就是他自己那份部署，走的是同一條程式碼路徑。
 *
 * ── 信任邊界（改動前先讀這一段）──
 * 站點看不到個人雲那張命令表，做不到跨庫核對命令本身，所以用兩道旁證把關：
 *   1. actionId 必須在客戶端同步上來的 email_action_ids 白名單裡；
 *   2. 結果回傳地址必須落在該賬號登記的個人雲源站上（resultUrlAllowed），
 *      令牌洩露也沒法把快捷指令的輸出引到別處。
 *
 * 仍未做的是**按各動作自己的 schema 校驗引數**——引數由模型填寫、原樣進郵件正文。
 * 也就是說，能影響角色上下文的人（群成員、工具抓回的網頁、自定義 APP）理論上能
 * 誘匯出一次帶任意引數的白名單內動作。要收緊就得把每個動作的 schema 也同步過來。
 */

/** 頻控與 ai-phone-push 的 shortcut-create 同級：每分鐘至多 6 封。 */
/** 僅供 RPC 缺失時的回退實現使用；須與 push_shortcut_email_claim_slot 裡寫死的值一致。 */
const CLOUD_DELIVERY_WINDOW_MS = 60_000;
const CLOUD_DELIVERY_MAX_PER_WINDOW = 6;
const MAX_ARGS_BYTES = 4000;
/** 與簽發方 supabase/functions/ai-phone-push 的 SHORTCUT_COMMAND_ID_PATTERN 保持一致。 */
const SHORTCUT_COMMAND_ID_PATTERN = /^cmd_[a-z0-9-]{20,80}$/i;

type BridgeConfigRow = { user_id: string; cloud_origin: string | null; email_action_ids: string[] | null };
type EmailThrottleRow = { cloud_delivery_count: number | null; cloud_delivery_window_start: string | null };

function fail(error: string, status: number) {
    return NextResponse.json({ ok: false, error }, { status });
}

/** 結果回傳地址必須落在該賬號登記的個人雲源站上。令牌洩露也無法把輸出引去別處。 */
function resultUrlAllowed(resultUrl: string, cloudOrigin: string | null): boolean {
    if (!cloudOrigin) return false;
    try {
        const target = new URL(resultUrl);
        if (target.protocol !== "https:") return false;
        return target.origin === new URL(cloudOrigin).origin;
    } catch {
        return false;
    }
}

/** 函式不存在、或還是舊的三引數簽名（找不到匹配過載）都算「沒有可用 RPC」。 */
function isMissingClaimSlotRpc(error: string): boolean {
    return /push_shortcut_email_claim_slot|PGRST202|Could not find the function|schema cache|does not exist/i.test(error);
}

/**
 * 固定視窗頻控。優先走行鎖下讀改寫的 RPC，兩個併發請求不會都讀到舊計數而雙雙放行。
 * 老庫沒建這個函式時退回非原子實現——功能不能因為少跑一段 DDL 就整個失效，
 * 代價只是併發下同一視窗可能多放行一兩封。
 */
async function claimDeliverySlot(userId: string): Promise<boolean> {
    // 視窗與上限由函式內部寫死（它是 security definer，引數越少攻擊面越小），
    // 這裡只傳 user_id。老庫若還是三引數簽名，下面的 miss 判定會走回退實現。
    const rpc = await supabaseRestFetch<boolean>("rpc/push_shortcut_email_claim_slot", {
        method: "POST",
        body: JSON.stringify({ p_user_id: userId }),
    });
    if (rpc.ok) return rpc.data === true;
    if (!isMissingClaimSlotRpc(rpc.error)) throw new Error(rpc.error);

    const filter = `push_shortcut_email_config?user_id=eq.${encodeSupabaseFilter(userId)}`;
    const current = await supabaseRestFetch<EmailThrottleRow[]>(
        `${filter}&select=cloud_delivery_count,cloud_delivery_window_start&limit=1`,
    );
    if (!current.ok) throw new Error(current.error);
    const row = current.data[0];
    if (!row) return false;

    const now = Date.now();
    const startedAt = Date.parse(String(row.cloud_delivery_window_start ?? ""));
    const withinWindow = Number.isFinite(startedAt) && now - startedAt < CLOUD_DELIVERY_WINDOW_MS;
    const count = withinWindow ? Number(row.cloud_delivery_count) || 0 : 0;
    if (withinWindow && count >= CLOUD_DELIVERY_MAX_PER_WINDOW) return false;

    await supabaseRestFetch(filter, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
            cloud_delivery_count: count + 1,
            ...(withinWindow ? {} : { cloud_delivery_window_start: new Date(now).toISOString() }),
        }),
    }).catch(() => undefined);
    return true;
}

export async function POST(request: Request) {
    try {
        if (!getSupabaseServerConfig()) return fail("Supabase 環境變數未配置。", 503);

        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const token = cleanAccountText(body.token, 100);
        if (!token) return fail("缺少 token。", 400);

        const actionId = cleanAccountText(body.actionId, 100);
        const actionName = cleanAccountText(body.actionName, 60);
        const commandId = cleanAccountText(body.commandId, 100);
        const resultUrl = cleanAccountText(body.resultUrl, 600);
        if (!actionId || !actionName || !commandId || !resultUrl) return fail("快捷動作引數不完整。", 400);
        if (!SHORTCUT_COMMAND_ID_PATTERN.test(commandId)) return fail("命令 ID 無效。", 400);

        const args = body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
            ? body.arguments as Record<string, unknown>
            : {};
        if (JSON.stringify(args).length > MAX_ARGS_BYTES) return fail("快捷動作引數過大。", 413);

        const config = await supabaseRestFetch<BridgeConfigRow[]>(
            `push_bridge_config?bridge_token=eq.${encodeSupabaseFilter(token)}`
            + `&select=user_id,cloud_origin,email_action_ids&limit=1`,
        );
        // 這是公開路由：庫的原始報錯只寫日誌，不回給呼叫方
        if (!config.ok) {
            console.warn("[DeliverEmail] bridge config lookup failed:", config.error);
            return fail("服務暫時不可用。", 500);
        }
        const row = config.data[0];
        if (!row?.user_id) return fail("令牌無效。", 403);

        if (!resultUrlAllowed(resultUrl, row.cloud_origin)) {
            return fail("結果回傳地址不在該賬號登記的個人雲源站上。", 403);
        }

        // 只放行客戶端登記過的郵件動作。站點看不到個人雲的命令表，沒有這道白名單
        // 就只能相信呼叫方報上來的 actionId，等於拿到 bridge_token 就能觸發任意
        // 快捷指令——而快捷指令是使用者自己登記的，不能假定它一定無害。
        const allowedActionIds = Array.isArray(row.email_action_ids) ? row.email_action_ids : [];
        if (!allowedActionIds.includes(actionId)) {
            return fail("該動作不在此賬號登記的雲端代發白名單內。", 403);
        }

        const recipient = await getVerifiedShortcutEmailRecipient(row.user_id);
        if (!recipient) return fail("請先驗證接收郵箱。", 409);

        if (!await claimDeliverySlot(row.user_id)) return fail("雲端代發郵件過於頻繁，請稍後再試。", 429);

        // 正文與前臺同構：iOS 自動化按主題裡的動作標籤分流，按 JSON 取引數與回傳地址。
        await sendShortcutEmail({
            to: recipient,
            subject: `${shortcutEmailSubjectTag(actionId)} ${actionName}`,
            text: JSON.stringify({ ...args, commandId, resultUrl }),
            idempotencyKey: `shortcut-command-${commandId}`,
        });
        return NextResponse.json({ ok: true, delivered: true, deliveryMode: "email" });
    } catch (err) {
        const message = formatSupabaseRestError(err instanceof Error ? err.message : String(err));
        console.warn("[DeliverEmail] failed:", message);
        // 「郵件服務尚未配置」是呼叫方需要知道的配置結論，可以回傳；
        // 其餘錯誤可能帶庫結構細節，公開路由上一律收斂成一句話。
        const configurationIssue = /尚未配置|收件郵箱/.test(message);
        return NextResponse.json(
            { ok: false, delivered: false, error: configurationIssue ? message : "代發郵件失敗。" },
            { status: configurationIssue ? 503 : 500 },
        );
    }
}
