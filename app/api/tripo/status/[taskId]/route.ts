import { NextRequest, NextResponse } from "next/server";
import { tripoFetch } from "../../proxy-fetch";

const API_KEY = process.env.TRIPO_API_KEY || "";
const BASE = "https://api.tripo3d.ai/v2/openapi";

/**
 * 任務狀態查詢：純 JSON 轉發，成功時附帶 Tripo 的模型下載直鏈。
 *
 * 刻意不做服務端下載/減面：serverless 函式磁碟只讀、沒有 CLI、響應上限
 * 6MB，舊的「下載落盤 + npx gltf-transform」只在本地 dev 可用，線上必掛。
 * 現在模型由瀏覽器直連 Tripo 下載，減面/縮貼圖在瀏覽器完成
 * （components/world-builder/model-optimize.ts）——Netlify 只承擔輕量轉發。
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ taskId: string }> }
) {
  try {
    const { taskId } = await params;
    const body = await req.json().catch(() => ({}));
    const userKey = typeof body?.apiKey === "string" && body.apiKey.trim() ? body.apiKey.trim() : API_KEY;
    if (!userKey) {
      return NextResponse.json({ error: "缺少 API Key" }, { status: 400 });
    }

    const res = await tripoFetch(`${BASE}/task/${taskId}`, {
      headers: { Authorization: `Bearer ${userKey}` },
    });
    const data = await res.json();
    const task = data.data;

    if (!task) {
      // 金鑰不對和任務不見了要分開講
      if (res.status === 401 || res.status === 403 || [401, 403, 1002].includes(data.code)) {
        return NextResponse.json({ error: "API Key 驗證失敗，請檢查 Key" }, { status: 401 });
      }
      return NextResponse.json({ error: "任務不存在", detail: data }, { status: 404 });
    }

    const result: { status: string; progress: number; modelUrl?: string; error?: string } = {
      status: task.status,
      progress: task.progress ?? 0,
    };

    if (task.status === "success") {
      const glbUrl = task.output?.model || task.output?.pbr_model;
      if (glbUrl) result.modelUrl = glbUrl;
    }

    if (task.status === "failed" || task.status === "cancelled") {
      result.error = task.status;
    }

    return NextResponse.json(result);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
