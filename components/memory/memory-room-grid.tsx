"use client";

import { BookOpen, ChevronRight, CloudRain, Coffee, Heart, Sprout, Star, UserRound, type LucideIcon } from "lucide-react";
import { MEMORY_ROOMS, roomOf, type MemoryRoom } from "@/lib/memory-rooms";
import type { MemoryEntry } from "@/lib/memory-types";

const ROOM_ICONS: Record<MemoryRoom, LucideIcon> = {
    recent: Coffee,
    bond: Heart,
    about_you: UserRound,
    self: Sprout,
    craft: BookOpen,
    unresolved: CloudRain,
    hopes: Star,
};

export function countByRoom(entries: MemoryEntry[]): Record<MemoryRoom, number> {
    const counts = Object.fromEntries(MEMORY_ROOMS.map(room => [room.id, 0])) as Record<MemoryRoom, number>;
    const now = Date.now();
    for (const entry of entries) counts[roomOf(entry, now)] += 1;
    return counts;
}

/** 「長期」頁：七張房間卡片。名字和說明都用 lib/memory-rooms.ts 的。 */
export function MemoryRoomGrid({ counts, onOpen }: { counts: Record<MemoryRoom, number>; onOpen: (room: MemoryRoom) => void }) {
    return (
        <div className="mem-rooms">
            {MEMORY_ROOMS.map(room => {
                const Icon = ROOM_ICONS[room.id];
                return (
                    <button key={room.id} type="button" className="g-card mem-room-card" aria-label={`${room.label}，${counts[room.id]} 條，${room.hint}`} onClick={() => onOpen(room.id)}>
                        <Icon className="mem-room-icon" size={24} strokeWidth={1.3} aria-hidden />
                        <span className="mem-room-count">{counts[room.id]} 條</span>
                        <span className="mem-room-name">{room.label}</span>
                        <span className="mem-room-hint">{room.hint}</span>
                    </button>
                );
            })}
        </div>
    );
}

/** 進到一間房間（或「看全部」）之後，清單上面那一列。 */
export function MemoryRoomHead({ room, count }: { room: MemoryRoom | "all"; count: number }) {
    const info = MEMORY_ROOMS.find(item => item.id === room);
    const Icon = info ? ROOM_ICONS[info.id] : null;
    return (
        <div className="mem-room-head">
            {Icon ? <Icon className="mem-room-icon" size={22} strokeWidth={1.3} aria-hidden /> : null}
            <span className="mem-room-name">{info?.label ?? "全部的長期記憶"}</span>
            <span className="mem-room-count">{count} 條</span>
            {info ? <span className="mem-room-hint">{info.hint}</span> : null}
        </div>
    );
}

/** 搜尋旁邊的「看全部」。 */
export function MemoryShowAll({ onClick }: { onClick: () => void }) {
    return <button type="button" className="mem-show-all" onClick={onClick}>看全部<ChevronRight size={15} strokeWidth={1.5} aria-hidden /></button>;
}
