"use client";

import { useEffect, useState } from "react";

import { VERIFY_APPLICATIONS_CLOSED_MESSAGE } from "@/lib/verification-availability";

const QUERY_CODE_KEY = "float_verify_query_code";

type StatusResult = {
  status: "pending" | "approved" | "rejected";
  activationCode: string | null;
  note: string | null;
};

export function VerificationApplicationsClosed() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkCode, setCheckCode] = useState("");
  const [statusResult, setStatusResult] = useState<StatusResult | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    document.title = "Float · 資格查詢";
    try {
      setCheckCode(window.localStorage.getItem(QUERY_CODE_KEY) || "");
    } catch { /* ignore */ }
  }, []);

  async function copyActivationCode() {
    const code = statusResult?.activationCode || "";
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("複製失敗，請長按手動複製。");
    }
  }

  async function check() {
    if (busy) return;
    setError("");
    setStatusResult(null);
    const code = checkCode.trim().toUpperCase();
    if (!code) {
      setError("請輸入查詢碼。");
      return;
    }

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
      <div className="vr-brand-sub">訪問資格查詢 · Adult Verification</div>

      <section className="vr-card">
        <div className="vr-note">{VERIFY_APPLICATIONS_CLOSED_MESSAGE}</div>
        {error ? <div className="vr-error">{error}</div> : null}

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
          {busy ? "查詢中…" : "查詢進度"}
        </button>

        {statusResult ? (
          statusResult.status === "approved" ? (
            <div className="vr-status approved">
              稽核已通過 🎉
              <div className="vr-code-box" style={{ margin: "12px 0 0" }}>
                <div className="vr-code-label">你的啟用碼</div>
                <div className="vr-code-value">{statusResult.activationCode}</div>
                <button type="button" className="vr-copy-btn" onClick={copyActivationCode}>
                  {copied ? "✓ 已複製" : "複製啟用碼"}
                </button>
              </div>
              <div style={{ marginTop: 10, fontSize: 12.5 }}>回到登入頁，啟用帳號時填入即可。</div>
            </div>
          ) : statusResult.status === "rejected" ? (
            <div className="vr-status rejected">
              申請未通過。
              {statusResult.note ? <div style={{ marginTop: 6 }}>原因：{statusResult.note}</div> : null}
            </div>
          ) : (
            <div className="vr-status pending">正在稽核中...</div>
          )
        ) : null}
      </section>

      <a className="vr-back" href="/">← 返回登入頁</a>
      <div className="vr-footer">FLOAT · ACCESS STATUS</div>
    </main>
  );
}
