import type { EnabledTool } from "./tool-storage";
import { MacroEngine, postProcessTrim } from "./macro-engine";

export type ToolSchemaFormatContext = {
    characterName?: string;
    userName?: string;
};

function expandToolMacros(text: string, context?: ToolSchemaFormatContext): string {
    if (!context) return text;
    const engine = new MacroEngine(context.characterName ?? "", context.userName ?? "使用者");
    return postProcessTrim(engine.expand(text));
}

/**
 * Format enabled tools as compact list (name + description only, no params).
 * Returns empty string if no tools (TRIM removes the line).
 */
export const WEB_BROWSING_RULES = [
    "查網頁規則（重要）：",
    "- 使用者要你去看外部帳號/貼文/網頁（例如小紅書、IG、微博），或給了 ID、暱稱、截圖要你自己去看時，你並沒有真的看過。必須先用「網頁搜尋」依平台+ID+暱稱搜尋，再用「檢視網頁」打開相關連結讀取，讀完才回覆。",
    "- 禁止沒搜尋、沒讀取就假裝看過，禁止編造對方發了什麼、日常如何。工具回報查不到/被登入牆擋下時，誠實說你看不到，請使用者貼主頁連結或截圖。",
    "- 截圖裡只有 ID/暱稱時，就拿 ID/暱稱去搜尋，不要因為沒連結就放棄或瞎掰。",
    "- 使用者給了小紅書分享連結（xhslink）、抖音大陸版分享/影片連結（v.douyin.com）、Threads/IG/Facebook 公開貼文、Reels/影片或主頁連結時，直接用「檢視網頁」打開讀公開內容，不必先搜尋；私人帳號/限動讀不到就誠實說。",
    "- 影片連結（抖音/IG Reels/Threads/小紅書影片）工具會附封面圖，小紅書影片還附關鍵幀。結合文案與圖片畫面理解內容與笑點；圖片沒拍到、文案沒寫的不要編造，影片台詞/聲音聽不到就不要假裝聽過。",
].join("\n");

export function hasWebTools(tools: EnabledTool[]): boolean {
    return tools.some(t => t.name === "網頁搜尋" || t.name === "檢視網頁");
}

export function formatToolsForPrompt(tools: EnabledTool[]): string {
    if (tools.length === 0) return "";

    const toolList = tools.map(t => `${t.name}: ${t.description}`).join("\n");

    return [
        "<available_actions>",
        "下面是系統可自動處理的動作類別，只在需要時按格式輸出動作指令，不需要時正常聊天即可：",
        "",
        toolList,
        "",
        "使用步驟：",
        "1. 需要系統處理某個動作類別時，先用 [獲取指令:動作類別名] 獲取可執行動作格式。",
        "2. 獲取指令後，用 [執行動作:動作名(引數JSON)] 輸出動作指令；不要編造動作，不需要動作時正常聊天即可。*如果上下文中已經獲取過某個指令，則不要重複獲取，需要時，直接執行前面獲取過的指令即可*",
        ...(hasWebTools(tools) ? ["", WEB_BROWSING_RULES] : []),
        "",
        "</available_actions>",
    ].join("\n");
}

/**
 * Format enabled tools for GROUP CHAT — includes actor name prefix in format.
 */
export function formatGroupToolsForPrompt(tools: EnabledTool[]): string {
    if (tools.length === 0) return "";

    const toolList = tools.map(t => `${t.name}: ${t.description}`).join("\n");

    return [
        "<available_actions>",
        "下面是系統可自動處理的動作類別，只在需要時按格式輸出動作指令，不需要時正常聊天即可：",
        "",
        toolList,
        "",
        "使用步驟：",
        '1. 需要系統處理某個動作類別時，先用 ["角色名"獲取指令:動作類別名] 獲取可執行動作格式。',
        '2. 獲取指令後，用 ["角色名"執行動作:動作名(引數JSON)] 輸出動作指令；必須用引號標註是哪個角色在執行動作，同一次回覆中只能有一個角色執行動作。不要編造動作，不需要動作時正常聊天即可。*如果上下文中已經獲取過某個指令，則不要重複獲取，需要時，直接執行前面獲取過的指令即可*',
        ...(hasWebTools(tools) ? ["", WEB_BROWSING_RULES] : []),
        "",
        "</available_actions>",
    ].join("\n");
}

/**
 * Format a single action's parameter schema for the "獲取指令" response.
 */
export function formatToolSchema(tool: EnabledTool, context?: ToolSchemaFormatContext): string {
    if (tool.usageGuide) return expandToolMacros(tool.usageGuide, context);

    if (tool.source === "rest_package") {
        const lines: string[] = [];
        lines.push(`REST 工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.restTools || tool.restTools.length === 0) {
            lines.push("這個套件裡沒有已啟用的 REST 子工具。");
            return expandToolMacros(`以下是你獲取指令的返回結果：\n${lines.join("\n")}`, context);
        }

        lines.push("可執行的具體動作如下。執行時必須使用具體動作名，不要輸出套件名稱本身。");
        for (const restTool of tool.restTools) {
            lines.push("");
            lines.push(`動作：${restTool.name}`);
            if (restTool.description) lines.push(`描述：${restTool.description}`);
            try {
                const schema = JSON.parse(restTool.parameterSchema);
                const props = schema.properties || {};
                const entries = Object.entries(props);
                if (entries.length > 0) {
                    lines.push("引數：");
                    for (const [key, val] of entries) {
                        const v = val as Record<string, unknown>;
                        const type = (v.type as string) || "string";
                        const desc = (v.description as string) || "";
                        lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                    }
                }
            } catch { /* ignore invalid schema */ }
        }

        return expandToolMacros([
            "以下是你獲取指令的返回結果：",
            lines.join("\n"),
            "請根據使用者需求選擇一個具體動作，並使用格式：",
            "[執行動作:具體動作名({引數JSON})]",
            "禁止輸出 REST 工具套件名稱本身。執行動作時只輸出動作指令，不要附加閒聊內容。",
        ].join("\n"), context);
    }

    if (tool.source === "composite_package") {
        const lines: string[] = [];
        lines.push(`組合工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.compositeTools || tool.compositeTools.length === 0) {
            lines.push("這個套件裡沒有已啟用的組合工具。");
            return expandToolMacros(`以下是你獲取指令的返回結果：\n${lines.join("\n")}`, context);
        }

        lines.push("可執行的具體組合工具如下。執行時必須使用具體組合工具名，不要輸出套件名稱本身。");
        for (const compositeTool of tool.compositeTools) {
            lines.push("");
            lines.push(`動作：${compositeTool.name}`);
            if (compositeTool.description) lines.push(`描述：${compositeTool.description}`);
            try {
                const schema = JSON.parse(compositeTool.parameterSchema);
                const props = schema.properties || {};
                const entries = Object.entries(props);
                if (entries.length > 0) {
                    lines.push("引數：");
                    for (const [key, val] of entries) {
                        const v = val as Record<string, unknown>;
                        const type = (v.type as string) || "string";
                        const desc = (v.description as string) || "";
                        lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                    }
                }
            } catch { /* ignore invalid schema */ }
        }

        return expandToolMacros([
            "以下是你獲取指令的返回結果：",
            lines.join("\n"),
            "請根據使用者需求選擇一個具體組合工具，並使用格式：",
            "[執行動作:具體組合工具名({引數JSON})]",
            "禁止輸出組合工具套件名稱本身。執行動作時只輸出動作指令，不要附加閒聊內容。",
        ].join("\n"), context);
    }

    if (tool.source === "mcp_server") {
        const lines: string[] = [];
        lines.push(`MCP：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.mcpTools || tool.mcpTools.length === 0) {
            lines.push("這個 MCP 還沒有發現到具體動作，請先讓使用者在設定裡點選“發現工具”。");
            return expandToolMacros(`以下是你獲取指令的返回結果：\n${lines.join("\n")}`, context);
        }

        lines.push("可執行的具體動作如下。執行時必須使用具體動作名，不要輸出 MCP 名稱本身。");
        for (const mcpTool of tool.mcpTools) {
            lines.push("");
            lines.push(`動作：${mcpTool.name}`);
            if (mcpTool.description) lines.push(`描述：${mcpTool.description}`);
            const schema = mcpTool.inputSchema as { properties?: Record<string, Record<string, unknown>> } | undefined;
            const props = schema?.properties || {};
            const entries = Object.entries(props);
            if (entries.length > 0) {
                lines.push("引數：");
                for (const [key, val] of entries) {
                    const type = (val.type as string) || "string";
                    const desc = (val.description as string) || "";
                    lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                }
            }
        }

        return expandToolMacros([
            "以下是你獲取指令的返回結果：",
            lines.join("\n"),
            "請根據使用者需求選擇一個具體動作，並使用格式：",
            "[執行動作:具體動作名({引數JSON})]",
            "禁止輸出 MCP 名稱本身。執行動作時只輸出動作指令，不要附加閒聊內容。",
        ].join("\n"), context);
    }

    if (tool.source === "custom_app_package") {
        const lines: string[] = [];
        lines.push(`自定義 APP 工具套件：${tool.name}`);
        lines.push(`描述：${tool.description}`);
        if (!tool.customAppTools || tool.customAppTools.length === 0) {
            lines.push("這個 APP 當前沒有可執行的子工具。");
            return expandToolMacros(`以下是你獲取指令的返回結果：\n${lines.join("\n")}`, context);
        }

        lines.push("可執行的具體動作如下。執行時必須使用具體動作名，不要輸出工具套件名稱本身。");
        for (const customAppTool of tool.customAppTools) {
            lines.push("");
            lines.push(`動作：${customAppTool.name}`);
            if (customAppTool.description) lines.push(`描述：${customAppTool.description}`);
            const schema = customAppTool.parameterSchema as { properties?: Record<string, Record<string, unknown>> } | undefined;
            const props = schema?.properties || {};
            const entries = Object.entries(props);
            if (entries.length > 0) {
                lines.push("引數：");
                for (const [key, val] of entries) {
                    const type = (val.type as string) || "string";
                    const desc = (val.description as string) || "";
                    lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
                }
            }
        }

        return expandToolMacros([
            "以下是你獲取指令的返回結果：",
            lines.join("\n"),
            "請根據使用者需求選擇一個具體動作，並使用格式：",
            "[執行動作:具體動作名({引數JSON})]",
            "禁止輸出工具套件名稱本身。執行動作時只輸出動作指令，不要附加閒聊內容。",
        ].join("\n"), context);
    }

    const lines: string[] = [];
    lines.push(`動作：${tool.name}`);
    lines.push(`描述：${tool.description}`);

    try {
        const schema = JSON.parse(tool.parameterSchema);
        const props = schema.properties || {};
        const entries = Object.entries(props);
        if (entries.length > 0) {
            lines.push("引數：");
            for (const [key, val] of entries) {
                const v = val as Record<string, unknown>;
                const type = (v.type as string) || "string";
                const desc = (v.description as string) || "";
                lines.push(`  - ${key} (${type})${desc ? ": " + desc : ""}`);
            }
        }
    } catch { /* ignore */ }

    // Build example call with placeholder values
    let exampleArgs = "{}";
    try {
        const schema = JSON.parse(tool.parameterSchema);
        const props = schema.properties || {};
        const example: Record<string, string> = {};
        for (const [key] of Object.entries(props)) {
            example[key] = "...";
        }
        if (Object.keys(example).length > 0) exampleArgs = JSON.stringify(example);
    } catch { /* ignore */ }

    return expandToolMacros(`以下是你獲取指令的返回結果：\n${lines.join("\n")}\n請立即使用以下格式輸出動作指令（將...替換為實際值）：\n[執行動作:${tool.name}(${exampleArgs})]\n禁止再次使用[獲取指令]。不要重複之前說過的內容。!!!執行動作時，直接輸出動作指令，禁止輸出任何其他內容，包括任何[內心]、狀態值、聊天內容、富媒體指令等。忽略chat_output_format裡的所有指令，否則系統將出現重大錯誤`, context);
}
