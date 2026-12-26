"use client";

import { useMemo, useState } from "react";
import { Gift, PackageCheck, Search, UserRound, X } from "lucide-react";
import { RoomSheet } from "./room-sheet";
import type { Character } from "@/lib/character-types";
import type { ShoppingGiftCandidate } from "@/lib/shopping-gift-utils";

type GiftPickerModalProps = {
    gifts: ShoppingGiftCandidate[];
    isGroup?: boolean;
    recipients?: Character[];
    onSend: (gift: ShoppingGiftCandidate, recipient?: Character) => void;
    onClose: () => void;
};

function normalizeSearchText(value: string): string {
    return value.trim().toLowerCase();
}

export function GiftPickerModal({ gifts, isGroup, recipients = [], onSend, onClose }: GiftPickerModalProps) {
    const [query, setQuery] = useState("");
    const [selectedGiftId, setSelectedGiftId] = useState(gifts[0]?.id ?? "");
    const [selectedRecipientId, setSelectedRecipientId] = useState(recipients[0]?.id ?? "");

    const filteredGifts = useMemo(() => {
        const normalized = normalizeSearchText(query);
        if (!normalized) return gifts;
        return gifts.filter(gift => [
            gift.productName,
            gift.merchantLabel,
            gift.subtitle,
            gift.detail,
            gift.priceLabel,
        ].some(field => field.toLowerCase().includes(normalized)));
    }, [gifts, query]);

    const selectedGift = filteredGifts.find(gift => gift.id === selectedGiftId) ?? filteredGifts[0] ?? null;
    const selectedRecipient = recipients.find(recipient => recipient.id === selectedRecipientId);
    const canSend = Boolean(selectedGift && (!isGroup || selectedRecipient));

    return (
        <RoomSheet>
        <div className="modal-overlay" onClick={onClose}>
            <div
                onClick={e => e.stopPropagation()}
                className="room-sheet-panel w-[340px] max-w-[calc(100vw-32px)] max-h-[78vh] rounded-[24px] text-[var(--c-text)] overflow-hidden flex flex-col"
                style={{
                    background: "linear-gradient(180deg, var(--c-card) 0%, color-mix(in srgb, var(--c-input) 42%, var(--c-card)) 100%), var(--c-panel)",
                    boxShadow: "0 24px 60px rgba(0,0,0,0.24)",
                }}
            >
                <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                        <div
                            className="room-sheet-icon w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
                            style={{ background: "color-mix(in srgb, var(--c-success) 14%, var(--c-input))" }}
                        >
                            <Gift size={19} strokeWidth={1.8} />
                        </div>
                        <div className="min-w-0">
                            <div className="ts-16 font-semibold">送出禮物</div>
                            <div className="ts-11 text-[var(--c-icon)] truncate">來自已到貨購物訂單</div>
                        </div>
                    </div>
                    <button
                        type="button"
                        aria-label="關閉"
                        onClick={onClose}
                        className="room-sheet-x w-9 h-9 rounded-full bg-[var(--c-input)] flex items-center justify-center"
                    >
                        <X size={16} />
                    </button>
                </div>

                <div className="p-4 flex flex-col gap-3 overflow-hidden">
                    {isGroup && (
                        <div className="flex flex-col gap-2">
                            <div className="ts-12 text-[var(--c-icon)]">送給</div>
                            <div className="flex gap-2 overflow-x-auto hide-scrollbar pb-1">
                                {recipients.map(recipient => {
                                    const selected = recipient.id === selectedRecipientId;
                                    return (
                                        <button
                                            key={recipient.id}
                                            type="button"
                                            onClick={() => setSelectedRecipientId(recipient.id)}
                                            data-on={selected || undefined}
                                            className="room-sheet-pick h-9 px-3 rounded-full flex items-center gap-1.5 shrink-0 ts-12"
                                            style={{
                                                background: selected ? "color-mix(in srgb, var(--c-success) 18%, var(--c-input))" : "color-mix(in srgb, var(--c-input) 82%, transparent)",
                                                color: selected ? "var(--c-success)" : "var(--c-text)",
                                                boxShadow: selected ? "0 8px 18px color-mix(in srgb, var(--c-success) 14%, transparent)" : "none",
                                            }}
                                        >
                                            <UserRound size={14} />
                                            <span>{recipient.name}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    <div
                        className="room-sheet-field h-11 rounded-2xl bg-[var(--c-input)] px-3 flex items-center gap-2"
                        style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22)" }}
                    >
                        <Search size={15} className="text-[var(--c-icon)] shrink-0" />
                        <input
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                            placeholder="搜尋已到貨商品"
                            className="flex-1 min-w-0 bg-transparent border-none outline-none ts-13 text-[var(--c-text)]"
                        />
                    </div>

                    <div data-sheet-scroll="" className="overflow-y-auto hide-scrollbar flex flex-col gap-2 pr-0.5" style={{ maxHeight: "330px" }}>
                        {filteredGifts.length === 0 ? (
                            <div className="room-sheet-empty rounded-2xl bg-[var(--c-input)]/70 px-4 py-8 text-center">
                                <PackageCheck size={28} className="mx-auto mb-2 text-[var(--c-icon)]" />
                                <div className="ts-13 font-medium">暫無可送禮物</div>
                                <div className="ts-12 text-[var(--c-icon)] mt-1 leading-5">
                                    購物訂單到貨後會出現在這裡。
                                </div>
                            </div>
                        ) : filteredGifts.map(gift => {
                            const selected = gift.id === selectedGift?.id;
                            return (
                                <button
                                    key={gift.id}
                                    type="button"
                                    onClick={() => setSelectedGiftId(gift.id)}
                                    data-on={selected || undefined}
                                    data-hg-split=""
                                    className="room-sheet-gift w-full rounded-2xl p-3 text-left flex gap-3 transition-transform active:scale-[0.99]"
                                    style={{
                                        background: selected ? "color-mix(in srgb, var(--c-success) 16%, var(--c-input))" : "color-mix(in srgb, var(--c-input) 88%, var(--c-card))",
                                        boxShadow: selected
                                            ? "0 12px 26px color-mix(in srgb, var(--c-success) 16%, transparent)"
                                            : "0 8px 18px rgba(0,0,0,0.035)",
                                    }}
                                >
                                    <div
                                        className="room-sheet-icon w-14 h-14 rounded-2xl bg-[var(--c-card)] flex items-center justify-center ts-24 shrink-0"
                                        style={{ boxShadow: "0 6px 16px rgba(0,0,0,0.05)" }}
                                    >
                                        {gift.previewIcon || <Gift size={22} />}
                                    </div>
                                    <div data-hg-split="" className="min-w-0 flex-1">
                                        <div className="ts-14 font-semibold truncate">{gift.productName}</div>
                                        <div className="ts-12 text-[var(--c-icon)] mt-1 truncate">
                                            {gift.merchantLabel} · {gift.quantityLabel}
                                        </div>
                                        <div className="ts-12 mt-2 flex items-center justify-between gap-2">
                                            <span className="font-semibold text-[var(--c-success)]">{gift.priceLabel}</span>
                                            <span className="text-[var(--c-icon)] truncate">{gift.deliveredTimeLabel || "已到貨"}</span>
                                        </div>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="px-4 pb-4 pt-2 flex gap-3">
                    <button
                        type="button"
                        onClick={onClose}
                        className="room-sheet-back h-11 rounded-2xl flex-1 ts-14 font-semibold text-[var(--c-text)]"
                        style={{ background: "color-mix(in srgb, var(--c-input) 82%, transparent)" }}
                    >
                        取消
                    </button>
                    <button
                        type="button"
                        disabled={!canSend}
                        onClick={() => {
                            if (!selectedGift) return;
                            onSend(selectedGift, selectedRecipient);
                        }}
                        className="room-sheet-go h-11 rounded-2xl flex-1 ts-14 font-semibold"
                        style={{ background: canSend ? "var(--c-success)" : "var(--c-icon)", color: canSend ? "#fff" : "var(--c-panel)" }}
                    >
                        送出
                    </button>
                </div>
            </div>
        </div>
        </RoomSheet>
    );
}
