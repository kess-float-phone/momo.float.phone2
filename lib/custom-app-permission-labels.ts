// 自定義 APP 許可權的中文文案（應用市場詳情、安裝確認、執行器選單等共用）。
// 單一來源，避免多處各抄一份導致漂移。
// 注意：這裡必須覆蓋 CustomAppPermission 全集——沒有文案的許可權會在安裝彈窗
// 顯示英文原串，使用者無法理解自己在授權什麼。

export const PERMISSION_LABELS: Record<string, string> = {
  "app.data.read": "讀取本 APP 私有資料",
  "app.data.write": "寫入本 APP 私有資料",
  "app.assets.read": "讀取本 APP 資原始檔",
  "app.manifest.read": "讀取本 APP 清單資訊",
  "ai.generate": "呼叫模型生成內容",
  "ai.generateImage": "呼叫模型生成圖片",
  "ai.chat": "自由呼叫對話模型",
  "ai.embed": "呼叫向量嵌入模型",
  "ai.classify": "呼叫文本分類模型",
  "network.fetch": "聯網訪問外部伺服器（APP 可將讀到的資料傳送出去）",
  "voice.tts": "呼叫語音合成（消耗你的語音額度）",
  "voice.stt": "使用語音識別",
  "voice.clone": "克隆音色（消耗你的語音額度）",
  "voice.readProfiles": "讀取語音配置列表（不含金鑰）",
  "user.profile.read": "讀取使用者暱稱與頭像",
  "user.persona.read": "讀取使用者人設",
  "user.preferences.read": "讀取使用者偏好設定",
  "chat.read": "讀取聊天訊息",
  "chat.read.background": "後臺監聽聊天訊息",
  "chat.write": "寫入聊天記錄",
  "chat.sendMessage": "以使用者身份傳送聊天訊息",
  "chat.sendCard": "向聊天室傳送 APP 卡片",
  "chat.requestReply": "請求角色在聊天室回覆",
  "chat.contacts.write": "修改聊天聯絡人狀態",
  "chat.tools": "在生成中使用聊天工具",
  "characters.read": "讀取角色基礎資訊",
  "characters.state.read": "讀取角色狀態",
  "characters.state.write": "修改角色狀態",
  "characters.relations.read": "讀取角色關係",
  "calendar.read": "讀取日曆日程",
  "calendar.write": "寫入日曆日程",
  "world.read": "讀取世界書",
  "world.write": "寫入世界書",
  "world.activate": "啟停世界書條目",
  "memory.readCore": "讀取核心記憶",
  "memory.readLongTerm": "讀取長期記憶",
  "memory.readShortTerm": "讀取短期記憶",
  "memory.search": "檢索記憶",
  "memory.write": "寫入記憶",
  "memory.suggest": "提交記憶建議",
  "media.pick": "選擇本地圖片或檔案",
  "media.save": "儲存檔案到本地",
  "geo.read": "獲取你的當前位置",
  "geo.watch": "在 APP 開啟期間持續獲取你的位置",
  "notifications.read": "讀取本 APP 通知",
  "notifications.write": "寫入通知和桌面紅點",
  "tasks.schedule": "建立後臺定時任務",
  "ui.toast": "顯示提示",
  "ui.notification": "顯示通知",
  "ui.sms": "觸發簡訊介面",
  "ui.call": "觸發通話介面",
  "wallet.read": "讀取錢包餘額",
  "wallet.pay": "從錢包付款",
  "bridge.send": "通過現實橋向 iPhone 快捷指令回傳資料",
  "bridge.read": "讀取現實橋的手機狀態快照",
  "online.play": "多人聯機（與其他玩家即時互通，你的暱稱會展示給同房間玩家）",
};

export function permissionLabel(permission: string): string {
  return PERMISSION_LABELS[permission] ?? permission;
}

type ManifestWithNetwork = {
  network?: { allowedDomains?: string[] } | null;
} | null | undefined;

// network.fetch 是唯一能把 APP 讀到的資料送出裝置的通道，安裝/詳情頁必須
// 把 manifest 宣告的目標域名亮出來，讓使用者知道資料會流向哪裡。
export function permissionLabelWithContext(permission: string, manifest?: ManifestWithNetwork): string {
  if (permission === "network.fetch") {
    const domains = (manifest?.network?.allowedDomains ?? [])
      .map(domain => String(domain ?? "").trim())
      .filter(Boolean);
    if (domains.length > 0) {
      return `聯網訪問：${domains.join("、")}（APP 可將讀到的資料傳送到這些伺服器）`;
    }
  }
  return permissionLabel(permission);
}
