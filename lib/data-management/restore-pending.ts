// 匯入寫到一半被關掉時留下的記號：下次開資料管理提醒再匯入一次。
export const RESTORE_PENDING_LS_KEY = "float_restore_pending_v1";

export function markRestorePending(pending: boolean): void {
  try {
    if (pending) window.localStorage.setItem(RESTORE_PENDING_LS_KEY, new Date().toISOString());
    else window.localStorage.removeItem(RESTORE_PENDING_LS_KEY);
  } catch { /* 記不下來就不提醒 */ }
}

export function isRestorePending(): boolean {
  try {
    return window.localStorage.getItem(RESTORE_PENDING_LS_KEY) !== null;
  } catch {
    return false;
  }
}
