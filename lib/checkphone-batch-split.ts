/**
 * 查手機批次輸出切段：每個應用包在 <<<APP:id>>> … <<<END_APP>>> 之間。
 * 模型輸出被 max_tokens 截斷時，最後一段沒有 <<<END_APP>>>；這裡把它切到下一個 <<<APP: 或結尾，
 * 標記為不完整，交給呼叫端決定能不能用、要不要單獨重試，不再默默丟掉。
 */
export type CheckPhoneBatchSection = {
  text: string;
  /** 有沒有讀到 <<<END_APP>>>。 */
  complete: boolean;
};

export type CheckPhoneBatchSplit<Id extends string = string> = {
  sections: Map<Id, CheckPhoneBatchSection>;
  /** 有段落但沒收尾（多半是被截斷）。 */
  truncated: Id[];
  /** 完全沒出現的應用。 */
  missing: Id[];
};

const START_PATTERN = /<<<APP:([a-z_]+)>>>/gi;
const END_MARKER = /<<<END_APP>>>/i;

export function splitCheckPhoneBatchOutput<Id extends string>(
  rawOutput: string,
  appIds: readonly Id[],
): CheckPhoneBatchSplit<Id> {
  const raw = rawOutput ?? "";
  const starts: Array<{ id: string; index: number; contentStart: number }> = [];
  for (const match of raw.matchAll(START_PATTERN)) {
    starts.push({ id: match[1].toLowerCase(), index: match.index ?? 0, contentStart: (match.index ?? 0) + match[0].length });
  }

  const sections = new Map<Id, CheckPhoneBatchSection>();
  starts.forEach((start, position) => {
    const id = appIds.find((candidate) => candidate.toLowerCase() === start.id);
    if (!id) return;
    const limit = position + 1 < starts.length ? starts[position + 1].index : raw.length;
    const body = raw.slice(start.contentStart, limit);
    const endMatch = END_MARKER.exec(body);
    const text = (endMatch ? body.slice(0, endMatch.index) : body).trim();
    const complete = Boolean(endMatch);
    const existing = sections.get(id);
    // 同一應用出現兩次時，優先保留完整的那段。
    if (existing && (existing.complete || !complete)) return;
    sections.set(id, { text, complete });
  });

  const truncated = appIds.filter((id) => {
    const section = sections.get(id);
    return Boolean(section && !section.complete);
  });
  const missing = appIds.filter((id) => !sections.has(id));
  return { sections, truncated, missing };
}
