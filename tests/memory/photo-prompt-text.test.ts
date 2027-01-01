// 生圖相關的說明文字：發照片的示例只示範格式、棲所的光線照描述、微信雲端的條件寫在字裡
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { buildRoomImagePrompt } from "../../lib/dwelling-image";
import { currentPresetText } from "../../lib/preset-current";
import { buildWeixinImageExtraPrompt } from "../../lib/weixin-cloud-sync";

const factory = new Map(createBuiltinPreset().prompts.map(p => [p.identifier, p.content]));

test("發照片的示例沒有具體畫面；一個人時不編出別人幫忙拍；朋友圈只寫看得到的", () => {
    const all = [...factory.values()].join("\n");
    assert.doesNotMatch(all, /雨夜計程車|盤山公路|跑了趟山路/);
    for (const id of ["chat_output_format", "group_chat_format", "moments_post"]) {
        const text = factory.get(id)!;
        assert.match(text, /\[照片:使用參考圖:（誰）（哪種拍法）（在哪）（正在做什麼和手在哪）（看哪裡）（拍多近）（光線）\]/, id);
        assert.match(text, /身邊沒有人時寫自拍、對鏡拍或手機架著拍，禁止編出別人幫忙拍/, id);
        assert.match(text, /只寫可見畫面[^\n]*不寫心理、聲音、劇情/, id);
    }
    assert.match(factory.get("diary_entry_generation") ?? all, /description 只寫可見畫面，有人入鏡時寫全名/);
});

test("使用者改過的示例不動", () => {
    const mine = "[照片:不使用參考圖:車窗外的盤山公路和我家的貓]";
    assert.ok(currentPresetText("moments_post", factory.get("moments_post")!.replace(/^\[照片:使用參考圖:（誰）.*$/m, mine)).includes(mine));
});

test("棲所：寫了時段就照描述，沒寫才用柔和的室內光；用字", () => {
    const room = (imagePrompt?: string) => buildRoomImagePrompt({ id: "r", name: "臥室", en: "", description: "", imagePrompt, furniture: [{ id: "f", icon: "", label: "床", position: "center", items: [] }] } as never);
    for (const text of ["清晨的臥室，左邊是床", "深夜的臥室，床頭亮著小燈"]) { assert.match(room(text), /時段和光線照前面的描述/); assert.doesNotMatch(room(text), /自然柔和的室內光/); }
    for (const text of ["臥室，左邊是床", undefined]) assert.match(room(text), /自然柔和的室內光/);
    assert.doesNotMatch(room("臥室"), /低照度|暗調|區域性特寫|高階|傢俱/);
    assert.match(room("臥室"), /以下家具[\s\S]*局部特寫[\s\S]*沉靜有質感/);
});

test("微信雲端：外觀只在附了參考圖或寫到本人入鏡時才用，只有景物不用；她填的放最後", () => {
    const text = buildWeixinImageExtraPrompt({ extraPrompt: "水彩畫風", name: "周遠", feature: "銀色短髮", hasReference: true });
    assert.match(text, /^有附參考圖時，參考圖只用來認五官和髮型；動作、表情、場景以描述為準。/);
    assert.match(text, /只有附了參考圖，或描述寫到周遠入鏡時，周遠的外觀才照這段：銀色短髮。描述裡只有景物或物件時，這段不用/);
    assert.ok(text.endsWith("\n\n水彩畫風"));
    assert.equal(buildWeixinImageExtraPrompt({ extraPrompt: " 水彩 ", name: "周遠", hasReference: false }), "水彩");
    assert.doesNotMatch(buildWeixinImageExtraPrompt({ extraPrompt: "", name: "周遠", feature: "銀色短髮", hasReference: false }), /有附參考圖時，參考圖只/);
});
