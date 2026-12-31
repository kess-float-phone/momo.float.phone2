// Even 第二次對過後的四點：改好的又標成過去、「不是 B 是 A」、別人的事、鬧脾氣。走真的整理流程，只有模型是假的
process.env.TZ = "Asia/Taipei";
import { kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { attachPastNotes } from "../../lib/her-corrections";
import { sentNoteOf } from "../../lib/memory-sent-notes";
import { isPinned } from "../../lib/memory-rooms";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import type { MemoryEntry } from "../../lib/memory-types";

type Line = ["她" | "他", string];
const PAD: Line[] = [["她", "我在搭捷運"], ["他", "喝水了沒"], ["她", "喝了"], ["他", "那就好"]];
let clock = 0;
function person() {
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar();
}
const talk = (sid: string, lines: Line[]) => { for (const [who, content] of lines) pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(Date.now() - 90 * 60_000 + (clock += 1000)).toISOString() } as never); };
const item = (content: string, proof: string[][], over: object = {}) => ({ content, about_user: true, importance: 3, without_user: "", proof, ...over });
const summarize = async (id: string, items: object[]) => {
  setModel(p => kind(p) === "sum" ? JSON.stringify(items).replace("看牙那條", /\[(M\d+)\][^\n]*看牙醫/.exec(p)?.[1] ?? "") : "[]");
  const result = await runSummarizationPipeline(id, "阿澈");
  assert.equal(result.success, true, result.error);
  return loadMemoryEntriesByType(id, "long_term");
};
const plain = (list: MemoryEntry[]) => list.map(entry => entry.content.replace(/（[^）]*）/g, "")).sort();
/** 送給模型時這條後面接的說明 */
const note = (id: string, entry: MemoryEntry, all: MemoryEntry[]) => { attachPastNotes(id, [entry], all); return sentNoteOf(entry)?.text ?? ""; };
/** 她說一句，模型照 content 寫；old 有給就指著它更正 */
const say = async (words: string, content: string, { old, more = [], meta, ...over }: { old?: string; more?: Line[]; meta?: Partial<MemoryEntry> } & Record<string, unknown> = {}) => {
  const { id, sid } = person();
  if (old) await put(id, "m1", old, meta);
  talk(sid, [["她", words], ...more, ...PAD]);
  const all = await summarize(id, [item(content, [["T1", words]], { ...(old ? { correct: "M1" } : {}), ...over })]);
  return { id, sid, all, m1: all.find(entry => entry.id === "m1")! };
};

test("1 照她改好的那條，不會再被同一句標成過去", async () => {
  for (const [old, words, content] of [
    ["小滿喜歡吃香菜", "你記錯了 我不吃香菜", "小滿不吃香菜"],
    ["小滿喝咖啡要加糖", "我喝咖啡不加糖", "小滿喝咖啡不加糖"],
    ["小滿喜歡喝手搖飲", "我現在不喝手搖了", "小滿現在不喝手搖了"],
    ["小滿很怕狗", "說錯了，我不怕狗", "小滿不怕狗"],
    ["小滿週五要去看電影", "電影改到週六了", "小滿週六要去看電影"],
  ]) {
    const { id, all, m1 } = await say(words, content, { old });
    assert.deepEqual(plain(all), [content], words);
    assert.equal(m1.metadata?.past, undefined, words);
    assert.equal(note(id, m1, all), "", words);
  }
});

test("1 先標成過去、後來才改好的：標記拿掉；之後還能再更正一次；置頂不會掉", async () => {
  const { id, sid } = person(), pinnedUntil = new Date(Date.now() + 9 * 86_400_000).toISOString();
  await put(id, "m1", "小滿週五要去看牙醫", { metadata: { pinnedUntil } } as never);
  talk(sid, [["她", "看牙醫改到週六了"], ...PAD]);
  let all = (await summarize(id, [item("小滿在搭捷運", [["T2", "我在搭捷運"]])])).filter(entry => entry.id === "m1");
  assert.ok(all[0].metadata?.past, "模型這次沒改，照舊標成過去");
  talk(sid, [["她", "欸看牙醫是週六 你記得改喔"], ...PAD]);
  all = (await summarize(id, [item("小滿週六要去看牙醫", [["T1", "看牙醫是週六"]], { correct: "看牙那條" })])).filter(entry => entry.id === "m1");
  assert.deepEqual(plain(all), ["小滿週六要去看牙醫"]);
  assert.equal(note(id, all[0], all), "");
  assert.ok(isPinned(all[0], Date.now()), "還置頂");
  // 還沒整理前她又改：馬上有說明；整理後改成新的
  talk(sid, [["她", "看牙醫又改到週日了"], ...PAD]);
  assert.match(note(id, all[0], all), /週日/);
  all = (await summarize(id, [item("小滿週日要去看牙醫", [["T1", "看牙醫又改到週日了"]], { correct: "看牙那條" })])).filter(entry => entry.id === "m1");
  assert.deepEqual(plain(all), ["小滿週日要去看牙醫"]);
  assert.equal(note(id, all[0], all), "");
  assert.ok(isPinned(all[0], Date.now()));
});

test("2 「不是 B 是 A」：日期、數量看對的那個", async () => {
  for (const [old, words, content] of [
    ["小滿週五要去看電影", "電影不是週五 是週六", "小滿週六要去看電影"], ["小滿週五要去看電影", "電影不是週五，是週六", "小滿週六要去看電影"],
    ["小滿週五要去看電影", "看電影是週六不是週五", "小滿週六要去看電影"], ["小滿週五要去看電影", "電影改到週六了", "小滿週六要去看電影"],
    ["小滿週五要去看電影", "電影不是週五啦，是週六才對", "小滿週六要去看電影"], ["小滿週五要去看電影", "電影不是星期五，應該是星期六", "小滿週六要去看電影"],
    ["小滿週三要去看牙醫", "看牙醫不是週三、是週四", "小滿週四要去看牙醫"], ["小滿買了三張票", "票不是三張 是五張", "小滿買了五張票"],
  ]) {
    const { all } = await say(words, content, { old });
    assert.deepEqual(plain(all), [content], words);
  }
  // 照錯的那個寫，還是擋
  for (const [words, content] of [["電影不是週五 是週六", "小滿週五要去看電影"], ["電影不是週五 是週六", "小滿週日要去看電影"], ["票不是三張 是五張", "小滿買了三張票"]]) assert.deepEqual(plain((await say(words, content)).all), [], `${words} → ${content}`);
});

test("3 別人的事：不換、不標過去、不存成她的", async () => {
  for (const [old, words, content] of [
    ["小滿養了一隻貓", "阿凱養了一隻狗", "小滿養了一隻狗"], ["小滿養了一隻貓", "阿凱養了一隻狗", "阿凱養了一隻狗"],
    ["小滿不吃香菜", "佩佩超愛吃香菜", "小滿超愛吃香菜"], ["小滿在書店上班", "佩佩在醫院上班", "小滿在醫院上班"], ["小滿在書店上班", "我媽跟親戚說我在醫院上班", "小滿在醫院上班"],
    ["小滿不吃香菜", "怡君最近超愛吃香菜", "小滿超愛吃香菜"], ["小滿住在台中", "原來志明搬到台南了", "小滿搬到台南了"], ["小滿不吃牛肉", "Kevin 很喜歡吃牛肉", "小滿喜歡吃牛肉"],
    ["小滿養了一隻貓", "昨天陳大文養了一隻狗！", "小滿養了一隻狗"], ["小滿對花生過敏", "小美對花生不過敏", "小滿對花生不過敏"], ["小滿怕打雷", "圓圓姐不怕打雷", "小滿不怕打雷"],
    ["小滿在書店上班", "佩佩昨天才離職，現在在醫院上班", "小滿現在在醫院上班"],
    ["小滿住在台中", "我把書搬到台南的倉庫了", "小滿搬到台南了"], ["小滿住在台中", "行李都先搬到台南了", "小滿搬到台南了"],
  ]) {
    const { id, all, m1 } = await say(words, content, { old });
    assert.equal(m1.content, old, `${words} → ${content}`);
    assert.equal(m1.metadata?.past, undefined, words);
    assert.equal(note(id, m1, all), "", words);
    if (content.startsWith("小滿")) assert.deepEqual(plain(all), [old], words);
    assert.deepEqual(plain((await say(words, content)).all), content.startsWith("小滿") ? [] : [content], `${words}（沒有舊的）`);
  }
});

test("3 她省略主詞、自稱、稱呼：照舊存、照舊改", async () => {
  for (const [words, content, before = []] of [
    ["超愛草莓", "小滿超愛草莓"], ["小滿超愛吃草莓", "小滿超愛吃草莓"], ["寶寶超愛吃草莓", "小滿超愛吃草莓", [["他", "寶寶在幹嘛"], ["他", "寶寶餓了沒"], ["他", "寶寶要乖"]]],
    ["最近迷上爬山", "小滿最近迷上爬山"], ["終於考到駕照了", "小滿考到駕照了"], ["家裡養了一隻貓", "小滿家裡養了一隻貓"], ["常常失眠", "小滿常常失眠"],
    ["下班後都去健身房", "小滿下班後都去健身房"], ["咖啡不加糖", "小滿喝咖啡不加糖"], ["昨天剛買了一雙鞋", "小滿買了一雙鞋"], ["鮭魚超愛吃", "小滿超愛吃鮭魚"],
    ["其實不敢吃辣", "小滿不敢吃辣"], ["阿凱說我對花生過敏", "小滿的朋友阿凱說她對花生過敏"], ["阿凱約我週六去看電影", "小滿週六要去看電影"], ["搬到台南了", "小滿搬到台南了"], ["下個月要搬去台南", "小滿下個月要搬去台南"],
  ] as Array<[string, string, Line[]?]>) {
    const { id, sid } = person(); talk(sid, [...before, ["她", words], ...PAD]);
    assert.deepEqual(plain(await summarize(id, [item(content, [[`T${before.length + 1}`, words]])])), [content], words);
  }
  for (const [old, words, content] of [["小滿喜歡吃香菜", "現在不吃香菜了", "小滿現在不吃香菜了"], ["小滿住在台中", "搬到台南了", "小滿搬到台南了"], ["小滿養的貓豆豆愛吃罐頭", "豆豆不吃罐頭了", "小滿養的貓豆豆不吃罐頭了"]]) assert.deepEqual(plain((await say(words, content, { old })).all), [content], words);
});

test("4 鬧脾氣不存成事實，可以寫成鬧著說；認真的留得住", async () => {
  for (const words of ["我最討厭你了", "哪有 我明明最討厭你了", "我不喜歡你了啦 哼", "討厭你", "我再也不愛你了！", "最討厭你了，哼"]) {
    for (const content of ["小滿討厭我", "小滿不喜歡我了"]) assert.deepEqual(plain((await say(words, content)).all), [], `${words} → ${content}`);
    const teased = "小滿鬧著說討厭我", { all } = await say(words, teased);
    assert.deepEqual(plain(all), [teased], words);
    assert.equal(all[0].metadata?.saidAs, "joke");
  }
  for (const [words, content] of [
    ["我是認真的 我討厭你", "小滿討厭我"], ["我沒有開玩笑，我不喜歡你了", "小滿不喜歡我了"], ["我真的很生氣，你每次都放我鴿子", "小滿很生氣，因為我放她鴿子"],
    ["我喜歡你", "小滿喜歡我"], ["我討厭你抽菸", "小滿討厭我抽菸"], ["我討厭下雨", "小滿討厭下雨"],
  ]) assert.deepEqual(plain((await say(words, content)).all), [content], words);
});

test("4 寫他的名字、{{char}}、她平常叫他的稱呼，也算在說他", async () => {
  const { loadCharacters, saveCharacters } = await import("../../lib/character-storage");
  /** 角色叫林知澈，角色卡寫她都叫他「小熊」，聊天裡叫他寶貝 */
  const tell = async (words: string, content: string, old?: string) => {
    const { id, sid } = person();
    saveCharacters(loadCharacters().map(one => one.id === id ? { ...one, name: "林知澈", persona: "小滿都叫他「小熊」。" } : one));
    if (old) await put(id, "m1", old);
    talk(sid, [["她", "寶貝～早安"], ["他", "早"], ["她", words], ...PAD]);
    setModel(p => kind(p) === "sum" ? JSON.stringify([item(content, [["T3", words]], old ? { correct: "M1" } : {})]) : "[]");
    const result = await runSummarizationPipeline(id, "林知澈"); assert.equal(result.success, true, result.error);
    return plain(await loadMemoryEntriesByType(id, "long_term"));
  };
  for (const him of ["林知澈", "知澈", "{{char}}", "阿澈", "澈澈", "小熊", "寶貝", "我"]) {
    for (const [words, content] of [["我最討厭你了 哼", `小滿討厭${him}`], ["不愛你了啦", `小滿不愛${him}了`], ["你這個討厭鬼", `小滿覺得${him}是討厭鬼`], ["我最討厭你了 哼", `小滿覺得${him}很討厭`]]) {
      assert.deepEqual(await tell(words, content), [], `${words} → ${content}`);
      assert.deepEqual(await tell(words, content, `小滿喜歡${him}`), [`小滿喜歡${him}`], `舊的不能換掉：${content}`);
    }
    for (const [words, content] of [["我討厭你抽菸", `小滿討厭${him}抽菸`], ["我認真講 我現在很討厭你", `小滿現在很討厭${him}`], ["我是認真的 我不愛你了", `小滿不愛${him}了`]])
      assert.deepEqual(await tell(words, content), [content], `${words} → ${content}`);
  }
  // 別人、別的東西照舊
  for (const [words, content] of [["我討厭林知恩", "小滿討厭林知恩"], ["我討厭我老闆", "小滿討厭她老闆"], ["我不喜歡熊", "小滿不喜歡熊"], ["我討厭林知澈的妹妹", "小滿討厭林知澈的妹妹"]]) assert.deepEqual(await tell(words, content), [content], content);
});

test("3 看名字：認得出別人，常見的詞和食物不誤認", async () => {
  const { otherName } = await import("../../lib/memory-calls"), { toldByOthers } = await import("../../lib/memory-stance");
  for (const text of "阿凱養了一隻狗|怡君不吃牛|志明搬到台南|林小美離職了|Kevin很喜歡吃牛肉|圓圓姐不怕打雷|聽說佩佩懷孕了|雅婷的貓不吃罐頭|豆豆不吃罐頭|柏翰還是單身|諾諾對塵蟎過敏".split("|")) assert.ok(otherName(text), text);
  for (const text of "超愛草莓|最近迷上爬山|常常失眠|晚上睡不著|小時候住台中|小孩都很怕|老是忘記帶傘|香菜不吃|芋頭不吃|義大利麵不吃|英文不好|剛剛才到家|明年想去日本|家人都在台中|頭髮剛剪|剛睡醒|好想吃火鍋".split("|")) assert.equal(otherName(text), "", text);
  assert.equal(otherName("小滿超愛草莓", ["小滿"]), "");
  for (const text of ["我媽跟親戚說我在醫院上班", "同事都以為我單身", "佩佩說我很會煮"]) assert.ok(toldByOthers(text), text);
  for (const text of ["昨天跟同事說我要離職", "我跟我媽說我在醫院上班", "老師說我可以免考", "我媽說我小時候怕狗"]) assert.ok(!toldByOthers(text), text);
});

test("換到別的地方上班：舊的那間換掉；前面先講別人辭職也一樣", async () => {
  for (const words of ["我換到書店上班了", "佩佩辭職了 我也換到書店上班了"]) assert.deepEqual(plain((await say(words, "小滿換到書店上班了", { old: "小滿在銀行上班" })).all), ["小滿換到書店上班了"], words);
  assert.deepEqual(plain((await say("我換到靠窗的位子了", "小滿換到靠窗的位子了", { old: "小滿在銀行上班" })).all), ["小滿在銀行上班", "小滿換到靠窗的位子了"]);
});

test("名字是別的角色、或舊記憶寫明是朋友同事的：當成別人，不換掉她的", async () => {
  const { createCharacter, loadCharacters, saveCharacters } = await import("../../lib/character-storage"), { peopleIn } = await import("../../lib/memory-calls");
  assert.deepEqual(peopleIn(["小滿的同事米亞離職了", "諾拉是小滿的大學同學", "小滿的朋友Mia要結婚了"]), ["米亞", "諾拉", "Mia"]);
  assert.deepEqual(peopleIn(["小滿喜歡香菜", "香菜是小滿的最愛", "小滿跟同事一起吃飯", "小滿的同事感冒了", "小滿的朋友懷孕了", "小滿的妹妹最近在準備考試", "小滿的朋友週六要來", "小滿的老闆突然要求加班", "小滿的同事送了蛋糕", "小滿的老闆很討厭"]), []);
  for (const known of ["小滿的同事米亞離職了", "米亞是小滿的大學同學", "角色"]) {
    const { id, sid } = person(); await put(id, "m1", "小滿養了一隻貓");
    if (known === "角色") saveCharacters([...loadCharacters(), { ...createCharacter({ name: "米亞", persona: "", avatar: null, tags: [] } as never), id: "mia" } as never]); else await put(id, "k", known);
    talk(sid, [["她", "米亞養了一隻狗"], ...PAD]);
    const all = plain(await summarize(id, [item("小滿養了一隻狗", [["T1", "米亞養了一隻狗"]], { correct: "M1" })]));
    assert.ok(all.includes("小滿養了一隻貓") && !all.includes("小滿養了一隻狗"), known);
  }
});
