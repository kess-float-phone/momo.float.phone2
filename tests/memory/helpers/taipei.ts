// 有些測試的答案寫的是「裝置在台北」時的日期和鐘點，換了時區當然不一樣。點名的那幾條固定在台北跑，同一個檔的其他測試照舊跟著時區跑。
import { afterEach, beforeEach } from "node:test";

export function onTaipeiDevice(...names: string[]): void {
    const own = process.env.TZ;
    beforeEach(t => { if (names.some(name => (t as { name: string }).name.startsWith(name))) process.env.TZ = "Asia/Taipei"; });
    afterEach(() => { if (own === undefined) delete process.env.TZ; else process.env.TZ = own; });
}
