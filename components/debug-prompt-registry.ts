export type ExtraPromptAppId =
    | "checkphone"
    | "reading"
    | "dwelling"
    | "diary"
    | "notewall"
    | "xiaohongshu"
    | "cocreate"
    | "shopping"
    | "interview"
    | "adventure";

export type ExtraPromptAppDefinition = {
    id: ExtraPromptAppId;
    label: string;
    emptyText: string;
};

export const EXTRA_PROMPT_APPS: ExtraPromptAppDefinition[] = [
    { id: "checkphone", label: "查手機", emptyText: "選擇角色與查手機 APP 後點擊「預覽」" },
    { id: "reading", label: "閱讀", emptyText: "選擇角色、書籍、章節和任務後點擊「預覽」" },
    { id: "dwelling", label: "棲所", emptyText: "選擇角色與棲所任務後點擊「預覽」" },
    { id: "diary", label: "日記", emptyText: "選擇角色後點擊「預覽」檢視日記 Prompt" },
    { id: "notewall", label: "便籤牆", emptyText: "選擇角色與便籤牆任務後點擊「預覽」" },
    { id: "xiaohongshu", label: "小紅書", emptyText: "選擇角色與小紅書任務後點擊「預覽」" },
    { id: "cocreate", label: "共創", emptyText: "選擇共創模式後點擊「預覽」" },
    { id: "shopping", label: "購物", emptyText: "選擇購物任務後點擊「預覽」" },
    { id: "interview", label: "在場", emptyText: "選擇角色與在場任務後點擊「預覽」" },
    { id: "adventure", label: "冒險", emptyText: "選擇角色與冒險存檔後點擊「預覽」" },
];

export const EXTRA_PROMPT_APP_LABELS = Object.fromEntries(
    EXTRA_PROMPT_APPS.map((item) => [item.id, item.label]),
) as Record<ExtraPromptAppId, string>;
