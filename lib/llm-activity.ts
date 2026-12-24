// 最近有沒有在請模型寫東西。只給「要不要自動重新整理」判斷用：API 按次計費，正在寫的不能被打斷。
let _lastAt = 0;

export function noteLlmRequest(): void {
    _lastAt = Date.now();
}

export function hasRecentLlmRequest(withinMs = 5 * 60_000): boolean {
    return _lastAt > 0 && Date.now() - _lastAt < withinMs;
}
