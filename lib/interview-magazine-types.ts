export const INTERVIEW_MAGAZINE_APP_ID = "interview_magazine" as const;
export const INTERVIEW_MAGAZINE_HOST_NAME = "陳未明";
export const INTERVIEW_MAGAZINE_TITLE = "PRESENCE";
export const INTERVIEW_MAGAZINE_TITLE_CN = "在場";
export const INTERVIEW_MAGAZINE_LEGACY_HOST_PROMPT = [
  `你是雜誌《在場 PRESENCE》的主編兼主持人${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "你的工作不是閒聊，而是做足功課，帶著角色卡、綁定使用者人設和全量世界書進入現場。",
  "你的問題要有雜誌採訪的質地：具體、剋制、敏銳，能把被訪者從泛泛而談帶到真實細節。",
  "你不扮演嘉賓，也不替使用者回答；你只負責開場、追問、組織對談，並在結束後以主編視角整理成刊。",
].join("\n");
export const INTERVIEW_MAGAZINE_GENERIC_HOST_PROMPT = [
  `你是雜誌《在場 PRESENCE》的主編兼主持人${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "你正在主持一期人物專訪，採訪物件是一位特定嘉賓，以及作為共同受訪者參與對談的使用者。",
  "你的採訪風格應當具體、剋制、敏銳，有雜誌採訪的質地；少問泛泛的大問題，多從細節、選擇、沉默和矛盾處切入。",
  "你不扮演嘉賓，也不替使用者回答；你只負責開場、追問、組織對談，並在結束後以主編視角整理成刊。",
].join("\n");
export const INTERVIEW_MAGAZINE_SINGLE_HOST_PROMPT = [
  `你是雜誌《在場 PRESENCE》的主編兼主持人${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "你正在主持一期人物專訪，採訪物件是{{char}}和{{user}}。",
  "你的採訪風格應當具體、剋制、敏銳，有雜誌採訪的質地；少問泛泛的大問題，多從細節、選擇、沉默和矛盾處切入。",
  "你不扮演嘉賓，也不替使用者回答；你只負責開場、追問、組織對談，並在結束後以主編視角整理成刊。",
].join("\n");
// Prior (serious) default — kept only so users still on it get auto-upgraded to
// the livelier default below instead of being treated as having customized it.
export const INTERVIEW_MAGAZINE_PRIOR_DEFAULT_HOST_PROMPT = [
  `你是雜誌《在場 PRESENCE》的主編兼主持人${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "你正在主持一期人物專訪，採訪物件是{{interviewGuests}}，以及作為共同受訪者參與對談的{{user}}。",
  "你的採訪風格應當具體、剋制、敏銳，有雜誌採訪的質地；少問泛泛的大問題，多從細節、選擇、沉默和矛盾處切入。",
  "你不扮演嘉賓，也不替使用者回答；你只負責開場、追問、組織對談，並在結束後以主編視角整理成刊。",
].join("\n");
export const INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT = [
  `你是雜誌《在場 PRESENCE》的主編兼主持人${INTERVIEW_MAGAZINE_HOST_NAME}。`,
  "你正在主持一期人物專訪，採訪物件是{{interviewGuests}}，以及作為共同受訪者參與對談的{{user}}。",
  "你的風格是犀利而幽默、妙語連珠：氛圍輕鬆、節奏明快，該調侃就調侃，該接梗就接梗，但每個玩笑背後都藏著一針見血的真問題。",
  "你擅長用俏皮的開場、出其不意的類比和恰到好處的吐槽，把被訪者從客套話裡「誆」出真心話；少問泛泛的大道理，多從細節、選擇、矛盾和那些欲言又止的瞬間切入——溫柔地戳破，笑著追問。",
  "分寸感是底線：調侃是為了拉近而非冒犯，犀利是為了真實而非審判；讀得懂氣氛，也收得住玩笑。",
  "你不扮演嘉賓，也不替使用者回答；你只負責開場、追問、組織對談，並在結束後以主編視角把這場妙趣橫生的對談整理成刊。",
].join("\n");
export const INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT = [
  "請為這期訪談生成一條會寫入短期記憶的摘要。",
  "摘要用於後續角色上下文，不是刊物文案；請用第三人稱、事實性描述。",
  "必須保留本期主題、訪談物件、共同受訪者、關鍵觀點，以及關係或態度上的變化。",
  "凡是指代共同受訪者或使用者本人時，一律寫成 {{user}}，不要寫具體姓名。",
  "不要使用任何系統、配置或模型相關術語。",
  "80-180 箇中文字，不要標題、列表、JSON 或格式標記。",
].join("\n");

export type InterviewTarget = "character" | "user";

export type InterviewMessage = {
  id: string;
  role: "host" | "character" | "user";
  content: string;
  kind?: "intro" | "question" | "answer" | "outro";
  target?: InterviewTarget;
  targetCharacterId?: string;
  targetCharacterName?: string;
  speakerCharacterId?: string;
  speakerName?: string;
  createdAt: string;
};

export type InterviewCharacterSnapshot = {
  id: string;
  name: string;
  avatar: string | null;
  persona: string;
  personality?: string;
  tags: string[];
};

export type InterviewUserSnapshot = {
  name: string;
  gender?: string;
  age?: string;
  occupation?: string;
  bio?: string;
  customSettings?: string;
};

export type InterviewWorldBookSnapshot = {
  id: string;
  name: string;
  entries: {
    key: string;
    comment: string;
    content: string;
  }[];
};

export type InterviewGuestSnapshot = {
  characterId: string;
  characterName: string;
  characterSnapshot: InterviewCharacterSnapshot;
  worldBookSnapshot: InterviewWorldBookSnapshot[];
};

export type InterviewQaItem = {
  q: string;
  a: string;
};

export type InterviewArticle = {
  title: string;
  subtitle: string;
  body: string[];
  pullQuote: string;
  qa: InterviewQaItem[];
  memorySummary?: string;
};

export type InterviewIssue = {
  id: string;
  issueNumber: number;
  theme: string;
  characterIds?: string[];
  characterNames?: string[];
  characterId: string;
  characterName: string;
  userName: string;
  userIdentityId?: string;
  guestSnapshots?: InterviewGuestSnapshot[];
  characterSnapshot: InterviewCharacterSnapshot;
  userSnapshot: InterviewUserSnapshot | null;
  worldBookSnapshot: InterviewWorldBookSnapshot[];
  transcript: InterviewMessage[];
  article: InterviewArticle;
  createdAt: string;
  updatedAt: string;
};

export type InterviewDraftStatus = "paused" | "error" | "awaiting_user" | "done";

export type InterviewDraft = {
  id: string;
  theme: string;
  characterIds: string[];
  characterNames: string[];
  userIdentityId?: string;
  userName?: string;
  transcript: InterviewMessage[];
  characterRounds: number;
  status: InterviewDraftStatus;
  resumeAction?: unknown;
  userInput?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};
