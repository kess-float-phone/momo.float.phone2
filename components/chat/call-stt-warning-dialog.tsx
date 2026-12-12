"use client";

const CALL_STT_WARNING_HIDDEN_KEY = "ai_phone_call_stt_warning_hidden_v1";

export function isCallSttWarningHidden(): boolean {
    if (typeof window === "undefined") return false;
    try {
        return window.localStorage.getItem(CALL_STT_WARNING_HIDDEN_KEY) === "1";
    } catch {
        return false;
    }
}

export function hideCallSttWarningPermanently() {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(CALL_STT_WARNING_HIDDEN_KEY, "1");
    } catch {
        // Ignore storage failures; the prompt can still be closed for this session.
    }
}

type CallSttWarningDialogProps = {
    title?: string;
    message?: string;
    onClose: () => void;
    onNeverShow: () => void;
};

export function CallSttWarningDialog({
    title = "語音識別提示",
    message = "未檢測到可識別的語音，可能當前瀏覽器不支援語音識別、系統麥克風許可權未開啟，或麥克風沒有輸入，可點選中間麥克風按鈕切換到文字輸入模式以繼續通話。",
    onClose,
    onNeverShow,
}: CallSttWarningDialogProps) {
    return (
        <div className="modal-overlay" role="presentation" onClick={onClose}>
            <div
                className="modal-dialog call-stt-warning-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="call-stt-warning-title"
                onClick={event => event.stopPropagation()}
            >
                <div className="modal-header">
                    <h3 id="call-stt-warning-title" className="modal-title">{title}</h3>
                </div>
                <div className="modal-body">
                    <p>{message}</p>
                </div>
                <div className="modal-footer">
                    <button type="button" className="ui-btn ui-btn-ghost" onClick={onClose}>我知道了</button>
                    <button type="button" className="ui-btn ui-btn-primary" onClick={onNeverShow}>以後不再提示我</button>
                </div>
            </div>
        </div>
    );
}
