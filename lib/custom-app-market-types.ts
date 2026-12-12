import type { CustomAppManifest, CustomAppPermission } from "./custom-app-types";

export type CustomAppReviewStatus = "pending" | "approved" | "rejected";

export type CustomAppPackageKind = "floatapp" | "zip" | "html";

export type CustomAppMarketItem = {
  id: string;
  appId: string;
  name: string;
  version: string;
  changelog?: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  description?: string;
  iconDataUrl?: string;
  permissions: CustomAppPermission[];
  manifest: CustomAppManifest;
  packageUrl: string;
  /** 包內容 SHA-256（服務端計算，用於防原樣重傳倒賣；舊資料可能為空） */
  packageHash?: string;
  packagePath: string;
  packageKind: CustomAppPackageKind;
  packageSize: number;
  reviewStatus: CustomAppReviewStatus;
  installCount: number;
  likeCount: number;
  createdAt: string;
  updatedAt: string;
};
