// 記憶測驗正在跑：這段時間自動整理先不送，測驗用掉的次數才算得準。單獨一個檔，整理那邊讀它不會載進整套測驗。
let active = false;
export const isExamRunning = (): boolean => active;
export const setExamRunning = (value: boolean): void => { active = value; };
