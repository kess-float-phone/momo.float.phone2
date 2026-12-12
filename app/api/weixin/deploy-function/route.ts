// app/api/weixin/deploy-function/route.ts
// 代理轉發 Supabase 管理介面的雲函式部署請求，解決瀏覽器 CORS 限制
// （api.supabase.com 不對第三方站點來源返回 CORS 放行頭，瀏覽器直連會被攔截；
// 與 /api/weixin 代理 iLink 是同一類問題）。
// 使用者的 Access Token 僅在本次請求中透傳給 Supabase，不儲存、不寫日誌。

import { NextResponse } from "next/server";

export const runtime = "nodejs";

// Netlify Functions 預設 10s 超時，Pro 26s；部署上傳通常幾秒內完成。
export const maxDuration = 25;

const FUNCTION_SLUG = "weixin-assistant";

type DeployRequest = {
    ref?: string;
    token?: string;
    code?: string;
};

export async function POST(req: Request) {
    let payload: DeployRequest;
    try {
        payload = await req.json() as DeployRequest;
    } catch {
        return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }

    const ref = typeof payload.ref === "string" ? payload.ref.trim() : "";
    const token = typeof payload.token === "string" ? payload.token.trim() : "";
    const code = typeof payload.code === "string" ? payload.code : "";
    if (!/^[a-z0-9]{15,40}$/.test(ref)) {
        return NextResponse.json({ error: "invalid_ref" }, { status: 400 });
    }
    if (!token) {
        return NextResponse.json({ error: "missing_token" }, { status: 400 });
    }
    // 只接受本產品的雲函式程式碼（含入口標記），防止被當成任意部署介面濫用
    if (!code || code.length > 512_000 || !code.includes("Deno.serve") || !code.includes("ai-phone-weixin")) {
        return NextResponse.json({ error: "invalid_code" }, { status: 400 });
    }

    const form = new FormData();
    form.append("metadata", JSON.stringify({
        name: FUNCTION_SLUG,
        entrypoint_path: "index.ts",
        verify_jwt: false,
    }));
    form.append("file", new Blob([code], { type: "application/typescript" }), "index.ts");

    let upstream: Response;
    try {
        upstream = await fetch(
            `https://api.supabase.com/v1/projects/${ref}/functions/deploy?slug=${FUNCTION_SLUG}`,
            { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form },
        );
    } catch {
        return NextResponse.json({ error: "upstream_unreachable" }, { status: 502 });
    }

    const text = await upstream.text();
    return new NextResponse(text, {
        status: upstream.status,
        headers: { "Content-Type": upstream.headers.get("content-type") || "application/json" },
    });
}
