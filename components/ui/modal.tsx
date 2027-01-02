"use client";

import type { ReactNode } from "react";
import { useState, useEffect } from "react";
import { type LucideIcon, X, Check } from "lucide-react";

/* ── Confirm Dialog (center) ── */
export type ConfirmDialogProps = {
  title: string;
  message?: string;
  icon?: LucideIcon;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "action" | "default";
  overlayClassName?: string;
  dialogClassName?: string;
  /** 確認前可以先做的另一件事，獨佔一列放在最上面 */
  extraAction?: { label: string; onClick: () => void };
  /** 說明下面的補充選項（例如勾選） */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  title,
  message,
  icon: Icon,
  confirmLabel = "確認",
  cancelLabel = "取消",
  variant = "default",
  overlayClassName,
  dialogClassName,
  extraAction,
  children,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <div className={`modal-overlay ${overlayClassName ?? ""}`} data-ui="modal" onClick={onCancel}>
      <div className={`modal-dialog confirm-dialog ${dialogClassName ?? ""}`} data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header" data-ui="modal-header">
          {Icon && <div className="ui-icon-circle" data-variant={variant === "default" ? undefined : variant}><Icon size={20} /></div>}
          <h3 className="modal-title">{title}</h3>
        </div>
        {message && <div className="modal-body" data-ui="modal-body"><p>{message}</p></div>}
        {children}
        {extraAction && (
          <div className="modal-footer" data-ui="modal-footer">
            <button className="ui-btn ui-btn-outline" onClick={extraAction.onClick}>{extraAction.label}</button>
          </div>
        )}
        <div className="modal-footer" data-ui="modal-footer">
          {cancelLabel && <button className="ui-btn ui-btn-ghost flex-1" onClick={onCancel}>{cancelLabel}</button>}
          <button className={`ui-btn ui-btn-${variant === "default" ? "primary" : variant} flex-1`} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

/* ── Content Dialog (center, custom body) ── */
export type ContentDialogProps = {
  title: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** 點視窗外面；沒給就跟取消一樣 */
  onDismiss?: () => void;
  children: ReactNode;
};

export function ContentDialog({
  title,
  confirmLabel = "儲存",
  cancelLabel = "\u53D6\u6D88",
  onConfirm,
  onCancel,
  onDismiss = onCancel,
  children,
}: ContentDialogProps) {
  return (
    <div className="modal-overlay" data-ui="modal" onClick={onDismiss}>
      <div className="modal-dialog" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header" data-ui="modal-header">
          <h3 className="modal-title">{title}</h3>
        </div>
        <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
          {children}
        </div>
        <div className="modal-footer" data-ui="modal-footer">
          {cancelLabel && <button className="ui-btn ui-btn-outline" onClick={onCancel}>{cancelLabel}</button>}
          {confirmLabel && <button className="ui-btn ui-btn-primary" onClick={onConfirm}>{confirmLabel}</button>}
        </div>
      </div>
    </div>
  );
}

/* ── Bottom Sheet ── */
export type BottomSheetProps = {
  title: string;
  onClose: () => void;
  onDone?: () => void;
  children: ReactNode;
};

export function BottomSheet({
  title,
  onClose,
  onDone,
  children,
}: BottomSheetProps) {
  // modal-overlay 預設垂直居中（那是給 modal-dialog 用的）；底部抽屜必須疊加
  // modal-overlay-bottom 貼到底，否則 .modal-sheet 那套「只有上圓角 + 向上滑入」
  // 的樣式會浮在螢幕中間、下沿方角懸空，看著就像壞了。
  return (
    <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={onClose}>
      <div className="modal-sheet" data-ui="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header" data-ui="modal-header">
          <button aria-label="關閉" className="modal-header-btn modal-header-btn-muted" onClick={onClose}><X size={18} /></button>
          <h3 className="modal-title">{title}</h3>
          {onDone ? (
            <button aria-label="完成" className="modal-header-btn modal-header-btn-action" onClick={onDone}><Check size={18} /></button>
          ) : (
            <span style={{ width: 28 }} />
          )}
        </div>
        <div className="modal-body" data-ui="modal-body">
          {children}
        </div>
      </div>
    </div>
  );
}

/* ── Text Expand Modal ── */
export function TextExpandModal({
  title,
  value,
  onChange,
  placeholder,
  className,
  onClose,
}: {
  title: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => { setDraft(value); }, [value]);

  return (
    <div className="modal-overlay" data-ui="modal" onClick={onClose}>
      <div className="modal-expand" data-ui="modal-expand" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header" data-ui="modal-header">
          <button aria-label="關閉" className="modal-header-btn modal-header-btn-muted" onClick={onClose}><X size={18} /></button>
          <span className="modal-header-title">{title}</span>
          <button aria-label="完成" className="modal-header-btn modal-header-btn-action" onClick={() => { onChange(draft); onClose(); }}><Check size={18} /></button>
        </div>
        <div className="modal-expand-body" data-ui="modal-body">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            className={`ui-textarea ${className ?? ""}`}
          />
        </div>
      </div>
    </div>
  );
}
