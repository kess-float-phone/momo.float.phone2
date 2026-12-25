export type Character = {
  id: string;
  name: string;
  avatar: string | null; // data URL 或外部 URL
  persona: string;       // 人設
  briefPersona?: string; // 簡量版人設：注入到同世界有關係角色的「角色關係」marker，供對方瞭解 TA（防 OOC）
  briefPersonaUpdatedAt?: string; // 簡介生成時間；早於 updatedAt 時編輯器提示「設定已更新，建議重新生成」
  wechatID?: string;     // 手機號格式的微訊號
  personality?: string;    // 角色性格
  timeZone?: string;       // IANA 時區，例如 America/New_York；空值表示跟隨系統時間
  tags?: string[];
  signatureImage?: string; // 簽名圖 data URL（只用來顯示署名，不進提示詞）；見 lib/signature-image.ts
  handwriting?: string;    // 筆跡 id，見 lib/handwriting.ts；沒有或不認得就用預設
  createdAt: string;
  updatedAt: string;

  // 畫布座標與渲染屬性
  canvasX?: number;
  canvasY?: number;
  canvasRot?: number;
  canvasZIndex?: number;
  polaroidStyle?: number; // 使用者選擇的拍立得樣式索引
  polaroidSize?: "random" | "small" | "medium" | "large";
  polaroidImageX?: number;
  polaroidImageY?: number;
  polaroidImageZoom?: number;
};

export type CanvasBgItem = {
  id: string;
  type: 'a4' | 'yellow-note' | 'blue-note' | 'torn' | 'grid' | 'scrap';
  x: number;
  y: number;
  rot: number;
  zIndex: number;
  worldId?: string; // 所屬世界畫布；預設 = 預設世界（存量資料零遷移）
};
