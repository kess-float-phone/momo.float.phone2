import { DOUDIZHU_GAME_HTML, TRUTH_OR_DARE_GAME_HTML } from "./game-builtin-html";
import type { GameTemplate } from "./game-types";

const now = "2026-06-06T00:00:00.000Z";

const EMPTY_PICKER_HTML = "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head><body></body></html>";

function template(input: Omit<GameTemplate, "playNote" | "authorId" | "authorName" | "authorAvatar" | "source" | "version" | "purchaseCount" | "rating" | "likeCount" | "favoriteCount" | "commentCount" | "createdAt" | "updatedAt"> & Partial<Pick<GameTemplate, "playNote" | "version">>): GameTemplate {
  return {
    ...input,
    playNote: input.playNote || "系統內建小遊戲，可直接安裝試玩。",
    authorId: "builtin",
    authorName: "系統內建",
    authorAvatar: "",
    source: "builtin",
    version: input.version ?? 1,
    purchaseCount: 0,
    rating: 5,
    likeCount: 0,
    favoriteCount: 0,
    commentCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export const GAME_BUILTIN_TEMPLATES: GameTemplate[] = [
  template({
    id: "builtin_game_doudizhu",
    title: "歡樂鬥地主",
    codeName: "DOUDIZHU",
    subtitle: "AI 角色陪玩的經典牌局",
    synopsis: "選擇小手機裡的角色一起入座，叫地主、出牌、記牌，在一局鬥地主裡和角色自然互動。",
    playNote: "內建鬥地主小遊戲。遊戲自帶選人頁，會讀取可選角色、儲存牌局進度，並可在關鍵節點寫入小遊戲記憶。",
    coverImage: "/game-covers/doudizhu.webp",
    tags: ["休閒", "互動"],
    roleSlots: [],
    pickerHtml: EMPTY_PICKER_HTML,
    gameHtml: DOUDIZHU_GAME_HTML,
    allowExternalControl: true,
  }),
  template({
    id: "builtin_game_truth_or_dare",
    title: "真心話大冒險",
    codeName: "TRUTH_OR_DARE",
    subtitle: "夜色派對問答互動",
    synopsis: "選擇幾位角色圍坐一桌，讓真心話和大冒險推動曖昧、玩笑、試探和臨場反應。",
    playNote: "內建真心話大冒險小遊戲。遊戲自帶選人頁，會呼叫角色輕量包、生成題目和回應，並可記錄本局重要事件。",
    coverImage: "/game-covers/truth-or-dare.webp",
    tags: ["劇情", "互動"],
    roleSlots: [],
    pickerHtml: EMPTY_PICKER_HTML,
    gameHtml: TRUTH_OR_DARE_GAME_HTML,
    allowExternalControl: true,
  }),
];

export function getGameBuiltinTemplate(id: string): GameTemplate | undefined {
  return GAME_BUILTIN_TEMPLATES.find(game => game.id === id);
}
