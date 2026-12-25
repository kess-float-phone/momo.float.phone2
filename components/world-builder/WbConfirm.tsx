"use client";

interface Props {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** 築境的確認視窗（獨立頁面，樣式跟著築境走） */
export default function WbConfirm({ title, message, confirmLabel, onConfirm, onCancel }: Props) {
  return (
    <div className="wb-modal-overlay" onClick={(e) => { e.stopPropagation(); onCancel(); }}>
      <div className="wb-modal" role="alertdialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="wb-modal-header"><span>{title}</span></div>
        <p className="wb-modal-hint wb-confirm-text">{message}</p>
        <div className="wb-modal-actions">
          <button className="wb-modal-btn" onClick={onCancel}>取消</button>
          <button className="wb-modal-btn wb-confirm-danger" onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
