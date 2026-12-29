import { loadChatAppSettings } from "./chat-storage";
import { formatZonedPromptTimestamp, getSystemTimeZone, readTimeZone } from "./character-time";
import { ancientHourLabel } from "./real-world/era";

const PROMPT_TIMESTAMP_PATTERN = "\\d{4}-\\d{2}-\\d{2}\\s+\\d{2}:\\d{2}";
const PROMPT_TIMESTAMP_WITH_ZONE_PATTERN = `${PROMPT_TIMESTAMP_PATTERN}(?:\\s+[^)）\\]]+)?`;
/** 虛擬曆印的時間：有紀年或沒有，時分或時辰 */
// 紀年名稱可以帶成對的括號，例：星(東)
const PROMPT_ERA_NAME_PATTERN = "(?:[^()（）\\[\\]\\n]|[(（][^()（）\\n]{0,10}[)）]|\\[[^\\[\\]\\n]{0,10}\\]){0,40}";
const PROMPT_ERA_TIMESTAMP_PATTERN = PROMPT_ERA_NAME_PATTERN + "\\d{1,2}月\\d{1,2}日 (?:\\d{2}:\\d{2}|[子丑寅卯辰巳午未申酉戌亥]時[初正])";
const PROMPT_ANY_TIMESTAMP_PATTERN = `(?:${PROMPT_TIMESTAMP_WITH_ZONE_PATTERN}|${PROMPT_ERA_TIMESTAMP_PATTERN})`;
const PROMPT_EVENT_LABEL_PATTERN = [
  "私聊",
  "群聊「[^」]*」",
  "朋友圈",
  "事件",
  "跑團遊戲",
  "小遊戲",
  "便籤牆",
  "小紅書",
  "訪談",
  "共創",
  "小劇場",
  "劇情",
  "漫卷",
  "查手機",
  "共讀",
  "共讀紀錄",
].join("|");

export type PromptTimestampOptions = {
  timeZone?: string;
  includeTimeZone?: boolean;
  /** 虛擬曆：年份換成「紀年名稱＋年」，月日照現實；古代時辰時把時分換成時辰 */
  era?: { name: string; offset: number; ancientHours: boolean };
};

export function getPromptTimestampOptionsForTimeContext(
  context: { hasDifference: boolean; systemTimeZone: string },
): PromptTimestampOptions | undefined {
  if (context.hasDifference) return { timeZone: context.systemTimeZone, includeTimeZone: true };
  // 她另外設了時區、跟手機不同：時間標籤也照她設的，才跟「今天」同一天
  return context.systemTimeZone && context.systemTimeZone !== readTimeZone() ? { timeZone: context.systemTimeZone } : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function resolvePromptTimeAware(value?: boolean): boolean {
  if (typeof value === "boolean") return value;
  return loadChatAppSettings().timeAware !== false;
}

export function formatEraPromptTimestamp(date: Date, timeZone: string, era: NonNullable<PromptTimestampOptions["era"]>): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone, hour12: false, year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).formatToParts(date).map(x => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  const datePart = era.name ? `${era.name}${Number(p.year) + era.offset}年${Number(p.month)}月${Number(p.day)}日` : `${Number(p.month)}月${Number(p.day)}日`;
  return `(${datePart} ${era.ancientHours ? ancientHourLabel(hour) : `${String(hour).padStart(2, "0")}:${p.minute}`})`;
}

export function formatPromptTimestamp(isoStr: string, options?: PromptTimestampOptions): string {
  const date = new Date(isoStr);
  if (isNaN(date.getTime())) return "";
  if (options?.era) return formatEraPromptTimestamp(date, options.timeZone || getSystemTimeZone(), options.era);
  if (options?.timeZone || options?.includeTimeZone) {
    const timeZone = options.timeZone || getSystemTimeZone();
    return `(${formatZonedPromptTimestamp(date, timeZone, options.includeTimeZone === true)})`;
  }
  const pad = (n: number) => n < 10 ? `0${n}` : `${n}`;
  return `(${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())})`;
}

export function formatPromptEventLabel(label: string, timestamp: string, timeAware?: boolean, timestampOptions?: PromptTimestampOptions): string {
  const enabled = resolvePromptTimeAware(timeAware);
  if (!enabled) return `[${label}]`;
  const formatted = formatPromptTimestamp(timestamp, timestampOptions);
  return formatted ? `[${label} ${formatted}]` : `[${label}]`;
}

export function stripPromptEventTimestamps(text: string): string {
  if (!text) return text;
  let next = text.replace(
    new RegExp(`(^|\\n)\\[(${PROMPT_EVENT_LABEL_PATTERN})\\s*[（(]${PROMPT_ANY_TIMESTAMP_PATTERN}[)）]\\]`, "g"),
    "$1[$2]",
  );
  next = next.replace(
    new RegExp(`(^|\\n)(\\s*💬\\s*)[（(]${PROMPT_ANY_TIMESTAMP_PATTERN}[)）]\\s*`, "g"),
    "$1$2",
  );
  next = next.replace(
    new RegExp(`(^|\\n)(\\s*↳\\s*)[（(]${PROMPT_ANY_TIMESTAMP_PATTERN}[)）]\\s*`, "g"),
    "$1$2",
  );
  return next;
}

export function formatStoredPromptEventContent(
  content: string,
  options: { label: string; timestamp: string; timeAware?: boolean; timestampOptions?: PromptTimestampOptions },
): string {
  const enabled = resolvePromptTimeAware(options.timeAware);
  if (!enabled) return stripPromptEventTimestamps(content);

  const formatted = formatPromptTimestamp(options.timestamp, options.timestampOptions);
  if (!formatted) return content;

  const labelPattern = escapeRegExp(options.label);
  const timestampedHead = new RegExp(`^\\[${labelPattern}\\s*[（(]${PROMPT_ANY_TIMESTAMP_PATTERN}[)）]\\]`);
  if (timestampedHead.test(content)) return content.replace(timestampedHead, `[${options.label} ${formatted}]`);

  return content.replace(new RegExp(`^\\[${labelPattern}\\]`), `[${options.label} ${formatted}]`);
}
