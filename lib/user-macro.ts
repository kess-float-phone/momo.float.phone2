export const USER_NAME_MACRO = "{{user}}";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function renderUserNameMacro(text: string, userName?: string | null): string {
  const resolvedName = userName?.trim() || "使用者";
  return String(text ?? "").replace(/\{\{\s*user\s*\}\}/gi, () => resolvedName);
}

/** 角色卡文字裡的 {{char}}、{{user}} 換成名字（自己拼提示詞、不走預設組裝的 App 用）。 */
export function fillCardNames(text: string | null | undefined, charName: string, userName?: string | null): string {
  return renderUserNameMacro(String(text ?? "").replace(/\{\{\s*char\s*\}\}/gi, () => charName), userName);
}

/** 整張角色卡（人設＋性格），名字已換好；不截斷。 */
export function cardPersonaText(character: { name: string; persona?: string | null; personality?: string | null }, userName?: string | null): string {
  return fillCardNames([character.persona?.trim(), character.personality?.trim()].filter(Boolean).join("\n"), character.name, userName);
}

export function normalizeUserNameToMacro(text: string, userName?: string | null): string {
  const source = String(text ?? "");
  const resolvedName = userName?.trim();
  if (!resolvedName || resolvedName === USER_NAME_MACRO) return source;
  return source.replace(new RegExp(escapeRegExp(resolvedName), "g"), USER_NAME_MACRO);
}
