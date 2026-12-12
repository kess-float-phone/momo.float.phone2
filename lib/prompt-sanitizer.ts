import { parseStateValues } from "./state-value-parser";

export function stripStateAndInnerForPrompt(text: string): string {
    if (!text) return "";
    const withoutState = parseStateValues(text).cleanText;
    return withoutState
        .replace(/\[狀態列\][\s\S]*?\[\/狀態列\]/g, "")
        .replace(/\[內心\][\s\S]*?\[\/內心\]/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}
