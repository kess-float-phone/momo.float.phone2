"use client";

import { useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Loader2, LogIn } from "lucide-react";

import { AccountProvider } from "@/lib/account-context";
import { ACCOUNT_NETWORK_ERROR, fetchCurrentAccount, loginAccount, logoutAccount, saveActiveAccountId, type AccountProfile } from "@/lib/account-client";
import { isSelfHostedModeEnabled } from "@/lib/self-hosting";
import { VERIFY_APPLICATIONS_CLOSED_MESSAGE, VERIFY_APPLICATIONS_OPEN } from "@/lib/verification-availability";

type AccountGateProps = {
  children: ReactNode;
};

type GateStatus = "checking" | "ready" | "signed-out" | "unreachable";

const SELF_HOSTED_ACCOUNT: AccountProfile = {
  id: "local_user",
  username: "local_user",
  displayName: "本地使用者",
  status: "active",
};

// 內聯兜底：弱網/離線下 SW 可能回退到舊 HTML，外鏈 CSS 拉不到（舊 hash 已 404），
// 此時全頁無樣式，「正在校驗賬號」會裸排在左上角。內聯樣式不依賴外部 CSS，保證居中。
const gateRootFallbackStyle: CSSProperties = {
  minHeight: "100vh",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const gatePanelFallbackStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 14,
  textAlign: "center",
};

export function AccountGate({ children }: AccountGateProps) {
  const selfHostedMode = isSelfHostedModeEnabled();
  const [status, setStatus] = useState<GateStatus>(selfHostedMode ? "ready" : "checking");
  const [account, setAccount] = useState<AccountProfile | null>(selfHostedMode ? SELF_HOSTED_ACCOUNT : null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [activationCode, setActivationCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refreshAccount() {
    if (selfHostedMode) {
      setAccount(SELF_HOSTED_ACCOUNT);
      saveActiveAccountId(SELF_HOSTED_ACCOUNT.id);
      setStatus("ready");
      setError("");
      return;
    }

    let result: Awaited<ReturnType<typeof fetchCurrentAccount>>;
    try {
      result = await fetchCurrentAccount();
    } catch {
      result = { ok: false, account: null, error: ACCOUNT_NETWORK_ERROR };
    }
    if (result.ok && result.account) {
      setAccount(result.account);
      // 按賬號隔離的本地快取據此判定歸屬，賬號一解析出來就落一份
      saveActiveAccountId(result.account.id);
      setStatus("ready");
      setError("");
      return;
    }
    // 網路層失敗（超時/斷連/切網）：會話 cookie 還在，不應登出——給重試入口
    if (result.error === ACCOUNT_NETWORK_ERROR) {
      setStatus("unreachable");
      return;
    }
    setAccount(null);
    saveActiveAccountId("");
    setStatus("signed-out");
    if (result.error && !/[帳賬]號狀態讀取失敗/.test(result.error)) setError(result.error);
  }

  useEffect(() => {
    if (selfHostedMode) {
      setAccount(SELF_HOSTED_ACCOUNT);
      saveActiveAccountId(SELF_HOSTED_ACCOUNT.id);
      setStatus("ready");
      setError("");
      return;
    }

    void refreshAccount();
    // 網路恢復（含 WiFi↔流量切換完成）時自動重試校驗
    const onOnline = () => {
      setStatus(current => {
        if (current === "checking" || current === "unreachable") {
          void refreshAccount();
        }
        return current;
      });
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selfHostedMode]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await loginAccount({
        username,
        password,
        activationCode: activationCode.trim() || undefined,
      });
      if (!result.ok || !result.account) {
        setError(result.error || "登入失敗。");
        return;
      }
      setAccount(result.account);
      setStatus("ready");
      setPassword("");
      setActivationCode("");
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    if (selfHostedMode) {
      setAccount(SELF_HOSTED_ACCOUNT);
      saveActiveAccountId(SELF_HOSTED_ACCOUNT.id);
      setStatus("ready");
      return;
    }

    await logoutAccount();
    setAccount(null);
    saveActiveAccountId("");
    setStatus("signed-out");
  }

  const serviceError = error && /[帳賬]號表尚未建立|Supabase 環境變數/.test(error);

  if (status === "unreachable") {
    return (
      <main className="app-root account-gate-root" style={gateRootFallbackStyle}>
        <section className="account-gate-card account-gate-loading" style={gatePanelFallbackStyle}>
          <span>網路連線不暢，帳號校驗失敗</span>
          <button
            type="button"
            className="account-gate-retry-btn"
            onClick={() => { setStatus("checking"); void refreshAccount(); }}
          >
            重試
          </button>
        </section>
      </main>
    );
  }

  if (status === "checking") {
    return (
      <main className="app-root account-gate-root" style={gateRootFallbackStyle}>
        <section className="account-gate-panel" aria-live="polite" style={gatePanelFallbackStyle}>
          <Loader2 className="account-gate-spinner" size={24} />
          <span>正在校驗帳號...</span>
        </section>
      </main>
    );
  }

  if (status === "ready" && account) {
    return (
      <AccountProvider account={account} refreshAccount={refreshAccount} logout={handleLogout}>
        {children}
      </AccountProvider>
    );
  }

  return (
    <main className="app-root account-gate-root" style={gateRootFallbackStyle}>
      <section className="account-gate-card" aria-label="帳號登入">
        <div className="account-gate-copy">
          <span>AI PHONE ACCESS</span>
          {serviceError ? <p>帳號服務尚未就緒</p> : null}
        </div>

        <form className="account-gate-form" onSubmit={handleSubmit}>
          <label>
            <span>帳號</span>
            <input
              value={username}
              onChange={event => setUsername(event.target.value)}
              autoComplete="username"
              inputMode="text"
              placeholder="例如 user001"
            />
          </label>
          <label>
            <span>密碼</span>
            <input
              value={password}
              onChange={event => setPassword(event.target.value)}
              autoComplete="current-password"
              type="password"
              placeholder="至少 6 位"
            />
          </label>
          <label>
            <span>啟用碼</span>
            <input
              value={activationCode}
              onChange={event => setActivationCode(event.target.value)}
              autoComplete="one-time-code"
              inputMode="text"
              placeholder="首次使用該帳號時填寫"
            />
            {VERIFY_APPLICATIONS_OPEN ? (
              <a className="account-gate-verify-link" href="/verify" target="_blank" rel="noreferrer">
                沒有啟用碼？申請訪問資格 →
              </a>
            ) : (
              <span className="account-gate-verify-link" aria-disabled="true">
                {VERIFY_APPLICATIONS_CLOSED_MESSAGE}
              </span>
            )}
          </label>
          {error ? <div className="account-gate-error" role="alert">{error}</div> : null}
          <button type="submit" disabled={busy}>
            {busy ? <Loader2 size={18} className="account-gate-spinner" /> : <LogIn size={18} />}
            <span>{busy ? "處理中" : "登入 / 啟用"}</span>
          </button>
        </form>
      </section>
    </main>
  );
}
