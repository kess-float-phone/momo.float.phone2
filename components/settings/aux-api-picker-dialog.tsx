"use client";

import { Check, X } from "lucide-react";

export type AuxApiPickerOption = { id: string; name: string };

/** 幕後小幫手 API 的選擇視窗：API 套用規則頁和記憶設定頁共用。 */
export function AuxApiPickerDialog({
    label,
    emptyLabel,
    options,
    selectedValue,
    onSelect,
    onClose,
}: {
    label: string;
    emptyLabel: string;
    options: AuxApiPickerOption[];
    selectedValue: string | undefined;
    onSelect: (value: string | undefined) => void;
    onClose: () => void;
}) {
    return (
        <div className="modal-overlay" data-ui="modal" onClick={onClose}>
            <div
                className="binding-picker-dialog"
                role="dialog"
                aria-modal="true"
                aria-label={`選擇${label}`}
                onClick={(event) => event.stopPropagation()}
            >
                <div className="binding-picker-header">
                    <button
                        type="button"
                        className="binding-picker-icon-btn"
                        onClick={onClose}
                        aria-label="關閉"
                    >
                        <X size={17} />
                    </button>
                    <h3 className="binding-picker-title">選擇{label}</h3>
                    <span className="binding-picker-header-spacer" />
                </div>
                <div className="binding-picker-body">
                    <div className="binding-sheet-list">
                        <button
                            type="button"
                            className="binding-sheet-option"
                            data-selected={!selectedValue}
                            onClick={() => onSelect(undefined)}
                        >
                            <span className="binding-sheet-check">{!selectedValue && <Check size={15} />}</span>
                            <span className="binding-sheet-option-text">{emptyLabel}</span>
                        </button>
                        {options.length === 0 ? (
                            <div className="binding-sheet-empty">還沒有可選 API 配置，請先在 API 設定頁面建立。</div>
                        ) : (
                            options.map(option => {
                                const selected = selectedValue === option.id;
                                return (
                                    <button
                                        key={option.id}
                                        type="button"
                                        className="binding-sheet-option"
                                        data-selected={selected}
                                        aria-pressed={selected}
                                        onClick={() => onSelect(option.id)}
                                    >
                                        <span className="binding-sheet-check">{selected && <Check size={15} />}</span>
                                        <span className="binding-sheet-option-text">{option.name}</span>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
