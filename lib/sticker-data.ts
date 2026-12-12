/**
 * Built-in sticker pack data.
 * Each sticker has a name (for AI matching via [表情:name]) and a URL.
 * Built-in packs use emoji as the default display; stickerUrl can point to
 * packaged image assets when a pack provides dedicated files.
 */

import { loadCustomStickers } from "./custom-sticker-storage";

export interface StickerItem {
    name: string;
    emoji: string;     // fallback emoji display
    stickerUrl?: string; // real sticker image path (optional)
}

export const STICKER_PACKS: { name: string; stickers: StickerItem[] }[] = [
    {
        name: "經典表情",
        stickers: [
            { name: "捂臉", emoji: "🤦" },
            { name: "偷笑", emoji: "🤭" },
            { name: "大哭", emoji: "😭" },
            { name: "害羞", emoji: "😊" },
            { name: "發呆", emoji: "😶" },
            { name: "得意", emoji: "😏" },
            { name: "汗", emoji: "😅" },
            { name: "親親", emoji: "😘" },
            { name: "愛心", emoji: "❤️" },
            { name: "心碎", emoji: "💔" },
            { name: "抱抱", emoji: "🤗" },
            { name: "嘆氣", emoji: "😮‍💨" },
            { name: "委屈", emoji: "🥺" },
            { name: "嘿嘿", emoji: "😁" },
            { name: "加油", emoji: "💪" },
            { name: "OK", emoji: "👌" },
            { name: "比心", emoji: "🫰" },
            { name: "鼓掌", emoji: "👏" },
            { name: "拳頭", emoji: "✊" },
            { name: "玫瑰", emoji: "🌹" },
            { name: "再見", emoji: "👋" },
            { name: "太陽", emoji: "☀️" },
            { name: "月亮", emoji: "🌙" },
            { name: "蛋糕", emoji: "🎂" },
            { name: "禮物", emoji: "🎁" },
            { name: "咖啡", emoji: "☕" },
            { name: "啤酒", emoji: "🍺" },
            { name: "慶祝", emoji: "🎉" },
            { name: "火", emoji: "🔥" },
            { name: "閃電", emoji: "⚡" },
            { name: "思考", emoji: "🤔" },
            { name: "微笑", emoji: "😊" },
            { name: "笑哭", emoji: "😂" },
            { name: "壞笑", emoji: "😈" },
            { name: "翻白眼", emoji: "🙄" },
            { name: "無語", emoji: "😑" },
            { name: "生氣", emoji: "😤" },
            { name: "驚訝", emoji: "😲" },
            { name: "恐懼", emoji: "😨" },
            { name: "撇嘴", emoji: "😒" },
            { name: "色", emoji: "😍" },
            { name: "呲牙", emoji: "😬" },
            { name: "吐舌", emoji: "😛" },
            { name: "尷尬", emoji: "😓" },
            { name: "睡覺", emoji: "😴" },
            { name: "酷", emoji: "😎" },
            { name: "衰", emoji: "😩" },
            { name: "吐", emoji: "🤮" },
            { name: "調皮", emoji: "😜" },
            { name: "大笑", emoji: "😆" },
            { name: "難過", emoji: "😢" },
            { name: "疑問", emoji: "❓" },
            { name: "噓", emoji: "🤫" },
            { name: "暈", emoji: "😵" },
            { name: "奮鬥", emoji: "💪" },
            { name: "可憐", emoji: "🥹" },
            { name: "強", emoji: "👍" },
            { name: "弱", emoji: "👎" },
            { name: "握手", emoji: "🤝" },
            { name: "勝利", emoji: "✌️" },
            { name: "抱拳", emoji: "🙏" },
            { name: "勾引", emoji: "😏" },
            { name: "嘴唇", emoji: "💋" },
            { name: "西瓜", emoji: "🍉" },
            { name: "飯", emoji: "🍚" },
            { name: "豬頭", emoji: "🐷" },
            { name: "狗", emoji: "🐶" },
            { name: "貓", emoji: "🐱" },
            { name: "骷髏", emoji: "💀" },
            { name: "鬼", emoji: "👻" },
        ],
    },
];

/**
 * Find a sticker by name (for AI [表情:name] matching).
 * Returns the emoji fallback if no real stickerUrl.
 */
export function findStickerByName(name: string): StickerItem | undefined {
    for (const pack of STICKER_PACKS) {
        const found = pack.stickers.find(s => s.name === name);
        if (found) return found;
    }
    return undefined;
}

/**
 * 校驗表情包名稱是否可用：內建表情或任一給定角色的自定義表情包中存在該名稱。
 * 用於「丟棄角色輸出的無效表情包」開關。
 */
export function isKnownStickerLabel(label: string, characterIds: (string | undefined)[]): boolean {
    const name = (label || "").trim();
    if (!name) return false;
    if (findStickerByName(name)) return true;
    for (const cid of characterIds) {
        if (!cid) continue;
        if (loadCustomStickers(cid).some(s => (s.name || "").trim() === name)) return true;
    }
    return false;
}
