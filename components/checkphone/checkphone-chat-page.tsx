"use client";

import { CHECKPHONE_EMPTY_HINT } from "@/lib/checkphone-config";
import { MessagesSquare as EmptyMark } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useScrollReturn } from "./use-scroll-return";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import {
  ChevronLeft,
  Heart,
  MessageCircle,
  MessageCircleMore,
  RefreshCw,
  Users,
  Aperture,
  UserCircle,
  Trash2,
  Search,
  MoreHorizontal,
  Plus,
  Smile,
  Mic,
  type LucideIcon,
} from "lucide-react";
import { CheckPhoneBilingualText, normalizeCheckPhoneText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import type {
  CheckPhoneChatBubble,
  CheckPhoneChatConversation,
  CheckPhoneChatGroup,
  CheckPhoneChatMomentItem,
  CheckPhoneChatPayload,
  CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { generateCheckPhoneChat, recheckCheckPhoneChatPayload } from "@/lib/checkphone-engine";
import {
  findCustomStickerByName,
  resolveCustomStickerUrl,
} from "@/lib/custom-sticker-storage";
import { getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";
import { findStickerByName } from "@/lib/sticker-data";
import {
  clearPhoneSnapshot,
  loadPhoneSnapshot,
  savePhoneSnapshot,
} from "@/lib/checkphone-storage";
import { splitBilingualText } from "@/lib/bilingual-text";
import { parseActionTags } from "@/lib/action-parser";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { loadChatSessions } from "@/lib/chat-storage";

type CheckPhoneChatPageProps = {
  character: Character;
  onBack: () => void;
};

type ChatTabId = "conversations" | "groups" | "moments" | "contacts";
type ChatTextPart =
  | { type: "text"; value: string }
  | { type: "sticker"; label: string };

const CHAT_TABS: Array<{ id: ChatTabId; label: string; title: string; description: string; icon: LucideIcon }> = [
  {
    id: "conversations",
    label: "聊天",
    title: "Chats",
    description: "Private threads and recent words.",
    icon: MessageCircle,
  },
  {
    id: "groups",
    label: "群組",
    title: "Group Chats",
    description: "Shared rooms and loose plans.",
    icon: Users,
  },
  {
    id: "moments",
    label: "動態",
    title: "Moments",
    description: "Public traces from the day.",
    icon: Aperture,
  },
  {
    id: "contacts",
    label: "聯絡人",
    title: "Contacts",
    description: "Names and nearby orbits.",
    icon: UserCircle,
  },
];
const CHECKPHONE_STICKER_RE = /\[表情包[：:]([^\]]+)\]/g;
// 真的聊天抄進來時的編號開頭（lib/checkphone-engine.ts）
const REAL_CONVERSATION_PREFIX = "real_conv_";
const checkPhoneStickerUrlCache = new Map<string, string>();

function getInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? [...trimmed][0].toUpperCase() : "X";
}

function isRealDirectConversation(item: Pick<CheckPhoneChatConversation, "id">): boolean {
  // 只認編號：標籤是模型寫的，不能拿來認人
  return item.id.startsWith(REAL_CONVERSATION_PREFIX);
}

function parseCheckPhoneChatText(text: string): ChatTextPart[] {
  const parts: ChatTextPart[] = [];
  let lastIndex = 0;
  const re = new RegExp(CHECKPHONE_STICKER_RE);
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    parts.push({ type: "sticker", label: (match[1] ?? "").trim() });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push({ type: "text", value: text.slice(lastIndex) });
  return parts.length > 0 ? parts : [{ type: "text", value: text }];
}

function isCheckPhoneStickerOnly(text: string): boolean {
  const parts = parseCheckPhoneChatText(text.trim());
  return parts.length === 1 && parts[0].type === "sticker";
}

function isCheckPhoneImageStickerOnly(text: string, characterId: string): boolean {
  const parts = parseCheckPhoneChatText(text.trim());
  if (parts.length !== 1 || parts[0].type !== "sticker") return false;
  const custom = findCustomStickerByName(characterId, parts[0].label);
  return Boolean(custom?.externalUrl || custom?.assetId);
}

function formatCheckPhonePreviewText(text: string): string {
  return text.replace(CHECKPHONE_STICKER_RE, (_, label: string) => `[${label.trim() || "表情包"}]`);
}

function getChatListPlainText(text: string): string {
  const normalized = normalizeCheckPhoneText(text);
  return formatCheckPhonePreviewText(splitBilingualText(normalized)?.original ?? normalized);
}

function getConversationPreview(item: CheckPhoneChatConversation): string {
  const lastMessage = item.messages[item.messages.length - 1];
  return getChatListPlainText(lastMessage?.text?.trim() || item.preview);
}

function getGroupPreview(item: CheckPhoneChatGroup): string {
  const lastMessage = item.messages[item.messages.length - 1];
  return getChatListPlainText(lastMessage?.text?.trim() || item.preview);
}

function formatGroupMemberCountLabel(label: string): string {
  const compactLabel = label.trim().replace(/\s+/g, "");
  const numericCount = compactLabel.match(/^(\d+)人$/);
  return numericCount ? numericCount[1] : compactLabel;
}

function formatGroupMemberCountWithUnit(label: string): string {
  const count = formatGroupMemberCountLabel(label);
  return /^\d+$/.test(count) ? `${count}人` : count;
}

function formatMomentCountLabel(label: string): string {
  return label.trim().replace(/\s*(?:贊|評論)\s*$/, "");
}

// 動態顯示層防禦：已存壞的舊貼文／留言內文可能原樣帶著動作標籤
// （生成於簡繁正規化上線前，parseActionTags 認不得簡體 [消息]/[群消息]，
// 既沒派發、也沒從內文去掉）。顯示前把整個動作區塊剝掉，只顯示、不派發。
function stripMomentActionTags(text: string): string {
  if (!text || !text.includes("[")) return text;
  return parseActionTags(text).cleanText;
}

const CHECKPHONE_BUBBLE_MERGE_THRESHOLD_MS = 5 * 60_000;

function isSameBubbleSender(
  current: CheckPhoneChatBubble,
  adjacent: CheckPhoneChatBubble | undefined,
): boolean {
  if (!adjacent || current.direction !== adjacent.direction) return false;
  if ((current.authorLabel ?? "") !== (adjacent.authorLabel ?? "")) return false;

  const currentTime = parseCheckPhoneTimeRank(current.timeLabel);
  const adjacentTime = parseCheckPhoneTimeRank(adjacent.timeLabel);
  if (currentTime <= 0 || adjacentTime <= 0) return false;

  return Math.abs(currentTime - adjacentTime) <= CHECKPHONE_BUBBLE_MERGE_THRESHOLD_MS;
}

function getMergedBubbleRadius(): string {
  return "16px";
}

function getSoftBubbleFill(outgoing: boolean): string {
  return outgoing
    ? "var(--chat-soft)"
    : "var(--cp-surface)";
}

function parseCheckPhoneTimeRank(timeLabel: string): number {
  const label = timeLabel.trim();
  if (!label) return 0;

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // 照日曆往回數：換夏令時間那天不是 24 小時
  const dayBefore = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  const minuteAgo = label.match(/^(\d+)\s*(?:分鐘|分)前$/);
  if (minuteAgo) return now.getTime() - Number(minuteAgo[1]) * 60_000;
  const hourAgo = label.match(/^(\d+)\s*小時前$/);
  if (hourAgo) return now.getTime() - Number(hourAgo[1]) * 3_600_000;
  const dayAgo = label.match(/^(\d+)\s*天前$/);
  if (dayAgo) return now.getTime() - Number(dayAgo[1]) * 86_400_000;
  if (/^(剛剛|現在)$/.test(label)) return now.getTime();
  if (label === "今天") return todayStart.getTime();
  if (label === "昨天") return dayBefore(1).getTime();
  if (label === "前天") return dayBefore(2).getTime();

  // 24:00 是隔天零點；24:59、28:60 這種時間沒有
  const makeDate = (base: Date, hour: string, minute: string) =>
    Number(hour) * 60 + Number(minute) > 1440 || Number(minute) > 59 ? 0 : new Date(base.getFullYear(), base.getMonth(), base.getDate(), Number(hour), Number(minute)).getTime();
  /** 沒有的日子（13 月、平年 2/29）讀不出來，不往後挪 */
  const dateOf = (year: number, month: string, day: string) => {
    const base = new Date(year, Number(month) - 1, Number(day));
    return base.getMonth() === Number(month) - 1 && base.getDate() === Number(day) ? base : null;
  };
  // 沒寫年份：往回找最近有這一天的那年（2 月 29 日不會變成 3 月 1 日）；哪一年都沒有就是讀不出來
  const latestDate = (month: string, day: string, hour: string, minute: string) => {
    for (let year = now.getFullYear(); year > now.getFullYear() - 9; year -= 1) {
      const base = dateOf(year, month, day);
      const time = base ? makeDate(base, hour, minute) : 0;
      if (time && time <= now.getTime() + 86_400_000) return time;
    }
    return 0;
  };
  const fullDate = (year: string, month: string, day: string, hour: string, minute: string) => {
    const base = dateOf(Number(year), month, day);
    return base ? makeDate(base, hour, minute) : 0;
  };

  const todayTime = label.match(/^(?:今天\s*)?(\d{1,2}):(\d{2})$/);
  if (todayTime) return makeDate(todayStart, todayTime[1], todayTime[2]);

  const yesterdayTime = label.match(/^昨天\s*(\d{1,2}):(\d{2})$/);
  if (yesterdayTime) {
    return makeDate(dayBefore(1), yesterdayTime[1], yesterdayTime[2]);
  }

  const beforeYesterdayTime = label.match(/^前天\s*(\d{1,2}):(\d{2})$/);
  if (beforeYesterdayTime) {
    return makeDate(dayBefore(2), beforeYesterdayTime[1], beforeYesterdayTime[2]);
  }

  const weekdayTime = label.match(/^(星期|[周週])([日一二三四五六])\s*(\d{1,2}):(\d{2})$/);
  if (weekdayTime) {
    const weekdayMap: Record<string, number> = { 日: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
    const targetDay = weekdayMap[weekdayTime[2]];
    const diff = (now.getDay() - targetDay + 7) % 7;
    return makeDate(dayBefore(diff), weekdayTime[3], weekdayTime[4]);
  }

  const weekdayOnly = label.match(/^(星期|[周週])([日一二三四五六])$/);
  if (weekdayOnly) {
    const weekdayMap: Record<string, number> = { 日: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
    const targetDay = weekdayMap[weekdayOnly[2]];
    const diff = (now.getDay() - targetDay + 7) % 7;
    return dayBefore(diff).getTime();
  }

  const dateTime = label.match(/^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})$/);
  if (dateTime) {
    if (!dateTime[1]) return latestDate(dateTime[2], dateTime[3], dateTime[4], dateTime[5]);
    return fullDate(dateTime[1], dateTime[2], dateTime[3], dateTime[4], dateTime[5]);
  }

  const numericDateTime = label.match(/^(?:(\d{4})[/-])?(\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2})$/);
  if (numericDateTime) {
    if (!numericDateTime[1]) return latestDate(numericDateTime[2], numericDateTime[3], numericDateTime[4], numericDateTime[5]);
    return fullDate(numericDateTime[1], numericDateTime[2], numericDateTime[3], numericDateTime[4], numericDateTime[5]);
  }

  const parsed = Date.parse(label);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatCheckPhoneDisplayTime(timeLabel: string): string {
  const label = timeLabel.trim();
  if (!label || !/\d{1,2}:\d{2}/.test(label)) return label;

  const timestamp = parseCheckPhoneTimeRank(label);
  if (timestamp <= 0) return label;

  const date = new Date(timestamp);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayBefore = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime();
  const hhmm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

  if (timestamp >= todayStart.getTime()) return hhmm;
  if (timestamp >= dayBefore(1)) return `昨天 ${hhmm}`;
  if (timestamp >= dayBefore(6)) {
    const names = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
    return `${names[date.getDay()]} ${hhmm}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
}

function formatCheckPhoneRelativeTime(timeLabel: string): string {
  const label = timeLabel.trim().replace(/^最近活躍\s*/, "");
  if (!label) return "";

  const timestamp = parseCheckPhoneTimeRank(label);
  if (timestamp <= 0) return label;

  const now = new Date();
  if (timestamp > now.getTime()) return label;
  const diffMs = now.getTime() - timestamp;
  const minuteMs = 60_000;
  const hourMs = 3_600_000;
  const dayMs = 86_400_000;

  if (diffMs < hourMs) {
    return `${Math.max(1, Math.floor(diffMs / minuteMs))}分鐘前`;
  }
  if (diffMs < dayMs) {
    return `${Math.floor(diffMs / hourMs)}小時前`;
  }

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const date = new Date(timestamp);
  const activeDayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.max(1, Math.round((todayStart - activeDayStart) / dayMs));

  return dayDiff === 1 ? "昨天" : `${dayDiff}天前`;
}

function formatCheckPhoneGroupActivityLabel(activityLabel: string): string {
  const relativeTime = formatCheckPhoneRelativeTime(activityLabel);
  return relativeTime ? `最近活躍 ${relativeTime}` : "最近活躍";
}

function formatCheckPhoneDisplayDate(dateLabel: string): string {
  const label = dateLabel.trim();
  const match = label.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return label;

  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

  if (dayStart === todayStart.getTime()) return "今天";
  if (dayStart === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()) return "昨天";
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`;
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

function sortCheckPhoneItemsByRecent<T extends { timeLabel: string }>(items: T[]): T[] {
  return items
    .map((item, index) => ({ item, index, rank: parseCheckPhoneTimeRank(item.timeLabel) }))
    .sort((a, b) => Number(b.rank > 0) - Number(a.rank > 0) || b.rank - a.rank || a.index - b.index)
    .map(({ item }) => item);
}

function sortCheckPhoneGroupsByRecent(items: CheckPhoneChatGroup[]): CheckPhoneChatGroup[] {
  return items
    .map((item, index) => {
      const lastMessage = item.messages[item.messages.length - 1];
      return {
        item,
        index,
        rank: parseCheckPhoneTimeRank(lastMessage?.timeLabel || item.timeLabel),
      };
    })
    .sort((a, b) => Number(b.rank > 0) - Number(a.rank > 0) || b.rank - a.rank || a.index - b.index)
    .map(({ item }) => item);
}

function sortCheckPhoneConversations(items: CheckPhoneChatConversation[]): CheckPhoneChatConversation[] {
  return items
    .map((item, index) => ({ item, index, rank: parseCheckPhoneTimeRank(item.timeLabel) }))
    .sort(
      (a, b) =>
        Number(b.item.pinned === true) - Number(a.item.pinned === true) ||
        Number(b.rank > 0) - Number(a.rank > 0) ||
        b.rank - a.rank ||
        a.index - b.index,
    )
    .map(({ item }) => item);
}

function CheckPhoneSticker({
  label,
  characterId,
}: {
  label: string;
  characterId: string;
}) {
  const normalizedLabel = label.trim();
  const cacheKey = `${characterId}:${normalizedLabel}`;
  const [resolved, setResolved] = useState<{ key: string; url: string } | null>(null);
  // 同一格換了貼圖，不能沿用上一張的網址
  const resolvedUrl = resolved?.key === cacheKey ? resolved.url : checkPhoneStickerUrlCache.get(cacheKey) ?? null;

  useEffect(() => {
    if (!normalizedLabel || resolvedUrl) return;
    const custom = findCustomStickerByName(characterId, normalizedLabel);
    if (!custom) return;
    if (custom.externalUrl) {
      checkPhoneStickerUrlCache.set(cacheKey, custom.externalUrl);
      setResolved({ key: cacheKey, url: custom.externalUrl });
      return;
    }
    if (!custom.assetId) return;

    let cancelled = false;
    resolveCustomStickerUrl(custom.assetId).then((url) => {
      if (!cancelled && url) {
        checkPhoneStickerUrlCache.set(cacheKey, url);
        setResolved({ key: cacheKey, url });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, characterId, normalizedLabel, resolvedUrl]);

  if (resolvedUrl) {
    return (
      <img
        src={resolvedUrl}
        alt={normalizedLabel || "表情包"}
        style={{
          width: "92px",
          height: "92px",
          objectFit: "contain",
          display: "block",
        }}
      />
    );
  }

  const builtIn = normalizedLabel ? findStickerByName(normalizedLabel) : undefined;
  if (builtIn?.emoji) {
    return (
      <span
        style={{
          display: "inline-block",
          fontSize: "calc(42px*var(--app-text-scale,1))",
          lineHeight: 1,
        }}
      >
        {builtIn.emoji}
      </span>
    );
  }

  return <span>{`[${normalizedLabel || "表情包"}]`}</span>;
}

function CheckPhoneMessageContent({
  text,
  characterId,
}: {
  text: string;
  characterId: string;
}) {
  const parts = parseCheckPhoneChatText(text);
  if (parts.length === 1 && parts[0].type === "sticker") {
    return (
      <CheckPhoneSticker
        label={parts[0].label}
        characterId={characterId}
      />
    );
  }

  return (
    <span style={{ whiteSpace: "pre-wrap" }}>
      {parts.map((part, index) =>
        part.type === "sticker" ? (
          <CheckPhoneSticker
            key={`sticker_${index}`}
            label={part.label}
            characterId={characterId}
          />
        ) : (
          <CheckPhoneBilingualText key={`text_${index}`} text={part.value} tone="chat" variant="inline" />
        ),
      )}
    </span>
  );
}

function getMomentMediaDescription(item: CheckPhoneChatMomentItem): string {
  const photoDescription = item.photoDescription?.trim();
  // 已存入的舊動態描述可能帶著「不使用參考圖：」這類生成提示雜字，顯示時去掉；
  // 新生成的動態由解析層在存入前去掉，這裡是顯示層的兜底。
  if (photoDescription) return photoDescription.replace(/^((不使用參考圖|不使用参考图)[：:]*)+/, "").trim();

  const mediaLabel = item.mediaLabel.trim();
  if (
    !mediaLabel ||
    /^(文字|動態|有圖|無圖|圖片|配圖|照片|\d+\s*張圖?)$/.test(mediaLabel)
  ) {
    return "";
  }

  const bracketDescription = mediaLabel.match(/^[^（(]*[（(]([\s\S]+)[）)]$/)?.[1]?.trim();
  if (bracketDescription) return bracketDescription;

  const colonDescription = mediaLabel.match(/^(?:一張圖|圖片|配圖|照片|文字圖片|影像|畫面)[：:]\s*([\s\S]+)$/)?.[1]?.trim();
  if (colonDescription) return colonDescription;

  return mediaLabel.length > 8 ? mediaLabel : "";
}

function CheckPhoneMomentMedia({
  item,
}: {
  item: CheckPhoneChatMomentItem;
}) {
  const [resolvedPhotoUrl, setResolvedPhotoUrl] = useState<string | null>(null);
  const mediaDescription = getMomentMediaDescription(item);

  useEffect(() => {
    let cancelled = false;
    const photoUrl = item.photoUrl?.trim();
    if (!photoUrl) {
      setResolvedPhotoUrl(null);
      return;
    }
    if (photoUrl.startsWith("asset://")) {
      getChatImageFromIndexedDB(photoUrl.slice(8)).then((url) => {
        if (!cancelled) setResolvedPhotoUrl(url);
      });
    } else {
      setResolvedPhotoUrl(photoUrl);
    }
    return () => {
      cancelled = true;
    };
  }, [item.photoUrl]);

  if (!resolvedPhotoUrl && !mediaDescription) return null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        margin: "0 0 16px",
        alignItems: "flex-start",
      }}
    >
      {resolvedPhotoUrl ? (
        <img
          src={resolvedPhotoUrl}
          alt={mediaDescription}
          style={{
            maxWidth: "100%",
            maxHeight: "220px",
            objectFit: "scale-down",
            borderRadius: "12px",
            border: "1px solid #f0f0f0",
            background: "var(--cp-surface)",
          }}
        />
      ) : null}
      {mediaDescription ? (
        <div
          style={{
            width: "100%",
            fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
            fontStyle: "italic",
            lineHeight: 1.6,
            color: "var(--cph-text)",
            background: "var(--chat-soft)",
            borderRadius: "12px",
            padding: "14px 34px",
            boxSizing: "border-box",
            whiteSpace: "pre-wrap",
            textAlign: "center",
          }}
        >
          <CheckPhoneBilingualText text={mediaDescription} tone="chat" />
        </div>
      ) : null}
    </div>
  );
}

function CheckPhoneBubbleAvatar({
  label,
  outgoing,
  visible,
  reserveSpace = true,
}: {
  label: string;
  outgoing: boolean;
  visible: boolean;
  reserveSpace?: boolean;
}) {
  if (!visible && !reserveSpace) return null;

  return (
    <div
      style={{
        width: "38px",
        height: "38px",
        borderRadius: "50%",
        background: outgoing
          ? "var(--chat-solid)"
          : "var(--chat-soft)",
        color: outgoing ? "#fff" : "var(--chat-accent)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
        fontWeight: "var(--float-weight, 400)",
        flexShrink: 0,
        visibility: visible ? "visible" : "hidden",
        boxShadow: visible ? "0 6px 14px rgba(82, 88, 123, 0.05)" : "none",
      }}
    >
      {label}
    </div>
  );
}

function CheckPhoneChatComposer() {
  const iconStyle = {
    width: "32px",
    height: "32px",
    borderRadius: "50%",
    background: "var(--cp-surface)",
    color: "var(--cph-text)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    border: "1px solid var(--cph-rule)",
    boxShadow: "0 6px 14px rgba(70, 76, 112, 0.025)",
  };

  return (
    <div
      style={{
        padding: "10px 14px calc(10px + var(--home-bar,0px))",
        background: "var(--cp-surface)",
        backdropFilter: "blur(18px)",
        borderTop: "1px solid var(--cph-rule)",
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        gap: "8px",
        position: "relative",
        zIndex: 1,
      }}
    >
      <div style={iconStyle} aria-hidden="true">
        <Plus size={18} strokeWidth={2.2} />
      </div>
      <div
        style={{
          flex: 1,
          minWidth: 0,
          background: "var(--chat-soft)",
          height: "36px",
          borderRadius: "18px",
          padding: "0 12px 0 15px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "10px",
          color: "var(--cph-text)",
          fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
          border: "1px solid var(--cph-rule)",
        }}
      >
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          輸入訊息…
        </span>
        <Smile size={17} strokeWidth={2} style={{ flexShrink: 0 }} />
      </div>
      <div style={iconStyle} aria-hidden="true">
        <Mic size={17} strokeWidth={2.2} />
      </div>
      <div style={iconStyle} aria-hidden="true">
        <MoreHorizontal size={18} strokeWidth={2.2} />
      </div>
    </div>
  );
}

export function CheckPhoneChatPage({
  character,
  onBack,
}: CheckPhoneChatPageProps) {
  const [snapshot, setSnapshot] =
    useState<CheckPhoneSnapshot<CheckPhoneChatPayload> | null>(null);
  const [selectedTab, setSelectedTab] = useState<ChatTabId>("conversations");
  const listRef = useScrollReturn(selectedTab);
  const [selectedConversationId, setSelectedConversationId] = useState<
    string | null
  >(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "chat", setSnapshot, (message) => setError(message));
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const clearedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    clearedRef.current = false;
    setLoaded(false);
    setError(null);
    setSnapshot(null);
    setDebugRawOutput(null);
    setSelectedTab("conversations");
    setSelectedConversationId(null);
    setSelectedGroupId(null);
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhoneChatPayload>(
        character.id,
        "chat",
      );
      // 讀到之前已經清空，或已經有剛重新整理的，就不用這份舊的
      if (cancelled || clearedRef.current) return;
      setSnapshot((current) => current ?? cached);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [character.id]);

  async function handleRefresh() {
    if (loading) return;
    setLoading(true);
    setError(null);
    setDebugRawOutput(null);
    const {
      payload: nextPayload,
      summary,
      error: nextError,
      debugRawOutput: nextDebugRawOutput,
    } = await generateCheckPhoneChat(
      character.id,
      payload,
      snapshot?.updatedAt,
    );
    if (nextPayload) {
      const now = new Date().toISOString();
      const nextSnapshot: CheckPhoneSnapshot<CheckPhoneChatPayload> = {
        id: `${character.id}:chat`,
        characterId: character.id,
        appId: "chat",
        generatedAt: snapshot?.generatedAt ?? now,
        updatedAt: now,
        summary,
        payload: nextPayload,
      };
      await savePhoneSnapshot(nextSnapshot);
      setSnapshot(nextSnapshot);
      setSelectedConversationId(null);
      setSelectedGroupId(null);
    }
    setError(nextError ?? null);
    setDebugRawOutput(nextDebugRawOutput ?? null);
    setLoading(false, nextError);
    setLoaded(true);
  }

  async function handleClear() {
    if (loading) return;
    clearedRef.current = true;
    await clearPhoneSnapshot(character.id, "chat");
    setSnapshot(null);
    setSelectedTab("conversations");
    setSelectedConversationId(null);
    setSelectedGroupId(null);
    setError(null);
    setDebugRawOutput(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = useMemo(
    () => (snapshot ? recheckCheckPhoneChatPayload(character.id, snapshot.payload) : null),
    [snapshot, character.id],
  );
  const [characterRemarkRevision, setCharacterRemarkRevision] = useState(0);
  useEffect(() => {
    const handleRemarkUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string }>).detail;
      if (!detail?.sessionId) return;
      const directSession = loadChatSessions().find(item => item.id === detail.sessionId && !item.isGroup && item.contactId === character.id);
      if (directSession) setCharacterRemarkRevision(value => value + 1);
    };
    window.addEventListener("chat-character-remark-updated", handleRemarkUpdated);
    return () => window.removeEventListener("chat-character-remark-updated", handleRemarkUpdated);
  }, [character.id]);
  const checkPhoneUserDisplayName = useMemo(() => {
    const characterRemark = loadChatSessions()
      .find(item => !item.isGroup && item.contactId === character.id)
      ?.characterRemarkForUser?.trim();
    return characterRemark || resolveUserIdentity(character.id, "checkphone")?.name?.trim() || "使用者";
  }, [character.id, characterRemarkRevision]);
  const getConversationDisplayName = (item: CheckPhoneChatConversation | null | undefined): string => {
    if (!item) return "";
    return isRealDirectConversation(item) ? checkPhoneUserDisplayName : item.name;
  };
  const sortedConversations = useMemo(
    () => sortCheckPhoneConversations(payload?.conversations ?? []),
    [payload],
  );
  const sortedGroups = useMemo(
    () => sortCheckPhoneGroupsByRecent(payload?.groups ?? []),
    [payload],
  );
  const sortedMomentsFeed = useMemo(
    () => sortCheckPhoneItemsByRecent(payload?.momentsFeed ?? []),
    [payload],
  );
  const activeConversation = useMemo(
    () =>
      payload?.conversations.find(
        (item) => item.id === selectedConversationId,
      ) ?? null,
    [payload, selectedConversationId],
  );
  const activeGroup = useMemo(
    () => payload?.groups.find((item) => item.id === selectedGroupId) ?? null,
    [payload, selectedGroupId],
  );
  const activeConversationDisplayName = getConversationDisplayName(activeConversation);

  const subtitle = activeGroup
    ? formatCheckPhoneGroupActivityLabel(activeGroup.activityLabel)
    : payload?.headerSubtitle || "對話、群聊與朋友圈";
  const homeTitle =
    CHAT_TABS.find((tab) => tab.id === selectedTab)?.title ?? "Chats";
  const homeDescription =
    CHAT_TABS.find((tab) => tab.id === selectedTab)?.description ?? "";
  const homeSearchLabel =
    selectedTab === "groups" ? "Search group chats..." : "Search chats...";

  const backAction = activeConversation
    ? () => setSelectedConversationId(null)
    : activeGroup
      ? () => setSelectedGroupId(null)
      : onBack;

  return (
    <div
      className="cp-chat-module"
      style={{
        background:
          "var(--mini-bg)",
        fontFamily: "'Avenir Next', 'Helvetica Neue', sans-serif",
        color: "var(--cph-ink)",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "var(--cp-appbar-safe-top) 22px 18px",
          background: "transparent",
          flexShrink: 0,
        }}
      >
        {activeConversation || activeGroup ? (
          <>
            <button
              type="button"
              onClick={backAction}
                style={{
                  width: "40px",
                  height: "40px",
                  borderRadius: "50%",
                  border: "1px solid var(--cph-rule)",
                  background: "var(--cp-surface)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--cph-ink)",
                  boxShadow: "0 8px 20px rgba(64, 69, 102, 0.05)",
                }}
              >
                <ChevronLeft size={19} strokeWidth={2.5} />
              </button>
            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
              }}
            >
              {activeConversation || activeGroup ? (
                <div
                  style={{
                    maxWidth: "100%",
                    minWidth: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "8px",
                  }}
                >
                  <div
                    style={{
                      width: "40px",
                      height: "40px",
                      borderRadius: activeGroup ? "15px" : "50%",
                      background: "var(--chat-soft)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--chat-accent)",
                      fontSize: "calc(var(--type-body) * var(--app-text-scale, 1))",
                      fontWeight: "var(--float-weight, 400)",
                      flexShrink: 0,
                    }}
                  >
                    {activeGroup ? (
                      <Users size={19} strokeWidth={1.7} />
                    ) : (
                      getInitial(activeConversationDisplayName)
                    )}
                  </div>
                  <strong
                    style={{
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      fontSize: "calc(var(--type-body) * var(--app-text-scale, 1))",
                      fontWeight: "var(--float-weight, 400)",
                      color: "var(--cph-ink)",
                      letterSpacing: "-0.02em",
                    }}
                  >
                    {activeGroup
                      ? `${activeGroup.name}（${formatGroupMemberCountLabel(activeGroup.memberCountLabel)}）`
                      : activeConversationDisplayName}
                  </strong>
                </div>
              ) : (
                <strong
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    fontSize: "calc(var(--type-body) * var(--app-text-scale, 1))",
                    color: "var(--cph-ink)",
                    letterSpacing: "-0.02em",
                  }}
                >
                  {subtitle}
                </strong>
              )}
            </div>
            <button aria-hidden="true" tabIndex={-1} data-cp-deco=""
              type="button"
                style={{
                  width: "40px",
                  height: "40px",
                  borderRadius: "50%",
                  background: "var(--cp-surface)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--cph-ink)",
                  border: "1px solid var(--cph-rule)",
                  boxShadow: "0 8px 20px rgba(64, 69, 102, 0.05)",
                }}
              >
              <MoreHorizontal size={20} strokeWidth={2} />
            </button>
          </>
        ) : (
          <>
              <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                <button
                type="button"
                onClick={onBack}
                aria-label="返回"
                  style={{
                    width: "40px",
                    height: "40px",
                    borderRadius: "50%",
                    border: "1px solid var(--cph-rule)",
                    background: "var(--cp-surface)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--cph-ink)",
                    boxShadow: "0 8px 20px rgba(64, 69, 102, 0.05)",
                  }}
                >
                  <ChevronLeft size={19} strokeWidth={2.5} />
                </button>
              </div>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <button
                type="button"
                onClick={handleRefresh}
                aria-label="重新整理"
                  style={{
                    width: "40px",
                    height: "40px",
                    borderRadius: "50%",
                    border: "none",
                    background: "var(--chat-solid)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#fff",
                    boxShadow: "0 10px 22px var(--chat-soft)",
                  }}
                >
                  <RefreshCw
                    size={17}
                    strokeWidth={2.2}
                  className={loading ? "cp-spin" : ""}
                />
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                disabled={loading}
                aria-label="清除這頁內容"
                  style={{
                    width: "40px",
                    height: "40px",
                    borderRadius: "50%",
                    background: "var(--cp-surface)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--chat-accent)",
                    border: "1px solid var(--cph-rule)",
                    boxShadow: "0 8px 20px rgba(64, 69, 102, 0.05)",
                  }}
                >
                  <Trash2 size={17} strokeWidth={2.1} />
                </button>
            </div>
          </>
        )}
      </header>

      {loading && (
        <div
          className="cp-refresh-indicator cp-refresh-indicator--floating"
          aria-live="polite"
        >
          <span className="cp-refresh-indicator-text">正在重新整理聊天</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true">
            <i></i>
            <i></i>
            <i></i>
          </span>
        </div>
      )}

      <div className="cp-chat-body">
        {!loaded && (
          <div className="cp-chat-status">同步中…</div>
        )}

        {loaded && !payload && !loading && (
          <div className="cp-chat-status cp-empty-copy">
            <EmptyMark aria-hidden="true" className="cp-empty-mark" size={39} strokeWidth={1.15} />
            <p>還沒有聊天內容</p>
            <span className="cp-chat-hint">{CHECKPHONE_EMPTY_HINT}</span>
          </div>
        )}

        {error ? <CheckPhoneDebugErrorCard onRetry={handleRefresh} error={error} debugRawOutput={debugRawOutput} /> : null}

        {payload && !activeConversation && !activeGroup && (
          <>
            <div
              ref={listRef}
              className="cp-scroll-guard"
              style={{
                flex: "1 1 auto",
                minHeight: 0,
                overflowY: "auto",
                WebkitOverflowScrolling: "touch",
                padding: "0 0 20px",
                display: "flex",
                flexDirection: "column",
              }}
            >
                <div
                  style={{
                    padding: "8px 26px 18px",
                    background: "transparent",
                    flexShrink: 0,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "8px",
                      minWidth: 0,
                    }}
                  >
                    <strong
                      style={{
                        fontSize: "calc(var(--type-number)*var(--app-text-scale,1))",
                        color: "var(--cph-ink)",
                        letterSpacing: "-0.035em",
                        fontWeight: "var(--float-weight, 400)",
                        fontStyle: "normal",
                        lineHeight: 0.98,
                      }}
                    >
                      {homeTitle}
                    </strong>
                    <span
                      aria-hidden="true"
                      style={{
                        width: "8px",
                        height: "8px",
                        borderRadius: "50%",
                        background: "var(--chat-accent)",
                        boxShadow: "0 0 0 4px var(--chat-soft)",
                        marginTop: "6px",
                        flexShrink: 0,
                      }}
                    />
                  </div>
                  <p
                    style={{
                      margin: "12px 0 0",
                      maxWidth: "100%",
                      fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                      lineHeight: 1.45,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      color: "var(--cph-text)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {homeDescription}
                </p>
              </div>

                {(selectedTab === "conversations" || selectedTab === "groups") ? (
                  <div
                    style={{
                      height: "44px",
                      margin: "14px 18px 22px",
                      padding: "0 17px",
                      borderRadius: "22px",
                      background: "var(--cp-surface)",
                      border: "1px solid var(--cph-rule)",
                      boxShadow: "0 6px 14px rgba(70, 76, 112, 0.02)",
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      color: "var(--cph-text)",
                      fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                      flexShrink: 0,
                    }}
                  >
                    <Search size={16} strokeWidth={2.1} />
                    <span>{homeSearchLabel}</span>
                  </div>
              ) : null}

              {selectedTab === "conversations" && (
                <div data-cp-list=""
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "14px",
                      padding: "0 18px",
                    }}
                  >
                  {sortedConversations.map((item) => {
                    const conversationName = getConversationDisplayName(item);
                    return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedConversationId(item.id)}
                        style={{
                          background: item.pinned ? "var(--chat-soft)" : "var(--cp-surface)",
                          borderRadius: "24px",
                          padding: "16px 18px",
                          display: "flex",
                          alignItems: "center",
                          border: "1px solid var(--cph-rule)",
                          boxShadow: "0 10px 24px rgba(70, 76, 112, 0.04)",
                          gap: "16px",
                          textAlign: "left",
                        }}
                      >
                      <div
                        style={{
                            width: "58px",
                            height: "58px",
                            borderRadius: "50%",
                            background: "var(--chat-soft)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: "calc(var(--type-title) * var(--app-text-scale, 1))",
                            color: "var(--chat-accent)",
                            fontWeight: "var(--float-weight, 400)",
                            flexShrink: 0,
                          }}
                      >
                        {getInitial(conversationName)}
                      </div>
                      <div
                        style={{
                          flex: 1,
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "center",
                          minWidth: 0,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "baseline",
                            marginBottom: "4px",
                            gap: "10px",
                            minWidth: 0,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              flex: "1 1 auto",
                              minWidth: 0,
                            }}
                          >
                            <strong
                              style={{
                                  fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                                  color: "var(--cph-ink)",
                                  fontWeight: "var(--float-weight, 400)",
                                flex: "1 1 auto",
                                minWidth: 0,
                                display: "-webkit-box",
                                WebkitLineClamp: 1,
                                WebkitBoxOrient: "vertical",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {getChatListPlainText(conversationName)}
                            </strong>
                            {item.pinned ? (
                              <span
                                style={{
                                    background: "var(--chat-soft)",
                                    color: "var(--chat-accent)",
                                  fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                  padding: "3.4px 6px .6px",
                                  borderRadius: "8px",
                                    fontWeight: "bold",
                                  flexShrink: 0,
                                }}
                              >
                                置頂
                              </span>
                            ) : null}
                            {item.muted ? (
                              <span
                                style={{
                                    background: "var(--chat-soft)",
                                    color: "var(--cph-text)",
                                  fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                  padding: "3.4px 6px .6px",
                                  borderRadius: "8px",
                                  fontWeight: "bold",
                                  flexShrink: 0,
                                }}
                              >
                                靜音
                              </span>
                            ) : null}
                          </div>
                          <time
                            style={{
                                fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                color: "var(--cph-text)",
                              flexShrink: 0,
                              marginLeft: "12px",
                            }}
                          >
                            {formatCheckPhoneDisplayTime(item.timeLabel)}
                          </time>
                        </div>
                        <p
                          style={{
                            margin: 0,
                              fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                              color: "var(--cph-text)",
                            display: "-webkit-box",
                            WebkitLineClamp: 1,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            lineHeight: 1.4,
                          }}
                        >
                          {getConversationPreview(item)}
                        </p>
                      </div>
                    </button>
                    );
                  })}
                </div>
              )}

              {selectedTab === "groups" && (
                <div data-cp-list=""
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "14px",
                      padding: "0 18px",
                    }}
                  >
                  {sortedGroups.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedGroupId(item.id)}
                        style={{
                          background: "var(--cp-surface)",
                          borderRadius: "24px",
                          padding: "17px 18px",
                          display: "flex",
                          alignItems: "center",
                          border: "1px solid var(--cph-rule)",
                          boxShadow: "0 10px 24px rgba(70, 76, 112, 0.04)",
                          gap: "16px",
                          textAlign: "left",
                        }}
                    >
                      <div
                        style={{
                            width: "62px",
                            height: "62px",
                            borderRadius: "50%",
                            background: "var(--chat-soft)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                            color: "var(--chat-accent)",
                          flexShrink: 0,
                        }}
                      >
                          <Users size={24} strokeWidth={2} />
                      </div>
                      <div
                        style={{
                          flex: 1,
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "center",
                          minWidth: 0,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "baseline",
                            marginBottom: "4px",
                            gap: "10px",
                            minWidth: 0,
                          }}
                        >
                          <strong
                            style={{
                                fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                                color: "var(--cph-ink)",
                                fontWeight: "var(--float-weight, 400)",
                              flex: "1 1 auto",
                              minWidth: 0,
                              display: "-webkit-box",
                              WebkitLineClamp: 1,
                              WebkitBoxOrient: "vertical",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {getChatListPlainText(item.name)}
                          </strong>
                          <time
                            style={{
                                fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                color: "var(--cph-text)",
                              flexShrink: 0,
                              marginLeft: "12px",
                            }}
                          >
                            {formatCheckPhoneDisplayTime(item.timeLabel)}
                          </time>
                        </div>
                        <p
                          style={{
                            margin: 0,
                              fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                              color: "var(--cph-text)",
                            display: "-webkit-box",
                            WebkitLineClamp: 1,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            lineHeight: 1.4,
                          }}
                        >
                          {getGroupPreview(item)}
                        </p>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            marginTop: "8px",
                          }}
                        >
                            <span style={{ fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))", color: "var(--cph-text)" }}>
                            {formatGroupMemberCountWithUnit(item.memberCountLabel)}
                          </span>
                          <span
                            style={{
                              width: "4px",
                              height: "4px",
                              borderRadius: "50%",
                                background: "var(--chat-accent)",
                            }}
                          />
                          <span
                            style={{
                                fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                color: "var(--cph-text)",
                              fontStyle: "italic",
                            }}
                          >
                            {formatCheckPhoneGroupActivityLabel(item.activityLabel)}
                          </span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {selectedTab === "moments" && (
                  <div data-cp-list=""
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "18px",
                      padding: "16px 18px",
                    }}
                  >
                  {sortedMomentsFeed.map((item) => (
                    <article
                      key={item.id}
                        style={{
                          background: "var(--cp-surface)",
                          padding: "18px 18px 20px",
                          borderRadius: "16px",
                          border: "1px solid var(--cph-rule)",
                          boxShadow: "0 10px 24px rgba(70, 76, 112, 0.04)",
                          display: "flex",
                          flexDirection: "column",
                        }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "12px",
                          marginBottom: "16px",
                        }}
                      >
                        <div
                          style={{
                              width: "44px",
                              height: "44px",
                              borderRadius: "50%",
                              background: "var(--chat-soft)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                              fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                              color: "var(--chat-accent)",
                              fontWeight: "var(--float-weight, 400)",
                          }}
                        >
                          {getInitial(item.authorLabel)}
                        </div>
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            flex: 1,
                          }}
                        >
                          <strong
                            style={{
                                fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                                color: "var(--cph-ink)",
                                fontWeight: "var(--float-weight, 400)",
                            }}
                          >
                            {item.authorLabel}
                          </strong>
                          <time
                            style={{
                                fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                color: "var(--cph-text)",
                                marginTop: "2px",
                            }}
                          >
                            {formatCheckPhoneDisplayTime(item.timeLabel)}
                            </time>
                          </div>
                          <div
                            aria-hidden="true"
                            style={{
                              color: "var(--cph-text)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                              transform: "translateY(-14px)",
                            }}
                          >
                            <MoreHorizontal size={22} strokeWidth={2.2} />
                          </div>
                        </div>
                        <p
                          style={{
                            margin: "2px 0 18px",
                            fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                            color: "var(--cph-ink)",
                            lineHeight: 1.75,
                            letterSpacing: "0.01em",
                          }}
                      >
                        <CheckPhoneBilingualText text={stripMomentActionTags(item.body)} tone="chat" />
                      </p>
                      <CheckPhoneMomentMedia item={item} />
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "16px",
                          marginBottom: "16px",
                        }}
                      >
                        {item.mediaLabel && !getMomentMediaDescription(item) && (
                          <span
                            style={{
                              fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                              color: "var(--cph-text)",
                              background: "var(--cp-surface)",
                              padding: "4px 8px",
                              borderRadius: "4px",
                            }}
                          >
                            {item.mediaLabel}
                          </span>
                        )}
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "11px",
                              marginLeft: "auto",
                              color: "var(--chat-accent)",
                              fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                              fontWeight: "var(--float-weight, 400)",
                              lineHeight: 1,
                            }}
                          >
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: "6px",
                                height: "18px",
                              }}
                            >
                              <Heart
                                size={18}
                                fill="currentColor"
                                strokeWidth={0}
                                style={{ display: "block", flexShrink: 0, transform: "translateY(-1px)" }}
                              />
                              {formatMomentCountLabel(item.likeCountLabel)}
                            </span>
                            <span
                              aria-hidden="true"
                              style={{
                                width: "1px",
                                height: "12px",
                                background: "var(--chat-soft)",
                              }}
                            />
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: "6px",
                                height: "18px",
                              }}
                            >
                              <MessageCircleMore
                                size={19}
                                fill="var(--chat-accent)"
                                color="#fff"
                                strokeWidth={2.5}
                                style={{ display: "block", flexShrink: 0, transform: "translateY(-1px)" }}
                              />
                              {formatMomentCountLabel(item.commentCountLabel)}
                            </span>
                          </div>
                      </div>
                      {item.comments.length > 0 && (
                        <div
                          style={{
                              background: "var(--chat-soft)",
                              padding: "14px",
                              borderRadius: "12px",
                              border: "1px solid var(--cph-rule)",
                              display: "flex",
                            flexDirection: "column",
                            gap: "8px",
                          }}
                        >
                          {item.comments.map((comment) => (
                            <div
                              key={comment.id}
                              style={{
                                fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                color: "var(--cph-ink)",
                                lineHeight: 1.5,
                              }}
                            >
                                <strong style={{ fontWeight: "var(--float-weight, 400)", color: "var(--chat-accent)" }}>
                                {comment.authorLabel}
                              </strong>
                              {comment.replyToLabel ? (
                                <span
                                  style={{ color: "var(--cph-text)", margin: "0 4px" }}
                                >
                                  to
                                </span>
                              ) : (
                                <span style={{ margin: "0 4px" }}>:</span>
                              )}
                              {comment.replyToLabel ? (
                                <strong
                                  style={{
                                      fontWeight: "var(--float-weight, 400)",
                                      color: "var(--chat-accent)",
                                    marginRight: "4px",
                                  }}
                                >
                                  {comment.replyToLabel}:
                                </strong>
                              ) : null}
                              <span><CheckPhoneBilingualText text={stripMomentActionTags(comment.text)} tone="chat" variant="inline" /></span>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}

              {selectedTab === "contacts" && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "14px",
                      padding: "16px 18px",
                    }}
                  >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                        background: "var(--cp-surface)",
                        borderRadius: "22px",
                        border: "1px solid var(--cph-rule)",
                        boxShadow: "0 6px 14px rgba(70, 76, 112, 0.02)",
                        padding: "0 17px",
                        height: "44px",
                        color: "var(--cph-text)",
                        fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                        gap: "10px",
                        margin: "0 0 8px",
                      }}
                    >
                      <Search size={16} strokeWidth={2.1} />
                      <span>搜尋聯絡人…</span>
                    </div>
                  {payload.contacts.map((item) => (
                    <article
                      key={item.id}
                        style={{
                          background: "var(--cp-surface)",
                          padding: "15px 18px",
                          borderRadius: "24px",
                          border: "1px solid var(--cph-rule)",
                          boxShadow: "0 10px 24px rgba(70, 76, 112, 0.04)",
                          display: "flex",
                          alignItems: "flex-start",
                          gap: "14px",
                          textAlign: "left",
                          width: "100%",
                        }}
                    >
                      <div
                        style={{
                            width: "52px",
                            height: "52px",
                            borderRadius: "50%",
                            background: "var(--chat-soft)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                            fontSize: "calc(var(--type-body) * var(--app-text-scale, 1))",
                            color: "var(--chat-accent)",
                            fontWeight: "var(--float-weight, 400)",
                          flexShrink: 0,
                        }}
                      >
                        {getInitial(item.name)}
                      </div>
                      <div
                        style={{
                          flex: 1,
                          display: "flex",
                          flexDirection: "column",
                            borderBottom: "none",
                            paddingBottom: 0,
                          justifyContent: "flex-start",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "baseline",
                            marginBottom: "4px",
                          }}
                        >
                          <strong
                            style={{
                                fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                                color: "var(--cph-ink)",
                                fontWeight: "var(--float-weight, 400)",
                              whiteSpace: "normal",
                              overflowWrap: "anywhere",
                            }}
                          >
                            {item.name}
                          </strong>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: "8px",
                          }}
                        >
                          {item.relationLabel && (
                              <span style={{ fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))", color: "var(--cph-text)" }}>
                              {item.relationLabel}
                            </span>
                          )}
                          {item.tagLabel && (
                            <>
                              <span
                                style={{
                                  width: "3px",
                                  height: "3px",
                                  borderRadius: "50%",
                                    background: "var(--chat-accent)",
                                }}
                              />
                              <span
                                style={{
                                    fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                    color: "var(--cph-text)",
                                  fontStyle: "italic",
                                }}
                              >
                                {item.tagLabel}
                              </span>
                            </>
                          )}
                        </div>
                        {item.note ? (
                          <p
                            style={{
                              margin: "7px 0 0",
                                fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                                lineHeight: 1.55,
                                color: "var(--cph-text)",
                              whiteSpace: "pre-wrap",
                              overflowWrap: "anywhere",
                            }}
                          >
                            <CheckPhoneBilingualText text={item.note} tone="chat" />
                          </p>
                        ) : null}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

              <nav
                style={{
                  background: "var(--cp-surface)",
                  backdropFilter: "blur(18px)",
                  flexShrink: 0,
                  display: "flex",
                  justifyContent: "space-around",
                  padding: "18px 0 calc(16px + var(--home-bar,0px))",
                  borderTop: "1px solid var(--cph-rule)",
                  boxShadow: "0 -18px 36px rgba(82, 88, 123, 0.05)",
                  zIndex: 10,
                }}
            >
              {CHAT_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = selectedTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedTab(tab.id)}
                    style={{
                      background: "transparent",
                      border: "none",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: "6px",
                        color: active ? "var(--chat-accent)" : "var(--cph-text)",
                        padding: "0 16px",
                      }}
                  >
                    <div style={{ position: "relative" }}>
                      <Icon
                          size={24}
                          strokeWidth={active ? 2.5 : 1.7}
                          color="currentColor"
                        />
                    </div>
                    <span
                      style={{
                          fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                          fontWeight: active ? 700 : 500,
                        letterSpacing: "0.02em",
                      }}
                    >
                      {tab.label}
                    </span>
                  </button>
                );
              })}
            </nav>
          </>
        )}

        {payload && activeConversation && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 20,
              background:
                "var(--mini-bg)",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              className="cp-scroll-guard"
              style={{
                flex: 1,
                minHeight: 0,
                padding: "14px 18px 18px",
                overflowY: "auto",
                WebkitOverflowScrolling: "touch",
                display: "flex",
                flexDirection: "column",
                gap: "18px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 0,
                }}
              >
                {activeConversation.messages.map((message, index, messages) => {
                  const stickerOnly = isCheckPhoneStickerOnly(message.text);
                  const imageStickerOnly = isCheckPhoneImageStickerOnly(message.text, character.id);
                  const outgoing = message.direction === "outgoing";
                  const groupedWithPrevious = isSameBubbleSender(
                    message,
                    messages[index - 1],
                  );
                  const groupedWithNext = isSameBubbleSender(
                    message,
                    messages[index + 1],
                  );
                  return (
                    <div
                      key={message.id}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: outgoing ? "flex-end" : "flex-start",
                        maxWidth: "90%",
                        alignSelf: outgoing ? "flex-end" : "flex-start",
                        marginTop: index === 0 ? 0 : groupedWithPrevious ? "3px" : "13px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          flexDirection: outgoing ? "row-reverse" : "row",
                          alignItems: "flex-end",
                          gap: "8px",
                          maxWidth: "100%",
                        }}
                      >
                        <CheckPhoneBubbleAvatar
                          label={outgoing ? "我" : getInitial(activeConversationDisplayName)}
                          outgoing={outgoing}
                          visible={!outgoing && !groupedWithPrevious}
                          reserveSpace={!outgoing}
                        />
                        <div
                          style={{
                            position: "relative",
                            isolation: "isolate",
                            overflow: "visible",
                            background: "transparent",
                            color: stickerOnly && !imageStickerOnly ? "var(--cph-text)" : "var(--cph-ink)",
                            padding: imageStickerOnly ? 0 : "8px 13px",
                            borderRadius: getMergedBubbleRadius(),
                            fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                            lineHeight: 1.55,
                            border: imageStickerOnly ? "none" : "1px solid var(--chat-soft)",
                            boxSizing: "border-box",
                            boxShadow: "none",
                            wordBreak: "break-word",
                          }}
                        >
                          {!imageStickerOnly ? (
                            <span
                              aria-hidden="true"
                              style={{
                                position: "absolute",
                                inset: 0,
                                zIndex: 0,
                                pointerEvents: "none",
                                borderRadius: getMergedBubbleRadius(),
                                background: getSoftBubbleFill(outgoing),
                              }}
                            />
                          ) : null}
                          <span style={{ position: "relative", zIndex: 1, display: "block" }}>
                            <CheckPhoneMessageContent
                              text={message.text}
                              characterId={character.id}
                            />
                          </span>
                        </div>
                      </div>
                      {!groupedWithNext ? (
                        <time
                          style={{
                            fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                            color: "var(--cph-text)",
                            marginTop: "4px",
                            marginLeft: outgoing ? 0 : "46px",
                            marginRight: 0,
                            padding: "0 4px",
                          }}
                        >
                          {formatCheckPhoneDisplayTime(message.timeLabel)}
                        </time>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
            <CheckPhoneChatComposer />
          </div>
        )}

        {payload && activeGroup && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 20,
              background:
                "var(--mini-bg)",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              className="cp-scroll-guard"
              style={{
                flex: 1,
                minHeight: 0,
                padding: "14px 18px 18px",
                overflowY: "auto",
                WebkitOverflowScrolling: "touch",
                display: "flex",
                flexDirection: "column",
                gap: "18px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 0,
                }}
              >
                {activeGroup.messages.map((message, index, messages) => {
                  const stickerOnly = isCheckPhoneStickerOnly(message.text);
                  const imageStickerOnly = isCheckPhoneImageStickerOnly(message.text, character.id);
                  const outgoing = message.direction === "outgoing";
                  const speakerLabel = outgoing ? "我" : message.authorLabel;
                  const groupedWithPrevious = isSameBubbleSender(
                    message,
                    messages[index - 1],
                  );
                  const groupedWithNext = isSameBubbleSender(
                    message,
                    messages[index + 1],
                  );
                  return (
                    <div
                      key={message.id}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: outgoing ? "flex-end" : "flex-start",
                        maxWidth: "90%",
                        alignSelf: outgoing ? "flex-end" : "flex-start",
                        marginTop: index === 0 ? 0 : groupedWithPrevious ? "3px" : "13px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          flexDirection: outgoing ? "row-reverse" : "row",
                          alignItems: "flex-end",
                          gap: "8px",
                          maxWidth: "100%",
                        }}
                      >
                        <CheckPhoneBubbleAvatar
                          label={outgoing ? "我" : getInitial(message.authorLabel || activeGroup.name)}
                          outgoing={outgoing}
                          visible={!outgoing && !groupedWithPrevious}
                          reserveSpace={!outgoing}
                        />
                        <div
                          style={{
                            position: "relative",
                            isolation: "isolate",
                            overflow: "visible",
                            background: "transparent",
                            color: stickerOnly && !imageStickerOnly ? "var(--cph-text)" : "var(--cph-ink)",
                            padding: imageStickerOnly ? 0 : "8px 13px",
                            borderRadius: getMergedBubbleRadius(),
                            fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                            lineHeight: 1.55,
                            border: imageStickerOnly ? "none" : "1px solid var(--chat-soft)",
                            boxSizing: "border-box",
                            boxShadow: "none",
                            wordBreak: "break-word",
                          }}
                        >
                          {!imageStickerOnly ? (
                            <span
                              aria-hidden="true"
                              style={{
                                position: "absolute",
                                inset: 0,
                                zIndex: 0,
                                pointerEvents: "none",
                                borderRadius: getMergedBubbleRadius(),
                                background: getSoftBubbleFill(outgoing),
                              }}
                            />
                          ) : null}
                          <span style={{ position: "relative", zIndex: 1, display: "block" }}>
                            <CheckPhoneMessageContent
                              text={message.text}
                              characterId={character.id}
                            />
                          </span>
                        </div>
                      </div>
                      {!groupedWithNext ? (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "6px",
                            fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                            color: "var(--cph-text)",
                            marginTop: "4px",
                            marginLeft: outgoing ? 0 : "46px",
                            marginRight: 0,
                            padding: "0 4px",
                          }}
                        >
                            {speakerLabel ? (
                              <span style={{ color: "var(--chat-accent)", fontWeight: "var(--float-weight, 400)" }}>
                                {speakerLabel}
                              </span>
                            ) : null}
                          <time>{formatCheckPhoneDisplayTime(message.timeLabel)}</time>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
            <CheckPhoneChatComposer />
          </div>
        )}
      </div>
      {confirmClearOpen && (
        <ConfirmDialog
          title="清空聊天內容？"
          message="確認後會清空目前聊天快取。之後重新整理時，不會再帶入舊聊天內容。"
          variant="danger"
          confirmLabel="確認清空"
          cancelLabel="取消"
          onConfirm={handleClear}
          onCancel={() => setConfirmClearOpen(false)}
        />
      )}
    </div>
  );
}
