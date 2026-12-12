// ── 容錯 SSE-JSON 解析器 ─────────────────────────────
// 非規範中轉站會把超長 JSON data 行從中間沖刷切開（典型症狀：JSON Parse error:
// Unterminated string），甚至在斷口處插入空行使其被切成兩個"事件"。
// 這裡做碎片重組：解析失敗的記錄先暫存（carry），與後續片段直接拼接再試；
// 拼接後仍失敗但新片段自身可解析時，判定舊暫存為垃圾（keepalive 等）丟棄。
// 三條流式路徑（主聊天文本流 / 原生工具流 / 工坊文本流）共用。

const MAX_CARRY_CHARS = 8_000_000;

export type SseJsonParser = {
    /** 喂入一個完整 SSE 事件的文本（已按空行切分），返回解析出的 JSON 值列表 */
    pushEvent: (eventText: string) => unknown[];
    /** 流結束：清算殘留暫存（可解析則返回，否則丟棄） */
    flush: () => unknown[];
};

export function createSseJsonParser(): SseJsonParser {
    let carry = "";

    const tryParse = (text: string): { ok: true; value: unknown } | { ok: false } => {
        try {
            return { ok: true, value: JSON.parse(text) as unknown };
        } catch {
            return { ok: false };
        }
    };

    const consumeRecord = (record: string, out: unknown[]): void => {
        if (!record || record === "[DONE]") {
            if (record === "[DONE]") carry = "";
            return;
        }
        if (carry) {
            const joined = tryParse(carry + record);
            if (joined.ok) {
                carry = "";
                out.push(joined.value);
                return;
            }
            const alone = tryParse(record);
            if (alone.ok) {
                // 新片段自身完整：舊暫存是拼不回去的垃圾，丟棄止損
                carry = "";
                out.push(alone.value);
                return;
            }
            carry = carry.length + record.length > MAX_CARRY_CHARS ? "" : carry + record;
            return;
        }
        const alone = tryParse(record);
        if (alone.ok) {
            out.push(alone.value);
            return;
        }
        carry = record.length > MAX_CARRY_CHARS ? "" : record;
    };

    return {
        pushEvent(eventText: string): unknown[] {
            const out: unknown[] = [];
            const records: string[] = [];
            for (const line of eventText.split("\n")) {
                if (line.startsWith("data:")) {
                    // SSE 規範：冒號後至多一個空格是分隔符；不能用 trim，
                    // 否則會破壞被切開的 JSON 字串裡的邊界空格
                    records.push(line.slice(5).replace(/^ /, ""));
                } else if (/^(event:|id:|retry:|:)/.test(line)) {
                    continue; // SSE 欄位/註釋行（keepalive）
                } else if (line) {
                    // 無 data: 字首的裸行：中轉把長行切開產生的延續片段
                    if (records.length > 0) records[records.length - 1] += line;
                    else records.push(line);
                }
            }
            for (const record of records) consumeRecord(record, out);
            return out;
        },
        flush(): unknown[] {
            if (!carry) return [];
            const last = tryParse(carry);
            carry = "";
            return last.ok ? [last.value] : [];
        },
    };
}
