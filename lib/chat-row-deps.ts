/**
 * 聊天室訊息列的重畫判斷：deps 逐項 Object.is 相同就沿用上次畫好的那一列。
 * 列裡用到、會影響畫面的值都要放進 deps；少放一項，那一列就會停在舊畫面。
 */
export function sameRowDeps(prev: { deps: readonly unknown[] }, next: { deps: readonly unknown[] }): boolean {
    if (prev.deps.length !== next.deps.length) return false;
    for (let i = 0; i < prev.deps.length; i += 1) {
        if (!Object.is(prev.deps[i], next.deps[i])) return false;
    }
    return true;
}
