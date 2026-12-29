export const SHORTCUT_EMAIL_SUBJECT_PREFIX = "FloatBridge";

export const SHORTCUT_EMAIL_MAX_LENGTH = 254;

export function shortcutEmailSubjectTag(actionId: string): string {
  const safeId = actionId.trim().replace(/[^a-z0-9_-]/gi, "").slice(0, 100);
  return `[${SHORTCUT_EMAIL_SUBJECT_PREFIX}:${safeId}]`;
}

export function normalizeShortcutEmailAddress(value: unknown): string {
  // 不在這裡剪短：剪過的地址會是另一個人的，太長交給檢查擋下
  return String(value ?? "").trim().toLowerCase();
}

export function isValidShortcutEmailAddress(value: string): boolean {
  return value.length <= SHORTCUT_EMAIL_MAX_LENGTH && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
