"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Check,
  Menu,
  Pause,
  PencilLine,
  Plus,
  Radio,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import type { UserIdentity } from "@/components/settings/user-identity";
import {
  composeInterviewArticle,
  formatInterviewTranscript,
  generateCharacterInterviewAnswer,
  generateHostOpening,
  generateHostQuestion,
  makeInterviewMessage,
} from "@/lib/interview-magazine-engine";
import {
  deleteInterviewDraft,
  deleteInterviewIssue,
  getNextInterviewIssueNumber,
  loadInterviewDrafts,
  loadInterviewHostPrompt,
  loadInterviewIssues,
  loadInterviewMemoryPrompt,
  saveInterviewDraft,
  saveInterviewHostPrompt,
  saveInterviewIssue,
  saveInterviewMemoryPrompt,
} from "@/lib/interview-magazine-storage";
import {
  deleteInterviewMagazineProjectionEventForIssue,
  recordInterviewMagazineProjectionEvent,
} from "@/lib/interview-magazine-memory";
import {
  INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT,
  INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT,
  INTERVIEW_MAGAZINE_HOST_NAME,
  INTERVIEW_MAGAZINE_TITLE,
  INTERVIEW_MAGAZINE_TITLE_CN,
  type InterviewDraft,
  type InterviewDraftStatus,
  type InterviewIssue,
  type InterviewMessage,
} from "@/lib/interview-magazine-types";
import { incrementEventCounter } from "@/lib/memory-storage";
import { maybeRunSummarization } from "@/lib/memory-summarizer";
import { loadUserIdentities, resolveUserIdentity } from "@/lib/settings-storage";
import { APP_PLAIN_DESCRIPTIONS } from "@/lib/desktop-config";

type Props = {
  onClose: () => void;
};

type Screen = "home" | "setup" | "interview" | "generating" | "article";
type InterviewPhase = "opening" | "host" | "character" | "user" | "paused" | "done" | "error";
type InterviewResumeAction =
  | { type: "opening"; theme: string }
  | { type: "awaitUser" }
  | { type: "finish"; baseMessages: InterviewMessage[] }
  | {
      type: "character";
      question: string;
      baseMessages: InterviewMessage[];
      round: number;
      answeringCharacterId: string;
      lastUserAnswer?: string;
      currentTheme: string;
    }
  | { type: "hostToUser"; baseMessages: InterviewMessage[]; currentTheme: string }
  | {
      type: "hostToCharacter";
      baseMessages: InterviewMessage[];
      lastUserAnswer: string;
      fallbackTargetCharacterId: string;
      nextRound: number;
      currentTheme: string;
    };

const THEME_CHIPS = ["關係的暗面", "一次漫長的告別", "未完成的願望", "被誤解的瞬間", "選擇的代價", "夜裡真實的自己"];
const CHINESE_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

function formatChineseOrdinalNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return String(value);
  if (value < 10) return CHINESE_DIGITS[value];
  if (value < 20) return `十${value % 10 === 0 ? "" : CHINESE_DIGITS[value % 10]}`;
  if (value < 100) {
    const tens = Math.floor(value / 10);
    const ones = value % 10;
    return `${CHINESE_DIGITS[tens]}十${ones === 0 ? "" : CHINESE_DIGITS[ones]}`;
  }
  if (value < 1000) {
    const hundreds = Math.floor(value / 100);
    const rest = value % 100;
    return `${CHINESE_DIGITS[hundreds]}百${rest === 0 ? "" : formatChineseOrdinalNumber(rest)}`;
  }
  return String(value);
}

function resolveSuggestedIdentityId(characterIds: string[], identities: UserIdentity[]): string {
  if (identities.length === 0) return "";
  const resolved = characterIds
    .map((id) => resolveUserIdentity(id, "interview_magazine"))
    .filter(Boolean) as UserIdentity[];
  const uniqueIds = new Set(resolved.map((identity) => identity.id));
  if (resolved.length > 0 && uniqueIds.size === 1) return resolved[0].id;
  return identities[0]?.id ?? "";
}

function hasMixedIdentityBindings(characterIds: string[]): boolean {
  const resolved = characterIds
    .map((id) => resolveUserIdentity(id, "interview_magazine")?.id)
    .filter(Boolean);
  return new Set(resolved).size > 1;
}

function getMaxCharacterTurns(count: number): number {
  return Math.min(6, Math.max(3, count * 2));
}

function getIssueGuestNames(issue: InterviewIssue): string[] {
  if (issue.characterNames && issue.characterNames.length > 0) return issue.characterNames;
  if (issue.guestSnapshots && issue.guestSnapshots.length > 0) {
    return issue.guestSnapshots.map((guest) => guest.characterName);
  }
  return [issue.characterName].filter(Boolean);
}

function getIssueParticipantText(issue: InterviewIssue): string {
  return `${getIssueGuestNames(issue).join("、")} · ${issue.userName || "共同受訪者"}`;
}

function getDraftParticipantText(draft: InterviewDraft): string {
  const names = draft.characterNames.length > 0 ? draft.characterNames : draft.characterIds;
  return `${names.join("、") || "嘉賓"}${draft.userName ? ` · ${draft.userName}` : ""}`;
}

function getDraftStatusText(status: InterviewDraftStatus): string {
  if (status === "error") return "錄製中斷";
  if (status === "awaiting_user") return "等待回應";
  if (status === "done") return "待成刊";
  return "已暫停";
}

function getIssueCharacterNameMap(issue: InterviewIssue): Record<string, string> {
  if (issue.guestSnapshots && issue.guestSnapshots.length > 0) {
    return Object.fromEntries(issue.guestSnapshots.map((guest) => [guest.characterId, guest.characterName]));
  }
  return issue.characterId ? { [issue.characterId]: issue.characterName } : {};
}

function SmallCaps({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`interview-small-caps ${className}`}>{children}</span>;
}

export function InterviewMagazineApp({ onClose }: Props) {
  const [screen, setScreen] = useState<Screen>("home");
  const [issues, setIssues] = useState<InterviewIssue[]>([]);
  const [drafts, setDrafts] = useState<InterviewDraft[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [userIdentities, setUserIdentities] = useState<UserIdentity[]>([]);
  const [activeIssue, setActiveIssue] = useState<InterviewIssue | null>(null);
  const [theme, setTheme] = useState("");
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
  const [userIdentityId, setUserIdentityId] = useState("");
  const [messages, setMessages] = useState<InterviewMessage[]>([]);
  const [phase, setPhase] = useState<InterviewPhase>("opening");
  const [pendingLabel, setPendingLabel] = useState("");
  const [userInput, setUserInput] = useState("");
  const [error, setError] = useState("");
  const [resumeAction, setResumeAction] = useState<InterviewResumeAction | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [characterRounds, setCharacterRounds] = useState(0);
  const [hostPrompt, setHostPrompt] = useState(INTERVIEW_MAGAZINE_DEFAULT_HOST_PROMPT);
  const [memoryPrompt, setMemoryPrompt] = useState(INTERVIEW_MAGAZINE_DEFAULT_MEMORY_PROMPT);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const composeRunRef = useRef(0);
  const resumeActionRef = useRef<InterviewResumeAction | null>(null);
  const interviewRunRef = useRef(0);

  useEffect(() => {
    setIssues(loadInterviewIssues());
    setDrafts(loadInterviewDrafts());
    setHostPrompt(loadInterviewHostPrompt());
    setMemoryPrompt(loadInterviewMemoryPrompt());
    const loadedCharacters = loadCharacters();
    const loadedIdentities = loadUserIdentities();
    setCharacters(loadedCharacters);
    setUserIdentities(loadedIdentities);
    const firstCharacterId = loadedCharacters[0]?.id ?? "";
    setSelectedCharacterIds(firstCharacterId ? [firstCharacterId] : []);
    setUserIdentityId(resolveSuggestedIdentityId(firstCharacterId ? [firstCharacterId] : [], loadedIdentities));
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, phase]);

  useEffect(() => {
    if (userIdentities.length === 0) return;
    if (userIdentityId && userIdentities.some((identity) => identity.id === userIdentityId)) return;
    setUserIdentityId(resolveSuggestedIdentityId(selectedCharacterIds, userIdentities));
  }, [selectedCharacterIds, userIdentities, userIdentityId]);

  const activeCharacters = useMemo(
    () => selectedCharacterIds
      .map((id) => characters.find((character) => character.id === id))
      .filter(Boolean) as Character[],
    [characters, selectedCharacterIds],
  );

  const activeCharacter = activeCharacters[0] ?? null;
  const maxCharacterTurns = getMaxCharacterTurns(selectedCharacterIds.length);

  const resetDraft = () => {
    setTheme("");
    setMessages([]);
    setPhase("opening");
    setPendingLabel("");
    setUserInput("");
    setError("");
    setResumeAction(null);
    setActiveDraftId(null);
    resumeActionRef.current = null;
    setCharacterRounds(0);
  };

  const armResumeAction = (action: InterviewResumeAction) => {
    resumeActionRef.current = action;
    setResumeAction(action);
    setError("");
  };

  const clearResumeAction = () => {
    resumeActionRef.current = null;
    setResumeAction(null);
  };

  const pauseInterview = () => {
    if (!resumeActionRef.current) return;
    stopInterviewRun();
    setError("");
    setPendingLabel("");
    setPhase("paused");
    persistCurrentDraft("paused");
  };

  const startInterviewRun = () => {
    const runId = interviewRunRef.current + 1;
    interviewRunRef.current = runId;
    return runId;
  };

  const stopInterviewRun = () => {
    interviewRunRef.current += 1;
  };

  const isInterviewRunCurrent = (runId: number) => interviewRunRef.current === runId;

  const resolveDraftStatus = (): InterviewDraftStatus => {
    if (phase === "error") return "error";
    if (phase === "user") return "awaiting_user";
    if (phase === "done") return "done";
    return "paused";
  };

  const createCurrentDraft = (status = resolveDraftStatus()): InterviewDraft | null => {
    const trimmedTheme = theme.trim();
    if (!trimmedTheme || selectedCharacterIds.length === 0) return null;
    const previousDraft = activeDraftId ? drafts.find((draft) => draft.id === activeDraftId) : null;
    const now = new Date().toISOString();
    const action = status === "awaiting_user"
      ? { type: "awaitUser" as const }
      : status === "done"
        ? undefined
        : resumeActionRef.current ?? undefined;
    return {
      id: activeDraftId || `interview_draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      theme: trimmedTheme,
      characterIds: selectedCharacterIds,
      characterNames: activeCharacters.map((character) => character.name),
      userIdentityId,
      userName: userIdentities.find((identity) => identity.id === userIdentityId)?.name,
      transcript: messages,
      characterRounds,
      status,
      resumeAction: action,
      userInput,
      error,
      createdAt: previousDraft?.createdAt || now,
      updatedAt: now,
    };
  };

  const persistCurrentDraft = (status = resolveDraftStatus()) => {
    const draft = createCurrentDraft(status);
    if (!draft) return null;
    setDrafts(saveInterviewDraft(draft));
    setActiveDraftId(draft.id);
    return draft;
  };

  const inferDraftResumeAction = (draft: InterviewDraft): InterviewResumeAction | null => {
    const action = draft.resumeAction as InterviewResumeAction | null | undefined;
    if (action) return action;
    if (draft.status === "awaiting_user") return { type: "awaitUser" };
    if (draft.status === "done") return null;
    if (draft.transcript.length === 0) return { type: "opening", theme: draft.theme };
    return { type: "awaitUser" };
  };

  const openDraft = (draft: InterviewDraft) => {
    stopInterviewRun();
    startInterviewRun();
    const action = inferDraftResumeAction(draft);
    setActiveDraftId(draft.id);
    setTheme(draft.theme);
    setSelectedCharacterIds(draft.characterIds);
    setUserIdentityId(draft.userIdentityId || resolveSuggestedIdentityId(draft.characterIds, userIdentities));
    setMessages(draft.transcript);
    setCharacterRounds(draft.characterRounds);
    setUserInput(draft.userInput || "");
    setError(draft.error || "");
    resumeActionRef.current = action;
    setResumeAction(action);
    setPendingLabel("");
    setPhase(
      draft.status === "awaiting_user"
        ? "user"
        : draft.status === "done"
          ? "done"
          : draft.status === "error"
            ? "error"
            : "paused",
    );
    setScreen("interview");
  };

  const exitInterviewToHome = () => {
    persistCurrentDraft(resolveDraftStatus());
    stopInterviewRun();
    resetDraft();
    setScreen("home");
  };

  const toggleCharacter = (id: string) => {
    setSelectedCharacterIds((previous) => {
      const next = previous.includes(id)
        ? previous.filter((characterId) => characterId !== id)
        : [...previous, id];
      if (next.length > 0 && !userIdentityId) {
        setUserIdentityId(resolveSuggestedIdentityId(next, userIdentities));
      }
      return next;
    });
  };

  const getNextCharacterId = (currentCharacterId?: string): string => {
    if (selectedCharacterIds.length === 0) return "";
    const currentIndex = currentCharacterId ? selectedCharacterIds.indexOf(currentCharacterId) : -1;
    return selectedCharacterIds[(currentIndex + 1 + selectedCharacterIds.length) % selectedCharacterIds.length];
  };

  const startInterview = async () => {
    const trimmedTheme = theme.trim();
    if (!trimmedTheme || selectedCharacterIds.length === 0) return;
    resetDraft();
    const runId = startInterviewRun();
    setTheme(trimmedTheme);
    setScreen("interview");
    setPhase("opening");
    setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
    armResumeAction({ type: "opening", theme: trimmedTheme });

    try {
      const opening = await generateHostOpening(trimmedTheme, selectedCharacterIds, userIdentityId);
      if (!isInterviewRunCurrent(runId)) return;
      const initialMessages = [
        makeInterviewMessage("host", opening.intro, { kind: "intro" }),
        makeInterviewMessage("host", opening.question, {
          kind: "question",
          target: "character",
          targetCharacterId: opening.targetCharacterId,
          targetCharacterName: opening.targetCharacterName,
        }),
      ];
      setMessages(initialMessages);
      await runCharacterAnswer(opening.question, initialMessages, 1, opening.targetCharacterId, undefined, trimmedTheme, runId);
    } catch (err) {
      if (!isInterviewRunCurrent(runId)) return;
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
    } finally {
      if (isInterviewRunCurrent(runId)) setPendingLabel("");
    }
  };

  const runCharacterAnswer = async (
    question: string,
    baseMessages: InterviewMessage[],
    round: number,
    answeringCharacterId: string,
    lastUserAnswer?: string,
    currentTheme?: string,
    runId = interviewRunRef.current,
  ) => {
    const activeTheme = currentTheme ?? theme;
    const answeringCharacter = characters.find((character) => character.id === answeringCharacterId) ?? activeCharacter;
    setPhase("character");
    setPendingLabel(answeringCharacter?.name || "嘉賓");
    armResumeAction({
      type: "character",
      question,
      baseMessages,
      round,
      answeringCharacterId,
      lastUserAnswer,
      currentTheme: activeTheme,
    });
    const answer = await generateCharacterInterviewAnswer({
      theme: activeTheme,
      characterIds: selectedCharacterIds,
      characterId: answeringCharacterId,
      userIdentityId,
      question,
      transcript: baseMessages,
      round,
      lastUserAnswer,
      // @ts-ignore - legacy signature missing phase
      phase: "嘉賓回答",
    });
    if (!isInterviewRunCurrent(runId)) return;
    const withAnswer = [...baseMessages, makeInterviewMessage("character", answer, {
      kind: "answer",
      speakerCharacterId: answeringCharacterId,
      speakerName: answeringCharacter?.name || "嘉賓",
    })];
    setMessages(withAnswer);
    setCharacterRounds(round);

    if (round >= maxCharacterTurns) {
      const thanksLabel = selectedCharacterIds.length > 1 ? "各位" : "兩位";
      setMessages([...withAnswer, makeInterviewMessage("host", `感謝${thanksLabel}。本期訪談到這裡告一段落。`, { kind: "outro" })]);
      setPhase("done");
      setPendingLabel("");
      clearResumeAction();
      return;
    }

    setPhase("host");
    setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
    armResumeAction({ type: "hostToUser", baseMessages: withAnswer, currentTheme: activeTheme });
    const nextQuestion = await generateHostQuestion({
      theme: activeTheme,
      characterIds: selectedCharacterIds,
      userIdentityId,
      transcript: withAnswer,
      target: "user",
      phase: "嘉賓剛剛回答完，主持人需要把問題轉向共同受訪者",
    });
    if (!isInterviewRunCurrent(runId)) return;
    setMessages([...withAnswer, makeInterviewMessage("host", nextQuestion.question, { kind: "question", target: "user" })]);
    setPhase("user");
    setPendingLabel("");
    clearResumeAction();
  };

  const submitUserAnswer = async () => {
    const answer = userInput.trim();
    if (!answer || phase !== "user") return;
    setUserInput("");
    const runId = interviewRunRef.current;
    const withUserAnswer = [...messages, makeInterviewMessage("user", answer, { kind: "answer" })];
    setMessages(withUserAnswer);
    setPhase("host");
    setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
    const latestSpeakerId = [...withUserAnswer].reverse().find((message) => message.role === "character")?.speakerCharacterId;
    const fallbackTargetCharacterId = getNextCharacterId(latestSpeakerId);
    armResumeAction({
      type: "hostToCharacter",
      baseMessages: withUserAnswer,
      lastUserAnswer: answer,
      fallbackTargetCharacterId,
      nextRound: characterRounds + 1,
      currentTheme: theme,
    });

    try {
      const nextQuestion = await generateHostQuestion({
        theme,
        characterIds: selectedCharacterIds,
        userIdentityId,
        transcript: withUserAnswer,
        target: "character",
        phase: "使用者剛剛回答完，主持人需要把問題拋回嘉賓",
        fallbackTargetCharacterId,
      });
      if (!isInterviewRunCurrent(runId)) return;
      const targetCharacterId = nextQuestion.targetCharacterId || fallbackTargetCharacterId;
      const targetCharacterName = nextQuestion.targetCharacterName
        || characters.find((character) => character.id === targetCharacterId)?.name
        || "嘉賓";
      const withQuestion = [...withUserAnswer, makeInterviewMessage("host", nextQuestion.question, {
        kind: "question",
        target: "character",
        targetCharacterId,
        targetCharacterName,
      })];
      setMessages(withQuestion);
      await runCharacterAnswer(nextQuestion.question, withQuestion, characterRounds + 1, targetCharacterId, answer, theme, runId);
    } catch (err) {
      if (!isInterviewRunCurrent(runId)) return;
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
      setPendingLabel("");
    }
  };

  const continueInterview = async () => {
    const action = resumeActionRef.current;
    if (!action) return;

    const runId = startInterviewRun();
    setError("");
    setScreen("interview");

    try {
      if (action.type === "finish") {
        const thanksLabel = selectedCharacterIds.length > 1 ? "各位" : "兩位";
        setMessages([...action.baseMessages, makeInterviewMessage("host", `感謝${thanksLabel}。本期訪談到這裡告一段落。`, { kind: "outro" })]);
        setPhase("done");
        setPendingLabel("");
        clearResumeAction();
        return;
      }

      if (action.type === "awaitUser") {
        setPhase("user");
        setPendingLabel("");
        clearResumeAction();
        return;
      }

      if (action.type === "opening") {
        setTheme(action.theme);
        setPhase("opening");
        setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
        armResumeAction(action);
        const opening = await generateHostOpening(action.theme, selectedCharacterIds, userIdentityId);
        const initialMessages = [
          makeInterviewMessage("host", opening.intro, { kind: "intro" }),
          makeInterviewMessage("host", opening.question, {
            kind: "question",
            target: "character",
            targetCharacterId: opening.targetCharacterId,
            targetCharacterName: opening.targetCharacterName,
          }),
        ];
        if (!isInterviewRunCurrent(runId)) return;
        setMessages(initialMessages);
        await runCharacterAnswer(opening.question, initialMessages, 1, opening.targetCharacterId, undefined, action.theme, runId);
        return;
      }

      if (action.type === "character") {
        await runCharacterAnswer(
          action.question,
          action.baseMessages,
          action.round,
          action.answeringCharacterId,
          action.lastUserAnswer,
          action.currentTheme,
          runId,
        );
        return;
      }

      if (action.type === "hostToUser") {
        setPhase("host");
        setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
        armResumeAction(action);
        const nextQuestion = await generateHostQuestion({
          theme: action.currentTheme,
          characterIds: selectedCharacterIds,
          userIdentityId,
          transcript: action.baseMessages,
          target: "user",
          phase: "嘉賓剛剛回答完，主持人需要把問題轉向共同受訪者",
        });
        if (!isInterviewRunCurrent(runId)) return;
        setMessages([...action.baseMessages, makeInterviewMessage("host", nextQuestion.question, { kind: "question", target: "user" })]);
        setPhase("user");
        setPendingLabel("");
        clearResumeAction();
        return;
      }

      setPhase("host");
      setPendingLabel(`主持人 ${INTERVIEW_MAGAZINE_HOST_NAME}`);
      armResumeAction(action);
      const nextQuestion = await generateHostQuestion({
        theme: action.currentTheme,
        characterIds: selectedCharacterIds,
        userIdentityId,
        transcript: action.baseMessages,
        target: "character",
        phase: "使用者剛剛回答完，主持人需要把問題拋回嘉賓",
        fallbackTargetCharacterId: action.fallbackTargetCharacterId,
      });
      if (!isInterviewRunCurrent(runId)) return;
      const targetCharacterId = nextQuestion.targetCharacterId || action.fallbackTargetCharacterId;
      const targetCharacterName = nextQuestion.targetCharacterName
        || characters.find((character) => character.id === targetCharacterId)?.name
        || "嘉賓";
      const withQuestion = [...action.baseMessages, makeInterviewMessage("host", nextQuestion.question, {
        kind: "question",
        target: "character",
        targetCharacterId,
        targetCharacterName,
      })];
      setMessages(withQuestion);
      await runCharacterAnswer(nextQuestion.question, withQuestion, action.nextRound, targetCharacterId, action.lastUserAnswer, action.currentTheme, runId);
    } catch (err) {
      if (!isInterviewRunCurrent(runId)) return;
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
      setPendingLabel("");
    }
  };

  const composeArticle = async () => {
    if (selectedCharacterIds.length === 0 || messages.length === 0) return;
    const composeRunId = composeRunRef.current + 1;
    composeRunRef.current = composeRunId;
    setScreen("generating");
    setError("");
    try {
      const issueNumber = getNextInterviewIssueNumber();
      const result = await composeInterviewArticle({
        theme,
        characterIds: selectedCharacterIds,
        userIdentityId,
        transcript: messages,
        issueNumber,
      });
      if (composeRunRef.current !== composeRunId) return;
      const now = new Date().toISOString();
      const issue: InterviewIssue = {
        id: `issue_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        issueNumber,
        theme,
        characterIds: result.context.guests.map((guest) => guest.character.id),
        characterNames: result.context.guestNames,
        characterId: result.context.character.id,
        characterName: result.context.guestListText,
        userName: result.context.userName,
        userIdentityId,
        guestSnapshots: result.context.guestSnapshots,
        characterSnapshot: result.context.characterSnapshot,
        userSnapshot: result.context.userSnapshot,
        worldBookSnapshot: result.context.worldBookSnapshot,
        transcript: messages,
        article: result.article,
        createdAt: now,
        updatedAt: now,
      };
      const savedIssues = saveInterviewIssue(issue);
      // 只把模型實際寫出的記憶摘要記下來；沒有就不寫記憶。
      const memorySummary = issue.article.memorySummary?.trim();
      if (memorySummary) {
        recordInterviewMagazineProjectionEvent({
          issueId: issue.id,
          issueNumber,
          title: issue.article.title,
          theme,
          characterIds: issue.characterIds || [issue.characterId],
          characterNames: issue.characterNames || [issue.characterName],
          userName: issue.userName,
          summary: memorySummary,
          timestamp: now,
        });
        for (const guest of result.context.guests) {
          incrementEventCounter(guest.character.id);
          maybeRunSummarization(guest.character.id, guest.character.name).catch((summarizeError) => {
            console.warn("[InterviewMagazine] Summarization check failed:", summarizeError);
          });
        }
      }
      setIssues(savedIssues);
      if (activeDraftId) {
        setDrafts(deleteInterviewDraft(activeDraftId));
        setActiveDraftId(null);
      }
      clearResumeAction();
      setActiveIssue(issue);
      setScreen("article");
    } catch (err) {
      if (composeRunRef.current !== composeRunId) return;
      setError(err instanceof Error ? err.message : String(err));
      setScreen("interview");
      setPhase("error");
    }
  };

  const cancelGenerating = () => {
    composeRunRef.current += 1;
    setScreen("interview");
  };

  const removeIssue = (issueId: string) => {
    deleteInterviewMagazineProjectionEventForIssue(issueId);
    setIssues(deleteInterviewIssue(issueId));
    if (activeIssue?.id === issueId) {
      setActiveIssue(null);
      setScreen("home");
    }
  };

  const removeDraft = (draftId: string) => {
    setDrafts(deleteInterviewDraft(draftId));
    if (activeDraftId === draftId) {
      resetDraft();
      setScreen("home");
    }
  };

  return (
    <div className="interview-app" data-screen={screen}>
      <div className="interview-content">
        {screen === "setup" ? (
          <SetupScreen
            characters={characters}
            selectedCharacterIds={selectedCharacterIds}
            userIdentities={userIdentities}
            selectedUserIdentityId={userIdentityId}
            theme={theme}
            hostPrompt={hostPrompt}
            memoryPrompt={memoryPrompt}
            onThemeChange={setTheme}
            onCharacterToggle={toggleCharacter}
            onUserIdentityChange={setUserIdentityId}
            onHostPromptSave={(nextPrompt) => setHostPrompt(saveInterviewHostPrompt(nextPrompt))}
            onMemoryPromptSave={(nextPrompt) => setMemoryPrompt(saveInterviewMemoryPrompt(nextPrompt))}
            onBack={() => setScreen("home")}
            onStart={startInterview}
          />
        ) : screen === "interview" ? (
          <InterviewScreen
            theme={theme}
            characters={activeCharacters}
            messages={messages}
            phase={phase}
            pendingLabel={pendingLabel}
            userInput={userInput}
            error={error}
            canContinue={Boolean(resumeAction)}
            canWrap={messages.some((message) => message.role === "character")}
            maxCharacterTurns={maxCharacterTurns}
            scrollRef={scrollRef}
            onUserInputChange={setUserInput}
            onSubmitUserAnswer={submitUserAnswer}
            onContinue={continueInterview}
            onPause={pauseInterview}
            onWrap={composeArticle}
            onAbort={exitInterviewToHome}
          />
        ) : screen === "generating" ? (
          <GeneratingScreen onBack={cancelGenerating} />
        ) : screen === "article" && activeIssue ? (
          <ArticleScreen
            issue={activeIssue}
            onBack={() => {
              setActiveIssue(null);
              resetDraft();
              setScreen("home");
            }}
          />
        ) : (
          <HomeScreen
            issues={issues}
            drafts={drafts}
            onClose={onClose}
            onNewIssue={() => setScreen("setup")}
            onOpenDraft={openDraft}
            onOpenIssue={(issue) => {
              setActiveIssue(issue);
              setScreen("article");
            }}
            onDeleteDraft={removeDraft}
            onDeleteIssue={removeIssue}
          />
        )}
      </div>
    </div>
  );
}

function IssuePortrait({ issue }: { issue: InterviewIssue }) {
  const photo = issue.guestSnapshots?.[0]?.characterSnapshot?.avatar || issue.characterSnapshot?.avatar;
  return photo ? (
    <img src={photo} alt="" className="interview-portrait" />
  ) : (
    <span className="interview-portrait" aria-hidden="true">{String(issue.issueNumber).padStart(2, "0")}</span>
  );
}

function IssueCover({ issue }: { issue: InterviewIssue }) {
  return (
    <>
      <IssuePortrait issue={issue} />
      <div className="interview-byline">
        <SmallCaps>NO.{String(issue.issueNumber).padStart(2, "0")}</SmallCaps>
        <span className="interview-divider">/</span>
        <SmallCaps>{issue.theme}</SmallCaps>
      </div>
      <h2>{issue.article.title}</h2>
      <p className="interview-deck">{issue.article.subtitle}</p>
      <div className="interview-credits">
        <span>GUESTS: {getIssueParticipantText(issue)}</span>
        <ChevronRight size={14} />
      </div>
    </>
  );
}

function HomeScreen({
  issues,
  drafts,
  onClose,
  onNewIssue,
  onOpenDraft,
  onOpenIssue,
  onDeleteDraft,
  onDeleteIssue,
}: {
  issues: InterviewIssue[];
  drafts: InterviewDraft[];
  onClose: () => void;
  onNewIssue: () => void;
  onOpenDraft: (draft: InterviewDraft) => void;
  onOpenIssue: (issue: InterviewIssue) => void;
  onDeleteDraft: (draftId: string) => void;
  onDeleteIssue: (issueId: string) => void;
}) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [pendingDeleteDraft, setPendingDeleteDraft] = useState<InterviewDraft | null>(null);
  const [pendingDeleteIssue, setPendingDeleteIssue] = useState<InterviewIssue | null>(null);
  const current = issues[0];
  const nextIssueNumber = useMemo(
    () => issues.reduce((largest, issue) => Math.max(largest, issue.issueNumber || 0), 0) + 1,
    [issues],
  );

  return (
    <>
      <header className="interview-header">
        <button className="interview-icon-btn" onClick={onClose} aria-label="返回桌面">
          <ChevronLeft size={20} />
        </button>
        <SmallCaps className="tracking-widest">在場｜{APP_PLAIN_DESCRIPTIONS.interview_magazine}</SmallCaps>
        <button className="interview-icon-btn" onClick={() => setArchiveOpen(true)} aria-label="檢視往期">
          <Menu size={20} />
        </button>
      </header>

      <main className="interview-scroll interview-contents px-6 pb-32">
        <section className="interview-masthead fade-in">
          <h1 className="font-display">PRESENCE</h1>
          <p className="font-cn">在場 · 人物特寫</p>
          <SmallCaps>ISSUE NO.{String(current?.issueNumber ?? nextIssueNumber).padStart(2, "0")}</SmallCaps>
        </section>

        {current ? (
          <article className="interview-cover relative">
            <button className="w-full text-left" onClick={() => onOpenIssue(current)}>
              <IssueCover issue={current} />
            </button>
            <button className="interview-remove" aria-label="刪除這期刊物" onClick={() => setPendingDeleteIssue(current)}>
              <Trash2 size={16} />
            </button>
          </article>
        ) : (
          <button type="button" className="interview-archive-empty w-full" onClick={onNewIssue}>
            <span className="interview-portrait" aria-hidden="true">01</span>
            <h2>第一期還在等他</h2>
            <p className="interview-deck">還沒有第一期專訪，點右下角 ＋ 開始。</p>
          </button>
        )}

        {drafts.length > 0 && (
          <section className="interview-column fade-in" style={{ animationDelay: '0.05s' }}>
            <div className="interview-column-label">
              <SmallCaps className="interview-muted">UNFINISHED // 未完成錄製</SmallCaps>
              <span className="interview-muted text-xs font-serif">{drafts.length} 條</span>
            </div>
            <div className="flex flex-col gap-4">
              {drafts.map((draft) => (
                <article key={draft.id} className="interview-glass-panel interview-glass-panel-hover interview-draft relative">
                  <button type="button" className="w-full text-left" onClick={() => onOpenDraft(draft)}>
                    <div className="interview-byline">
                      <SmallCaps className="interview-record-state">{getDraftStatusText(draft.status)}</SmallCaps>
                      <span className="interview-divider">|</span>
                      <SmallCaps className="interview-muted">{new Date(draft.updatedAt).toLocaleDateString("zh-CN")}</SmallCaps>
                    </div>
                    <h2 className="font-display font-medium">
                      {draft.theme}
                    </h2>
                    <p className="interview-deck">
                      {draft.status === "error" ? (draft.error || "API 返回錯誤，等待繼續錄製。") : "錄製已儲存，可從目前位置繼續。"}
                    </p>
                    <div className="interview-credits">
                      <span className="interview-muted text-xs">GUESTS: {getDraftParticipantText(draft)}</span>
                      <span className="interview-rounds">錄製 {draft.characterRounds} / {getMaxCharacterTurns(draft.characterIds.length)} 回</span>
                      <span className="interview-resume">
                        繼續 <ChevronRight size={14} />
                      </span>
                    </div>
                  </button>
                  <button
                    className="interview-remove"
                    onClick={(event) => {
                      event.stopPropagation();
                      setPendingDeleteDraft(draft);
                    }}
                    aria-label="刪除未完成錄製"
                  >
                    <Trash2 size={16} />
                  </button>
                </article>
              ))}
            </div>
          </section>
        )}

        {issues.length > 1 && (
          <section className="interview-column fade-in">
            <div className="interview-column-label">
              <SmallCaps>ARCHIVES // 往期專欄</SmallCaps>
              <span className="text-xs">{issues.length - 1} 期</span>
            </div>
            {issues.slice(1).map((issue) => (
              <article key={issue.id} className="interview-glass-panel interview-glass-panel-hover interview-edition relative">
                <button type="button" className="w-full text-left" onClick={() => onOpenIssue(issue)}>
                  <div className="interview-byline">
                    <SmallCaps className="interview-muted">NO.{String(issue.issueNumber).padStart(2, "0")}</SmallCaps>
                    <span className="interview-divider">|</span>
                    <SmallCaps className="interview-muted">{issue.theme}</SmallCaps>
                  </div>
                  <h2 className="font-display font-medium">
                    {issue.article.title}
                  </h2>
                  <p className="interview-deck">
                    {issue.article.subtitle}
                  </p>
                  <div className="interview-credits">
                    <span className="interview-muted text-xs">GUESTS: {getIssueParticipantText(issue)}</span>
                    <ChevronRight size={14} className="interview-muted" />
                  </div>
                </button>
                <button
                  className="interview-remove"
                  aria-label="刪除這期刊物"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPendingDeleteIssue(issue);
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </article>
            ))}
          </section>
        )}
      </main>

      <div className="absolute bottom-10 right-6 z-20">
        <button
          className="interview-new w-14 h-14 rounded-full flex items-center justify-center"
          onClick={onNewIssue}
          aria-label="新的一期"
        >
          <Plus size={24} strokeWidth={1.5} />
        </button>
      </div>

      {archiveOpen && (
        <>
          <div className="interview-modal-scrim" onClick={() => setArchiveOpen(false)} />
          <div className="interview-drawer">
            <header className="p-6 pb-4 border-b flex items-center justify-between">
              <div>
                <SmallCaps className="interview-muted">ARCHIVES</SmallCaps>
                <div className="font-medium mt-1">往期專訪</div>
              </div>
              <button type="button" className="interview-icon-btn" aria-label="關閉" onClick={() => setArchiveOpen(false)}>
                <X size={20} />
              </button>
            </header>
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              {issues.length === 0 ? <p className="interview-muted text-sm text-center py-10">還沒有往期專訪</p> : null}
              {issues.map((issue) => (
                <div key={issue.id} className="interview-glass-panel p-4 flex flex-col gap-2">
                  <button className="text-left w-full" onClick={() => { setArchiveOpen(false); onOpenIssue(issue); }}>
                    <SmallCaps className="interview-muted">NO.{String(issue.issueNumber).padStart(2, "0")} · {issue.theme}</SmallCaps>
                    <h3 className="font-display font-medium mt-1 mb-2">{issue.article.title}</h3>
                    <div className="interview-muted text-xs">GUESTS // {getIssueParticipantText(issue)}</div>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {pendingDeleteDraft && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-6">
          <div className="interview-modal-scrim" onClick={() => setPendingDeleteDraft(null)} />
          <div className="interview-glass-panel p-6 w-full max-w-sm relative z-50 fade-in">
            <SmallCaps className="mb-2">DELETE DRAFT</SmallCaps>
            <h2 className="text-xl font-medium mb-3">刪除未完成錄製？</h2>
            <p className="interview-muted text-sm mb-6 leading-relaxed">
              「{pendingDeleteDraft.theme}」的採訪草稿將被移除，已有實錄不會成刊。
            </p>
            <div className="flex gap-3 justify-end">
              <button className="min-h-[44px] px-4 py-2 rounded-full border text-sm" onClick={() => setPendingDeleteDraft(null)}>取消</button>
              <button className="min-h-[44px] px-4 py-2 rounded-full interview-danger border text-sm" onClick={() => { onDeleteDraft(pendingDeleteDraft.id); setPendingDeleteDraft(null); }}>刪除</button>
            </div>
          </div>
        </div>
      )}

      {pendingDeleteIssue && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-6">
          <div className="interview-modal-scrim" onClick={() => setPendingDeleteIssue(null)} />
          <div className="interview-glass-panel p-6 w-full max-w-sm relative z-50 fade-in">
            <SmallCaps className="mb-2">DELETE ISSUE</SmallCaps>
            <h2 className="text-xl font-medium mb-3">刪除這期刊物？</h2>
            <p className="interview-muted text-sm mb-6 leading-relaxed">
              《{pendingDeleteIssue.article.title}》將從往期中移除，刪除後無法恢復。
            </p>
            <div className="flex gap-3 justify-end">
              <button className="min-h-[44px] px-4 py-2 rounded-full border text-sm" onClick={() => setPendingDeleteIssue(null)}>取消</button>
              <button className="min-h-[44px] px-4 py-2 rounded-full interview-danger border text-sm" onClick={() => { onDeleteIssue(pendingDeleteIssue.id); setPendingDeleteIssue(null); }}>刪除</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function SetupScreen({
  characters,
  selectedCharacterIds,
  userIdentities,
  selectedUserIdentityId,
  theme,
  hostPrompt,
  memoryPrompt,
  onThemeChange,
  onCharacterToggle,
  onUserIdentityChange,
  onHostPromptSave,
  onMemoryPromptSave,
  onBack,
  onStart,
}: {
  characters: Character[];
  selectedCharacterIds: string[];
  userIdentities: UserIdentity[];
  selectedUserIdentityId: string;
  theme: string;
  hostPrompt: string;
  memoryPrompt: string;
  onThemeChange: (value: string) => void;
  onCharacterToggle: (value: string) => void;
  onUserIdentityChange: (value: string) => void;
  onHostPromptSave: (value: string) => void;
  onMemoryPromptSave: (value: string) => void;
  onBack: () => void;
  onStart: () => void;
}) {
  const [promptEditorOpen, setPromptEditorOpen] = useState(false);
  const [draftHostPrompt, setDraftHostPrompt] = useState(hostPrompt);
  const [draftMemoryPrompt, setDraftMemoryPrompt] = useState(memoryPrompt);
  const ready = characters.length > 0 && selectedCharacterIds.length > 0 && theme.trim().length > 0;

  return (
    <>
      <header className="interview-header">
        <button className="interview-icon-btn" aria-label="返回" onClick={onBack}>
          <ChevronLeft size={20} />
        </button>
        <div className="text-center">
          <SmallCaps className="interview-muted">PREP NEW ISSUE</SmallCaps>
          <div className="font-medium">策劃本期專訪</div>
        </div>
        <button className="interview-icon-btn" aria-label="提示詞設定" onClick={() => { setDraftHostPrompt(hostPrompt); setDraftMemoryPrompt(memoryPrompt); setPromptEditorOpen(true); }}>
          <PencilLine size={18} />
        </button>
      </header>

      <main className="interview-scroll interview-plan px-5 py-6 flex flex-col gap-8">
        <section className="fade-in">
          <div className="flex items-center gap-3 mb-4">
            <span className="interview-muted text-xs font-mono">01</span>
            <SmallCaps className="interview-muted">GUESTS // 受訪嘉賓</SmallCaps>
            <span className="interview-count">已選 {selectedCharacterIds.length} 位</span>
          </div>
          <div className="interview-roster">
            {characters.map((character) => {
              const active = selectedCharacterIds.includes(character.id);
              return (
                <button
                  key={character.id}
                  aria-pressed={active}
                  className="interview-glass-panel interview-guest text-left"
                  onClick={() => onCharacterToggle(character.id)}
                >
                  <span className="interview-initial" aria-hidden="true">
                    {character.avatar ? <img src={character.avatar} alt="" loading="lazy" /> : Array.from(character.name)[0]}
                  </span>
                  <div className="interview-guest-name">
                    <span className="text-base font-medium">{character.name}</span>
                    {active && <Check size={18} aria-hidden="true" />}
                  </div>
                  <p className="text-xs interview-muted line-clamp-1">{character.personality || character.persona || "嘉賓"}</p>
                </button>
              );
            })}
          </div>
        </section>

        <section className="fade-in" style={{ animationDelay: '0.1s' }}>
          <div className="flex items-center gap-3 mb-4">
            <span className="interview-muted text-xs font-mono">02</span>
            <SmallCaps className="interview-muted">CO-HOST // 共同受訪身份</SmallCaps>
          </div>
          <select
            aria-label="共同受訪身分" className="interview-glass-input w-full px-4 py-3 focus:outline-none"
            value={selectedUserIdentityId}
            onChange={(e) => onUserIdentityChange(e.target.value)}
          >
            {userIdentities.length === 0 ? (
              <option value="">未綁定身份</option>
            ) : userIdentities.map((id) => (
              <option key={id.id} value={id.id}>{id.name}</option>
            ))}
          </select>
        </section>

        <section className="fade-in" style={{ animationDelay: '0.2s' }}>
          <div className="flex items-center gap-3 mb-4">
            <span className="interview-muted text-xs font-mono">03</span>
            <SmallCaps className="interview-muted">THEME // 本期主題</SmallCaps>
          </div>
          <input
            className="interview-glass-input w-full px-5 py-4 text-lg mb-4"
            value={theme}
            onChange={(e) => onThemeChange(e.target.value)}
            placeholder="輸入採訪主題..."
          />
          <div className="flex flex-wrap gap-2">
            {THEME_CHIPS.map(chip => {
              const chipActive = theme === chip;
              return (
                <button
                  key={chip}
                  aria-pressed={chipActive}
                  className="interview-topic px-3 py-1.5 text-sm"
                onClick={() => onThemeChange(chip)}
                >
                  {chip}
                </button>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="interview-bottom-bar">
        <button
          className="interview-primary-btn w-full"
          disabled={!ready}
          onClick={onStart}
        >
          <Radio size={16} />
          <span>BEGIN RECORDING // 開始錄製</span>
        </button>
      </footer>

      {promptEditorOpen && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-6">
          <div className="interview-modal-scrim" onClick={() => setPromptEditorOpen(false)} />
          <div className="relative w-full max-w-lg h-[75vh] interview-glass-panel p-6 flex flex-col z-50 fade-in">
            <header className="flex justify-between items-center mb-6">
              <div>
                <SmallCaps className="interview-muted">EDITOR PROMPTS</SmallCaps>
                <div className="text-lg mt-1">提示詞設定</div>
              </div>
              <button className="interview-icon-btn" aria-label="關閉" onClick={() => setPromptEditorOpen(false)}><X size={20} /></button>
            </header>
            <div className="flex-1 overflow-y-auto flex flex-col gap-6">
              <div className="flex flex-col flex-1">
                <SmallCaps className="interview-muted mb-2 block flex-shrink-0">HOST PROMPT // 主持人設定</SmallCaps>
                <textarea
                  className="interview-glass-panel focus:outline-none transition-opacity w-full p-4 flex-1 resize-none interview-caption leading-relaxed"
                  value={draftHostPrompt}
                  onChange={(e) => setDraftHostPrompt(e.target.value)}
                />
              </div>
              <div className="flex flex-col flex-1">
                <SmallCaps className="interview-muted mb-2 block flex-shrink-0">MEMORY // 短期記憶</SmallCaps>
                <textarea
                  className="interview-glass-panel focus:outline-none transition-opacity w-full p-4 flex-1 resize-none interview-caption leading-relaxed"
                  value={draftMemoryPrompt}
                  onChange={(e) => setDraftMemoryPrompt(e.target.value)}
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-4 pt-4 border-t">
              <button className="px-5 py-2.5 rounded-full border text-sm" onClick={() => setPromptEditorOpen(false)}>取消</button>
              <button className="px-5 py-2.5 rounded-full border text-sm font-medium" onClick={() => { onHostPromptSave(draftHostPrompt); onMemoryPromptSave(draftMemoryPrompt); setPromptEditorOpen(false); }}>儲存設定</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function InterviewScreen({
  theme,
  characters,
  messages,
  phase,
  pendingLabel,
  userInput,
  error,
  canContinue,
  canWrap,
  maxCharacterTurns,
  scrollRef,
  onUserInputChange,
  onSubmitUserAnswer,
  onContinue,
  onPause,
  onWrap,
  onAbort,
}: {
  theme: string;
  characters: Character[];
  messages: InterviewMessage[];
  phase: InterviewPhase;
  pendingLabel: string;
  userInput: string;
  error: string;
  canContinue: boolean;
  canWrap: boolean;
  maxCharacterTurns: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  onUserInputChange: (value: string) => void;
  onSubmitUserAnswer: () => void;
  onContinue: () => void;
  onPause: () => void;
  onWrap: () => void;
  onAbort: () => void;
}) {
  const characterNameById = useMemo(
    () => Object.fromEntries(characters.map((c) => [c.id, c.name])),
    [characters],
  );
  const guestLabel = characters.map(c => c.name).join("、") || "嘉賓";
  const turns = messages.filter(m => m.role === 'character').length;

  return (
    <>
      <header className="interview-header">
        <button className="interview-icon-btn" aria-label="離開錄製" onClick={onAbort}>
          <X size={20} />
        </button>
        <div className="flex flex-col items-center">
          <SmallCaps className="interview-muted flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full interview-lamp"></span>
            ON AIR // 錄製中
          </SmallCaps>
          <div className="text-xs font-mono mt-1">ROUND {turns}/{maxCharacterTurns}</div>
        </div>
        <div className="w-10"></div>
      </header>

      <main className="interview-scroll interview-session px-4 pt-6 pb-32 scroll-smooth" ref={scrollRef}>
        <div className="text-center mb-10 fade-in">
          <SmallCaps className="interview-muted">EPISODE // 本期</SmallCaps>
          <h2 className="text-2xl font-medium mt-2 mb-2">{theme}</h2>
          <div className="text-xs interview-muted font-mono">GUEST: {guestLabel}</div>
          <div className="w-12 h-px interview-rule mx-auto mt-6"></div>
        </div>

        <div className="flex flex-col gap-6">
          {messages.map((message) => {
            const isHost = message.role === "host";
            const isSpecial = message.kind === "intro" || message.kind === "outro";
            const speakerName = message.speakerName || (message.speakerCharacterId ? characterNameById[message.speakerCharacterId] : null) || guestLabel;

            if (isHost) {
              return (
                <div key={message.id} className="py-6 my-2 border-y interview-host flex flex-col items-center text-center">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="w-1.5 h-1.5 interview-rule rotate-45"></span>
                    <SmallCaps className="interview-muted tracking-widest">{isSpecial ? `NARRATOR // 旁白` : `HOST // ${INTERVIEW_MAGAZINE_HOST_NAME}`}</SmallCaps>
                    <span className="w-1.5 h-1.5 interview-rule rotate-45"></span>
                  </div>
                  <p className={`text-[calc(16px*var(--app-text-scale,1))] leading-relaxed max-w-[90%] mx-auto ${isSpecial ? 'interview-muted font-serif' : 'font-medium'}`}>
                    {message.content}
                  </p>
                  {message.kind === "question" && (
                    <div className="mt-4 interview-caption font-mono interview-muted border rounded-full px-3 py-1 flex items-center gap-2">
                      <span className="w-1 h-1 rounded-full interview-rule"></span>
                      TARGET ▹ {message.target === "user" ? "YOU" : message.targetCharacterName?.toUpperCase() || "GUEST"}
                    </div>
                  )}
                </div>
              );
            }

            const isUser = message.role === "user";

            return (
              <div key={message.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                <div className="interview-glass-panel interview-reply p-4 max-w-[85%]">
                  <SmallCaps className={`mb-1 block interview-muted ${isUser ? "text-right" : ""}`}>
                    {isUser ? 'YOU // 共同受訪' : `[ ${speakerName.toUpperCase()} ]`}
                  </SmallCaps>
                  <p className="text-[calc(15px*var(--app-text-scale,1))] leading-relaxed whitespace-pre-wrap">
                    {message.content}
                  </p>
                </div>
              </div>
            );
          })}

          {(phase === "opening" || phase === "host" || phase === "character") && (
            <div className="interview-typing flex items-center gap-3 py-4 interview-muted text-sm">
              <span className="font-mono text-xs">{pendingLabel || "WAITING"}</span>
              <span><i></i><i></i><i></i></span>
            </div>
          )}

          {phase === "paused" && (
            <div className="interview-glass-panel p-4">
              <div className="font-medium text-sm mb-1">PAUSED // 錄製已暫停</div>
              <p className="text-xs">點選下方繼續按鈕，從中斷位置接著錄製。</p>
            </div>
          )}

          {phase === "error" && (
            <div className="interview-glass-panel p-4 interview-warning">
              <div className="font-medium text-sm mb-1">INTERRUPTED // 錄製中斷</div>
              <p className="text-xs">{error}</p>
            </div>
          )}
        </div>
      </main>

      <footer className="absolute bottom-0 left-0 right-0 p-4 interview-console">
        {phase === "user" ? (
          <div className="flex flex-col gap-3">
            <div className="interview-glass-input rounded-full p-1.5 flex items-center">
              <textarea
                className="flex-1 bg-transparent border-none text-[calc(15px*var(--app-text-scale,1))] px-4 py-2 max-h-24 resize-none focus:outline-none focus:ring-0"
                rows={1}
                value={userInput}
                onChange={(e) => onUserInputChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    onSubmitUserAnswer();
                  }
                }}
                placeholder="傳送回應..."
              />
              <button
                className="w-10 h-10 rounded-full flex items-center justify-center transition-opacity flex-shrink-0 interview-send"
                disabled={!userInput.trim()}
                aria-label="傳送回應" onClick={onSubmitUserAnswer}
              >
                <Send size={16} className={userInput.trim() ? "ml-0.5" : ""} />
              </button>
            </div>
            {canWrap && (
              <button className="text-xs font-mono interview-muted py-1 text-center" onClick={onWrap}>
                [ 提前結稿 // WRAP NOW ]
              </button>
            )}
          </div>
        ) : phase === "done" ? (
          <button className="interview-primary-btn w-full" onClick={onWrap}>
            <Sparkles size={16} />
            <span className="font-medium">結稿成刊 // COMPOSE ARTICLE</span>
          </button>
        ) : phase === "paused" ? (
          <div className="flex flex-col gap-3">
            <button className="interview-primary-btn w-full" onClick={onContinue}>
              <Radio size={16} />
              <span className="font-medium">繼續錄製 // CONTINUE</span>
            </button>
            {canWrap ? (
              <button className="text-xs font-mono interview-muted py-1 text-center" onClick={onWrap}>
                [ 保留實錄併成刊 // WRAP NOW ]
              </button>
            ) : null}
          </div>
        ) : phase === "error" ? (
          <div className="flex flex-col gap-3">
            {canContinue ? (
              <button className="interview-primary-btn w-full" onClick={onContinue}>
                <Radio size={16} />
                <span className="font-medium">繼續錄製 // CONTINUE</span>
              </button>
            ) : null}
            {canWrap ? (
              <button className="interview-primary-btn w-full interview-secondary" onClick={onWrap}>
                <span>保留實錄併成刊</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="h-14 flex items-center justify-center">
            <button
              className="interview-pulse-glow w-14 h-14 rounded-full flex items-center justify-center border transition-opacity active:scale-95"
              onClick={onPause}
              aria-label="暫停錄製"
              title="暫停錄製"
            >
              <Pause size={18} />
            </button>
          </div>
        )}
      </footer>
    </>
  );
}

function GeneratingScreen({ onBack }: { onBack: () => void }) {
  return (
    <div className="absolute inset-0 z-50 flex flex-col items-center justify-center interview-press">
      <div className="flex flex-col items-center text-center fade-in relative z-50 p-8 interview-glass-panel w-4/5 max-w-sm">
        <Loader2 size={32} className="interview-spin mb-6" />
        <SmallCaps className="interview-muted mb-2">COMPOSING ISSUE</SmallCaps>
        <div className="font-display text-2xl font-medium tracking-widest mb-2">IN PRESS</div>
        <p className="interview-muted text-sm">正在整理實錄與排版，請稍候...</p>
        <button className="mt-8 interview-muted text-xs font-mono" aria-label="返回" onClick={onBack}>
          [ CANCEL // 取消 ]
        </button>
      </div>
    </div>
  );
}

function ArticleScreen({
  issue,
  onBack,
}: {
  issue: InterviewIssue;
  onBack: () => void;
}) {
  const guestNames = getIssueGuestNames(issue);
  const guestLabel = guestNames.join("、") || issue.characterName;

  return (
    <div className="interview-article-open absolute inset-0 z-40 overflow-hidden flex flex-col">
      <div className="interview-leaf" aria-hidden="true">
        <div className="interview-masthead">
          <span>PRESENCE</span>
          <p className="font-cn">在場 · 人物特寫</p>
          <SmallCaps>ISSUE NO.{String(issue.issueNumber).padStart(2, "0")}</SmallCaps>
        </div>
        <IssueCover issue={issue} />
      </div>
      <header className="interview-header">
        <button className="w-10 h-10 flex items-center justify-center interview-muted" aria-label="返回" onClick={onBack}>
          <ChevronLeft size={22} />
        </button>
        <SmallCaps className="interview-muted tracking-widest">ISSUE NO.{String(issue.issueNumber).padStart(2, "0")}</SmallCaps>
        <div className="w-10"></div>
      </header>

      <main className="interview-scroll interview-paper pt-10 pb-32">
        <article className="max-w-2xl mx-auto">
          <div className="text-center mb-12 fade-in">
            <SmallCaps className="interview-muted mb-6 block">PRESENCE // THE INTERVIEW</SmallCaps>
            <h1 className="font-display text-3xl md:text-4xl font-medium leading-tight mb-4">
              {issue.article.title}
            </h1>
            <p className="font-serif interview-muted text-lg mb-8">
              {issue.article.subtitle}
            </p>
            <div className="flex items-center justify-center gap-3">
              <span className="w-8 h-px interview-rule"></span>
              <span className="interview-muted text-xs font-mono tracking-widest">GUEST: {guestLabel}</span>
              <span className="w-8 h-px interview-rule"></span>
            </div>
          </div>

          <div className="interview-prose space-y-6 font-cn text-[calc(15px*var(--app-text-scale,1))] leading-loose fade-in" style={{ animationDelay: '0.2s' }}>
            {issue.article.body.map((p, i) => (
              <p key={i}>
                {p}
              </p>
            ))}
          </div>

          {issue.article.pullQuote && (
            <div className="my-14 py-8 border-y text-center relative">
              <span className="interview-quote" aria-hidden="true">“</span>
              <p className="font-serif text-xl leading-relaxed">
                {issue.article.pullQuote}
              </p>
              <SmallCaps className="interview-muted mt-6 block">— {issue.characterName}</SmallCaps>
            </div>
          )}

          {issue.article.qa.length > 0 && (
            <div className="mt-16">
              <div className="flex items-center gap-4 mb-8">
                <h2 className="font-display text-2xl">Q&A</h2>
                <div className="flex-1 h-px interview-rule"></div>
                <SmallCaps className="interview-muted">PRECISION CUTS</SmallCaps>
              </div>
              <div className="space-y-8">
                {issue.article.qa.map((qa, i) => (
                  <div key={i} className="interview-answer">
                    <div className="flex gap-4 mb-3">
                      <span className="font-display font-medium interview-muted">Q.</span>
                      <p className="font-medium leading-relaxed">{qa.q}</p>
                    </div>
                    <div className="flex gap-4">
                      <span className="font-display interview-muted">A.</span>
                      <p className="leading-relaxed">{qa.a}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-16 pt-8 border-t">
            <SmallCaps className="interview-muted mb-4 block">TRANSCRIPT // 原始訪談實錄</SmallCaps>
            <details className="group">
              <summary className="interview-muted text-sm font-mono cursor-pointer flex items-center gap-2 outline-none select-none">
                <ChevronRight size={16} className="group-open:rotate-90 transition-transform" />
                [ VIEW FULL TRANSCRIPT ]
              </summary>
              <pre className="mt-6 p-6 interview-glass-panel interview-muted text-[calc(13px*var(--app-text-scale,1))] whitespace-pre-wrap font-cn leading-relaxed overflow-x-hidden">
                {formatInterviewTranscript(issue.transcript, issue.characterName, issue.userName, getIssueCharacterNameMap(issue))}
              </pre>
            </details>
          </div>

          <div className="mt-20 pt-8 border-t text-center">
            <SmallCaps className="interview-muted block mb-2">END // 完</SmallCaps>
            <div className="interview-muted text-xs font-mono">{new Date(issue.createdAt).toLocaleDateString("en-US")}</div>
          </div>
        </article>
      </main>
    </div>
  );
}

export default InterviewMagazineApp;
