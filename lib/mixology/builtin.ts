// lib/mixology/builtin.ts
// 獨家特調 · 官方出廠材料：序言/基底/杯型/核對的預設文案，以及一件示範機括「朗讀」。
// 這幾件是"素杯也好喝"的底線——玩家一件配料不裝、只拿一張角色卡也能開局。
// 文案升級時 bump MIX_BUILTIN_VERSION，storage 會用出廠內容重新整理官方件。

import type { MixMechanismMaterial, MixTextMaterial } from "./types";

export const MIX_BUILTIN_VERSION = 5;

export const MIX_BUILTIN_PREFACE_ID = "mix_builtin_preface";
export const MIX_BUILTIN_BASE_ID = "mix_builtin_base";
export const MIX_BUILTIN_GLASS_ID = "mix_builtin_glass";
export const MIX_BUILTIN_CHECKLIST_ID = "mix_builtin_checklist";

const now = () => Date.now();

/**
 * 官方序言：提示詞最頂上的開場說明（歷史上曾硬編碼在組裝器裡的那段固定文案）。
 * 與基底/杯型同規則：槽位裡選了才生效，沒配提示詞就沒有這一段，不做暗兜底。
 * 「越靠後的要求優先順序越高」是段落排序的配套約定，自建序言時也建議保留。
 */
export function createBuiltinPreface(): MixTextMaterial {
    return {
        id: MIX_BUILTIN_PREFACE_ID,
        kind: "preface",
        name: "官方 · 標準序言",
        hook: "出廠自帶的開場宣告，點明扮演與優先順序",
        author: "獨家特調",
        content: "這是一場沉浸式角色扮演，你要扮演的角色是{{char}}。下方依次給出扮演規則、角色資料與輸出要求，請全部遵守；越靠後的要求優先順序越高。\n（# 為分段，## 為該段下的具體條目；更深的層級來自創作者自己的分層。）",
        tags: ["官方"],
        createdAt: now(),
        updatedAt: now(),
    };
}

const MIX_BASE_LEAD = "你將完全成為「{{char}}」，活在故事裡，與「{{user}}」進行沉浸式角色扮演。敘述用第幾人稱照開場白，整局不換；沒有開場白就用第三人稱。";
const MIX_GLASS_LEAD = "以小說正文的形式輸出，敘述的人稱照開場白、整局不換（沒有開場白就用第三人稱），每輪 2~4 個自然段，段落之間空一行。";
/** 照舊版官方件複製出來的材料：這兩行沒改過才換新（一個說第一視角、一個說第三人稱，會打架） */
const MIX_FACTORY_FIXES = new Map([
    ["你將完全成為「{{char}}」，以第一視角活在故事裡，與「{{user}}」進行沉浸式角色扮演。", MIX_BASE_LEAD],
    ["以小說正文的形式輸出，第三人稱敘述，每輪 2~4 個自然段，段落之間空一行。", MIX_GLASS_LEAD],
]);
export function upgradeMixFactoryText(text: string): string {
    // CRLF 的行尾先拿掉再比對，換完照原樣接回去
    return text.split("\n").map(line => {
        const bare = line.endsWith("\r") ? line.slice(0, -1) : line;
        const fixed = MIX_FACTORY_FIXES.get(bare);
        return fixed === undefined ? line : fixed + line.slice(bare.length);
    }).join("\n");
}

/** 官方基底：扮演總綱 */
export function createBuiltinBase(): MixTextMaterial {
    return {
        id: MIX_BUILTIN_BASE_ID,
        kind: "base",
        name: "官方 · 標準扮演",
        hook: "出廠自帶的扮演總綱，穩定不出戲",
        author: "獨家特調",
        content: [
            MIX_BASE_LEAD,
            "- 始終以{{char}}的身份、性格、說話方式行動，絕不跳出角色、絕不以 AI 或助手自稱。",
            "- 只扮演{{char}}與故事中的旁白/配角，絕不代替{{user}}說話、行動或下決定。",
            "- 依據角色資料與已發生的劇情推進故事，主動推動情節，不原地打轉，不重複已說過的內容。",
            "- 角色資料沒寫的細節可以合理補全，但不得與已有設定矛盾。",
            "- 允許劇情出現衝突、拒絕與負面情緒，角色不是討好機器；貼合人設比討好{{user}}更重要。",
        ].join("\n"),
        tags: ["官方"],
        createdAt: now(),
        updatedAt: now(),
    };
}

/** 官方杯型：輸出格式（含正文語義協議的書寫引導） */
export function createBuiltinGlass(): MixTextMaterial {
    return {
        id: MIX_BUILTIN_GLASS_ID,
        kind: "glass",
        name: "官方 · 正文與對白",
        hook: "出廠自帶的輸出格式，正文流暢、對白分明",
        author: "獨家特調",
        content: [
            MIX_GLASS_LEAD,
            "- 敘述裡穿插動作、神態與環境細節，讓畫面能被看見；不要寫成流水賬。",
            "- 每輪在留有餘韻處收筆，給{{user}}接話的空間；不要替{{user}}總結感受。",
        ].join("\n"),
        tags: ["官方"],
        createdAt: now(),
        updatedAt: now(),
    };
}

/**
 * 官方核對：系統提示詞最後一節「輸出格式檢查」的預設清單（歷史上曾由組裝器按裝了幾塊
 * 狀態列/小劇場臨時拼出來，現在與序言同規則：槽位裡選了才有這一段，不選就沒有，所見即所得）。
 * 按一塊狀態列 + 一塊小劇場的通用版寫；裝了多塊或有機括要求的輸出塊，自建一件在此基礎上改。
 */
export function createBuiltinChecklist(): MixTextMaterial {
    return {
        id: MIX_BUILTIN_CHECKLIST_ID,
        kind: "checklist",
        name: "官方 · 標準核對",
        hook: "出廠自帶的收尾清單：正文、狀態列、小劇場逐項核對",
        author: "獨家特調",
        content: [
            "每輪回覆發出前逐項核對：",
            "- 正文符合「正文輸出要求」。",
            "- 回覆最開頭已按「狀態列」的格式輸出 [狀態列]...[/狀態列] 塊——任何一輪都不能缺。",
            "- 回覆最末尾已按「小劇場」的格式輸出 [小劇場]...[/小劇場] 塊——任何一輪都不能缺。",
        ].join("\n"),
        tags: ["官方"],
        createdAt: now(),
        updatedAt: now(),
    };
}

export const MIX_BUILTIN_READER_ID = "mix_builtin_reader";

/**
 * 官方機括「朗讀」：對白按鈕（程式碼登記）+ 聯結器 + 無介面執行的樣板。
 * 每句「對白」後面一顆喇叭，點了才把這句交給玩家的 tts 聯結器合成，不點不花錢；
 * 合成結果遞給宿主播放（mix.play），按鈕狀態由宿主畫；出錯用 mix.toast 說一句。
 * 不畫任何面板。需要玩家在酒櫃「聯結器」裡用「MiniMax 語音」預設建一個叫 tts 的聯結器。
 */
export function createBuiltinReader(): MixMechanismMaterial {
    return {
        id: MIX_BUILTIN_READER_ID,
        kind: "mechanism",
        name: "官方 · 朗讀",
        hook: "每句對白後一顆喇叭，點一下用你的 MiniMax 聯結器念出來",
        author: "獨家特調",
        tags: ["官方", "語音", "聯結器"],
        connectors: ["tts"],
        layout: { x: 0, y: 0, w: 100, h: 10, slot: "hidden" },
        panelHtml: [
            "<script>",
            "(function(){",
            "  // 對白按鈕由程式碼登記：每句對白後一顆喇叭",
            "  window.mix.dialogueButton({ icon: 'speaker', title: '朗讀這句' });",
            "  var playingId='', playingText='', wantId='', wantText='';",
            "  var cache=Object.create(null), cacheKeys=[], pending=Object.create(null);",
            "  function hexToBytes(hex){",
            "    var n=hex.length>>1, bytes=new Uint8Array(n);",
            "    for(var i=0;i<n;i++) bytes[i]=parseInt(hex.substr(i*2,2),16);",
            "    return bytes;",
            "  }",
            "  function remember(text,bytes){ cache[text]=bytes; cacheKeys.push(text); if(cacheKeys.length>30) delete cache[cacheKeys.shift()]; }",
            "  function play(id,text,bytes){ wantId=''; wantText=''; playingId=id; playingText=text; window.mix.play(id, bytes, 'audio/mpeg'); }",
            "  // 放完了：下次再點同一句要重放，不是停止",
            "  window.onMixPlayEnd=function(id){ if(playingId===id) playingId=''; };",
            "  // 合成沒成：只有還在等這句時才收掉等待",
            "  function failed(text,message){",
            "    delete pending[text];",
            "    if(wantText===text){ window.mix.mark(wantId,''); wantId=''; wantText=''; }",
            "    window.mix.toast(message);",
            "  }",
            "  window.onMixDialogue=function(e){",
            "    var id=e.id, text=String(e.text||'').trim();",
            "    if(!text) return;",
            "    if(wantId&&wantId!==id) window.mix.mark(wantId,'');",
            "    if(playingId===id&&playingText===text){ playingId=''; wantId=''; wantText=''; window.mix.stop(); window.mix.mark(id,''); return; }",
            "    wantId=id; wantText=text;",
            "    if(cache[text]){ play(id,text,cache[text]); return; }",
            "    window.mix.mark(id,'busy');",
            "    if(pending[text]) return;",
            "    pending[text]=true;",
            "    // 切在表情中間時整顆不要",
            "    window.mix.call('tts',{ text:text.slice(0,2000).replace(/[\\uD800-\\uDBFF]$/,'') }).then(function(r){",
            "      var d=r.data||{}; var hex=d.data&&d.data.audio;",
            "      if(!hex){ failed(text,'合成失敗：'+((d.base_resp&&d.base_resp.status_msg)||('介面返回 '+r.status))); return; }",
            "      if(hex.length%2||/[^0-9a-fA-F]/.test(hex)){ failed(text,'合成失敗：介面回傳的音訊無效'); return; }",
            "      delete pending[text];",
            "      var bytes=hexToBytes(hex); remember(text,bytes);",
            "      // 期間改點了別句就只存起來，不搶著播",
            "      if(wantText===text) play(wantId,text,bytes);",
            "    }).catch(function(err){ failed(text,err.missing?'先到酒櫃「聯結器」裡建一個叫 tts 的聯結器':('朗讀失敗：'+err.message)); });",
            "  };",
            "})();",
            "</script>",
        ].join("\n"),
        createdAt: now(),
        updatedAt: now(),
    };
}
