"use client";

import { useEffect, useRef, useState } from "react";

import "./verify.css";

const QUERY_CODE_KEY = "float_verify_query_code";

type StatusResult = {
  status: "pending" | "approved" | "rejected";
  activationCode: string | null;
  note: string | null;
};

export default function VerifyPage() {
  const [tab, setTab] = useState<"apply" | "check">("apply");
  const [contact, setContact] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [queryCode, setQueryCode] = useState("");
  const [checkCode, setCheckCode] = useState("");
  const [statusResult, setStatusResult] = useState<StatusResult | null>(null);
  const [copied, setCopied] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function copyText(text: string, key: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      }
      setCopied(key);
      setTimeout(() => setCopied(current => (current === key ? "" : current)), 1800);
    } catch {
      setError("複製失敗，請長按手動複製。");
    }
  }

  useEffect(() => {
    document.title = "Float · 內測資格申請";
    try {
      const saved = window.localStorage.getItem(QUERY_CODE_KEY) || "";
      if (saved) {
        setCheckCode(saved);
        setTab("check");
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  function pickFile(picked: File | null) {
    setError("");
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (!picked) { setFile(null); setPreviewUrl(""); return; }
    if (!["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(picked.type)) {
      setError("只支援 JPG、PNG、WebP 圖片。"); return;
    }
    if (picked.size > 4 * 1024 * 1024) {
      setError("圖片過大，請壓縮到 4MB 以內再上傳。"); return;
    }
    setFile(picked);
    setPreviewUrl(URL.createObjectURL(picked));
  }

  async function submit() {
    if (busy) return;
    setError("");
    if (!contact.trim()) { setError("請填寫小紅書暱稱。"); return; }
    if (!file) { setError("請上傳一張證明圖片。"); return; }
    setBusy(true);
    try {
      const formData = new FormData();
      formData.set("contact", contact.trim());
      formData.set("file", file);
      const response = await fetch("/api/verify/submit", { method: "POST", body: formData });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "提交失敗，請稍後再試。");
      setQueryCode(data.queryCode);
      setCheckCode(data.queryCode);
      try { window.localStorage.setItem(QUERY_CODE_KEY, data.queryCode); } catch { /* ignore */ }
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失敗，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    if (busy) return;
    setError("");
    setStatusResult(null);
    const code = checkCode.trim().toUpperCase();
    if (!code) { setError("請輸入查詢碼。"); return; }
    setBusy(true);
    try {
      const response = await fetch(`/api/verify/status?code=${encodeURIComponent(code)}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "查詢失敗，請稍後再試。");
      setStatusResult({ status: data.status, activationCode: data.activationCode, note: data.note });
      try { window.localStorage.setItem(QUERY_CODE_KEY, code); } catch { /* ignore */ }
    } catch (err) {
      setError(err instanceof Error ? err.message : "查詢失敗，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="vr-root">
      <div className="vr-brand">Float</div>
      <div className="vr-brand-sub">內測資格申請 · Adult Verification</div>

      <section className="vr-card">
        <div className="vr-tabs">
          <button type="button" className={`vr-tab${tab === "apply" ? " on" : ""}`} onClick={() => { setTab("apply"); setError(""); }}>提交申請</button>
          <button type="button" className={`vr-tab${tab === "check" ? " on" : ""}`} onClick={() => { setTab("check"); setError(""); }}>查詢進度</button>
        </div>

        {error ? <div className="vr-error">{error}</div> : null}

        {tab === "apply" ? (
          queryCode ? (
            <div>
              <div className="vr-code-box">
                <div className="vr-code-label">你的查詢碼 · 請務必儲存</div>
                <div className="vr-code-value">{queryCode}</div>
                <button type="button" className="vr-copy-btn" onClick={() => copyText(queryCode, "query")}>
                  {copied === "query" ? "✓ 已複製" : "複製查詢碼"}
                </button>
              </div>
              <div className="vr-warn">
                ⚠️ 查詢碼是領取啟用碼的<b>唯一憑證</b>，請立即<b>複製併發給自己</b>（或截圖儲存）。
                忘記查詢碼將無法查到稽核結果，只能重新提交申請。
              </div>
              <div className="vr-note">
                稽核完成後，回到本頁「查詢進度」輸入查詢碼即可領取啟用碼。
                查詢碼已自動儲存在當前瀏覽器中，但換裝置或清快取後，只能靠你自己儲存的找回。
              </div>
              <button type="button" className="vr-btn ghost" onClick={() => { setTab("check"); setStatusResult(null); }}>
                去查詢進度
              </button>
            </div>
          ) : (
            <div>
              <div className="vr-note">
                為符合內容分級要求，本應用僅向成年人開放內測。請上傳一張能證明你已成年的圖片
                （如證件的出生日期部分）。<b>與年齡無關的資訊（姓名、證件號、住址等）請遮擋</b>，
                稽核完成後圖片會立即刪除，不做任何留存。
              </div>
              <label className="vr-field">
                <span>小紅書暱稱（便於稽核時對上號）</span>
                <input
                  type="text"
                  value={contact}
                  onChange={event => setContact(event.target.value)}
                  placeholder="填你的小紅書暱稱"
                  maxLength={120}
                />
              </label>
              <div className="vr-field">
                <span>成年證明圖片（JPG / PNG / WebP，≤ 4MB）</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: "none" }}
                  onChange={event => pickFile(event.target.files?.[0] ?? null)}
                />
                {previewUrl ? (
                  <img src={previewUrl} alt="預覽" className="vr-preview" onClick={() => fileInputRef.current?.click()} />
                ) : (
                  <div className="vr-pick" onClick={() => fileInputRef.current?.click()}>
                    點選選擇圖片
                  </div>
                )}
              </div>
              <button type="button" className="vr-btn" disabled={busy} onClick={submit}>
                {busy ? "提交中…" : "提交申請"}
              </button>
            </div>
          )
        ) : (
          <div>
            <label className="vr-field">
              <span>查詢碼</span>
              <input
                type="text"
                value={checkCode}
                onChange={event => setCheckCode(event.target.value)}
                placeholder="VR-XXXXXXXX"
                maxLength={16}
              />
            </label>
            <button type="button" className="vr-btn" disabled={busy} onClick={check}>
              {busy ? "查詢中…" : "查詢"}
            </button>
            {statusResult ? (
              statusResult.status === "approved" ? (
                <div className="vr-status approved">
                  稽核已通過 🎉
                  <div className="vr-code-box" style={{ margin: "12px 0 0" }}>
                    <div className="vr-code-label">你的啟用碼</div>
                    <div className="vr-code-value">{statusResult.activationCode}</div>
                    <button type="button" className="vr-copy-btn"
                      onClick={() => copyText(statusResult.activationCode || "", "activation")}>
                      {copied === "activation" ? "✓ 已複製" : "複製啟用碼"}
                    </button>
                  </div>
                  <div style={{ marginTop: 10, fontSize: 12.5 }}>回到登入頁，註冊時填入即可。</div>
                </div>
              ) : statusResult.status === "rejected" ? (
                <div className="vr-status rejected">
                  申請未通過。
                  {statusResult.note ? <div style={{ marginTop: 6 }}>原因：{statusResult.note}</div> : null}
                  <div style={{ marginTop: 6, fontSize: 12.5 }}>如有疑問可在群裡聯絡作者，或重新提交申請。</div>
                </div>
              ) : (
                <div className="vr-status pending">正在飛速稽核中...</div>
              )
            ) : null}
          </div>
        )}
      </section>

      <a className="vr-back" href="/">← 返回登入頁</a>
      <div className="vr-footer">FLOAT · LIMITED BETA</div>
    </main>
  );
}
