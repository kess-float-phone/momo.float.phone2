import { NextRequest, NextResponse } from "next/server";
import { tripoFetch } from "../proxy-fetch";

const BASE = "https://api.tripo3d.ai/v2/openapi";

const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** 依實際圖種標型別（先看 MIME，再看副檔名），認不出來才當 jpg */
function imageType(file: File): string {
  const kind = file.type.match(/^image\/(png|jpeg|webp)$/)?.[1]
    ?? file.name.toLowerCase().match(/\.(png|jpe?g|webp)$/)?.[1];
  return !kind || kind === "jpeg" ? "jpg" : kind;
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "";

    // 圖生3D：multipart/form-data（支援單圖和多圖）
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const files = formData.getAll("files") as File[];
      const apiKey = trimmed(formData.get("apiKey"));
      const faceLimitText = trimmed(formData.get("faceLimit")) || "0";
      const faceLimit = Number(faceLimitText);

      if (!files.length) return NextResponse.json({ error: "缺少圖片檔案" }, { status: 400 });
      if (!apiKey) return NextResponse.json({ error: "缺少 API Key" }, { status: 400 });

      // 「1,000」這類寫法寧可擋下，不要送出錯的面數白花額度
      if (!/^\d+$/.test(faceLimitText)) return NextResponse.json({ error: "面數格式不正確" }, { status: 400 });

      // 上傳所有圖片獲取 tokens
      const imageTokens: string[] = [];
      for (const [index, file] of files.entries()) {
        const uploadForm = new FormData();
        // 中文等非 Latin-1 檔名會讓 undici 寫 multipart 頭時拋
        // ByteString 錯誤——重包成 ASCII 安全名（副檔名保留）
        const ext = (file.name.match(/\.([a-zA-Z0-9]+)$/)?.[1] || "png").toLowerCase();
        uploadForm.append("file", new File([file], `image_${index}.${ext}`, { type: file.type || "image/png" }));
        const uploadRes = await tripoFetch(`${BASE}/upload`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}` },
          body: uploadForm,
        });
        const uploadData = await uploadRes.json();
        if (!uploadData.data?.image_token) {
          return NextResponse.json({ error: uploadData.message ? `圖片上傳失敗：${uploadData.message}` : "圖片上傳失敗", detail: uploadData }, { status: 502 });
        }
        imageTokens.push(uploadData.data.image_token);
      }

      // 單圖 → image_to_model，多圖 → multiview_to_model
      let taskBody: any;
      if (imageTokens.length === 1) {
        taskBody = {
          type: "image_to_model",
          file: { type: imageType(files[0]), file_token: imageTokens[0] },
        };
      } else {
        taskBody = {
          type: "multiview_to_model",
          files: imageTokens.map((token, i) => ({ type: imageType(files[i]), file_token: token })),
        };
      }
      if (faceLimit > 0) taskBody.face_limit = faceLimit;

      const taskRes = await tripoFetch(`${BASE}/task`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(taskBody),
      });
      const taskData = await taskRes.json();
      if (!taskData.data?.task_id) {
        return NextResponse.json({ error: taskData.message ? `建立任務失敗：${taskData.message}` : "建立任務失敗", detail: taskData }, { status: 502 });
      }
      return NextResponse.json({ taskId: taskData.data.task_id });
    }

    // 文生3D：JSON body
    const body = await req.json();
    const { faceLimit } = body;
    const prompt = trimmed(body.prompt);
    const apiKey = trimmed(body.apiKey);
    if (!prompt) return NextResponse.json({ error: "缺少 prompt" }, { status: 400 });
    if (!apiKey) return NextResponse.json({ error: "缺少 API Key" }, { status: 400 });

    const taskBody: any = { type: "text_to_model", prompt };
    if (faceLimit > 0) taskBody.face_limit = faceLimit;

    const taskRes = await tripoFetch(`${BASE}/task`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(taskBody),
    });
    const taskData = await taskRes.json();
    if (!taskData.data?.task_id) {
      return NextResponse.json({ error: taskData.message ? `建立任務失敗：${taskData.message}` : "建立任務失敗", detail: taskData }, { status: 502 });
    }
    return NextResponse.json({ taskId: taskData.data.task_id });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
