// 向量幾乎一樣時，哪些是同一件事、哪些不是。向量全部設成一樣，只看文字這一關。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { findDuplicate } from "../../lib/memory-scoring";
import { readNumber, saysDifferentThing } from "../../lib/memory-same-thing";

const embedding = [1, 0];
const merges = (next: string, old: string) => findDuplicate({ content: next, embedding }, [{ content: old, embedding }], ["小美"]) === 0;

// 兩個方向都不能併
const DIFFERENT: Record<string, Array<[string, string]>> = {
    時刻: [["約好下午三點在車站見面", "約好下午四點在車站見面"], ["約晚上七點吃飯", "約晚上七點半吃飯"], ["早上八點開會", "晚上八點開會"], ["鬧鐘設 7:15", "鬧鐘設 7:45"]],
    星期: [["小美週三考試", "小美週五考試"], ["禮拜二要看牙醫", "星期四要看牙醫"], ["這週六去看展", "下週六去看展"], ["每週一上瑜伽課", "每週日上瑜伽課"]],
    日期: [["小美的生日是八月六日", "小美的生日是六月八日"], ["她的生日是8月6號", "她的生日是8月16號"], ["1/23 要考試", "12/3 要考試"], ["2025/3/5 開始交往", "2026/3/5 開始交往"], ["三月搬家", "五月搬家"], ["昨天去看醫生", "明天去看醫生"], ["去年去了日本", "今年去了日本"]],
    數量: [["她有兩個弟弟", "她有三個弟弟"], ["房租一萬五千元", "房租一萬八千元"], ["她二十三歲", "她二十四歲"], ["考了 85 分", "考了九十分"], ["養了一隻貓", "養了兩隻貓"], ["版本 3.5 比較好", "版本 35 比較好"]],
    好惡: [["小美喜歡香菜", "小美討厭香菜"], ["小美愛吃辣", "小美不愛吃辣"], ["她怕狗", "她喜歡狗"], ["覺得這部電影好看", "覺得這部電影難看"]],
    取消與打算: [["答應小美去看海", "取消跟小美去看海"], ["小美打算離職", "小美離職了"], ["小美以前住台北", "小美住台北"], ["她想養貓", "她養了貓"], ["約好週六看電影", "週六看電影改期了"], ["夢到一起去海邊", "一起去海邊"], ["如果考上就請客", "考上就請客了"], ["她還沒寄出履歷", "她寄出履歷了"], ["她別再熬夜了", "她又熬夜了"]],
    人名: [["陸聞川送她一條項鍊", "許野送她一條項鍊"], ["和小花一起去看電影", "和小雨一起去看電影"], ["同事阿哲搬到高雄", "同事阿凱搬到高雄"], ["小美的媽媽生日是 3/5", "小美生日是 3/5"], ["許野喜歡黑咖啡", "喜歡黑咖啡"], ["我喜歡貓", "她喜歡貓"], ["許野送陸聞川一本書", "陸聞川送許野一本書"], ["姊姊要結婚了", "妹妹要結婚了"], ["Amy 是她的主管", "Eva 是她的主管"]],
    專有名詞: [["小美的貓叫糯米", "小美的貓叫湯圓"], ["她住在板橋", "她住在三重"], ["最喜歡的歌是晴天", "最喜歡的歌是稻香"], ["她在台積電上班", "她在聯發科上班"], ["對花生過敏", "對海鮮過敏"], ["她的暱稱是🐱", "她的暱稱是🐶"], ["左手受傷了", "右手受傷了"], ["買了紅色的圍巾", "買了藍色的圍巾"], ["四川菜很好吃", "五月天很好聽"]],
};
// [舊, 新]：新的說的舊的都說過了，要併
const SAME: Array<[string, string]> = [
    ["小美的生日是 8/6", "小美生日是八月六號"], ["約好下午三點在車站見面", "說好下午3點在車站碰面"], ["約 15:00 見面", "約三點見面"], ["小美週三考試", "小美星期三要考試"],
    ["小美喜歡無糖綠茶", "小美最喜歡喝無糖的綠茶"], ["小美不喜歡香菜", "她討厭吃香菜"], ["小美的貓叫糯米", "小美養了一隻貓叫糯米"], ["小美養了一隻貓，名字叫糯米", "她的貓咪叫糯米"],
    ["小美跟我一起去看海", "我和小美一起去看了海"], ["12/20 一起去看電影", "今天（12/20）一起去看了電影"], ["小美有兩個弟弟", "她有2個弟弟"], ["答應小美週六去看海", "我答應小美週六去看海"],
    ["小美搬到高雄了", "小美搬去高雄"], ["小美考試很緊張，睡不好", "小美睡不好，考試很緊張"], ["她覺得很難過", "小美真的好難過"], ["房租一萬五千元", "房租 15000 元"], ["小美怕狗", "小美很害怕狗狗"],
    ["今天和小花一起去看恐怖電影，嚇到尖叫", "今天和小花一起去看了恐怖電影"], ["小美說她想去日本", "小美說自己想要去日本"], ["她今天有一點累", "她今天很累"],
];

for (const [kind, pairs] of Object.entries(DIFFERENT)) test(`不同的事不併：${kind}`, () => {
    const lost = pairs.flatMap(([a, b]) => [[a, b], [b, a]]).filter(([old, next]) => merges(next, old));
    assert.deepEqual(lost, []);
});

test("同一件事換個說法照樣併，不會越存越多", () => {
    assert.deepEqual(SAME.filter(([old, next]) => !merges(next, old)), []);
});

test("新的那條多講了一件事：另外存，不會整句不見", () => {
    assert.ok(!merges("小美的貓叫糯米，今天三歲了", "小美的貓叫糯米"));
    assert.ok(!merges("12/20 晚上七點一起去看電影", "一起去看電影"));
    // 反過來，舊的已經說得比較多：併掉不會少東西
    assert.ok(merges("一起去看電影", "12/20 晚上七點一起去看電影"));
});

test("中文數字", () => {
    assert.deepEqual(["十", "十二", "二十三", "一百零五", "一萬五千", "兩千", "二〇二六", "15"].map(readNumber), [10, 12, 23, 105, 15000, 2000, 2026, 15]);
});

test("長時間：40 件事各用不同說法講 12 次，每件都還在、條數不會跟著講的次數長", () => {
    const names = ["小花", "小雨", "阿凱", "阿哲", "佳穎"];
    const things = [
        ...names.map(name => [`小美的朋友${name}搬到台中`, `${name}`]), ...["香菜", "苦瓜", "榴槤", "青椒", "芹菜"].map(food => [`小美討厭${food}`, food]),
        ...["週一", "週二", "週三", "週四", "週五"].map(day => [`小美${day}要上瑜伽課`, day]), ...["兩點", "三點", "四點", "五點", "六點"].map(time => [`約好下午${time}在車站見面`, time]),
        ...["糯米", "湯圓", "麻糬", "芋圓", "布丁"].map(name => [`小美的貓叫${name}`, name]), ...["一月", "二月", "三月", "四月", "五月"].map(month => [`小美${month}要考試`, month]),
        ...["晴天", "稻香", "安靜", "軌跡", "彩虹"].map(song => [`小美最喜歡的歌是${song}`, song]), ...["台北", "台南", "高雄", "花蓮", "嘉義"].map(city => [`小美的媽媽住在${city}`, city]),
    ];
    const say = [(s: string) => s, (s: string) => s.replace("小美", "她"), (s: string) => `${s}了`, (s: string) => s.replace("小美", "小美說她"), (s: string) => s.replace(/叫/, "名字叫"), (s: string) => `其實${s}`,
        (s: string) => s.replace("討厭", "很討厭吃"), (s: string) => s.replace(/週(.)/, "星期$1"), (s: string) => s.replace("約好", "說好"), (s: string) => s.replace("見面", "碰面"), (s: string) => `${s}呢`, (s: string) => s.replace("喜歡", "愛")];
    const kept: Array<{ content: string; embedding: number[] }> = [];
    for (let round = 0; round < 12; round++) for (const [index, [text]] of things.entries()) {
        const content = say[(round + index) % say.length](text);
        // 同一類的向量全部一樣：真的向量對「糯米／湯圓」「三點／四點」也幾乎分不出來
        const vector = Array.from({ length: 8 }, (_, i) => Number(i === Math.floor(index / 5)));
        if (findDuplicate({ content, embedding: vector }, kept, ["小美"]) < 0) kept.push({ content, embedding: vector });
    }
    assert.deepEqual(things.filter(([, key]) => !kept.some(entry => entry.content.replace(/星期/g, "週").includes(key))), [], "有事情不見了");
    assert.ok(kept.length <= things.length * 1.25, `40 件事講了 480 次，存了 ${kept.length} 條`);
    if (process.env.KIT_LOG) console.log(`存了 ${kept.length} 條\n${kept.map(entry => entry.content).join("\n")}`);
});

test("MX14、MX15 中午 12:30 和半夜 00:30、−300 和 300 是兩件事；換個寫法的同一件照舊合併", () => {
    const apart = (a: string, b: string) => [saysDifferentThing(a, b), saysDifferentThing(b, a)];
    assert.deepEqual(apart("我在 12:30 出門", "我在 00:30 出門"), [true, true]); assert.deepEqual(apart("帳戶餘額 −300 元", "帳戶餘額 300 元"), [true, true]);
    for (const [a, b] of [["我在 12:30 出門", "我中午12:30出門"], ["我在 12:30 出門", "我在12點半出門"], ["凌晨12:30睡著", "00:30睡著"], ["晚上12:30睡著", "12:30睡著"], ["帳戶餘額 −300 元", "帳戶餘額 -300 元"]]) assert.deepEqual(apart(a, b), [false, false], a);
});
