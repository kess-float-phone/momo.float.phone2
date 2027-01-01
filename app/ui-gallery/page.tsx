import { notFound } from "next/navigation";
import { UiGallery } from "@/components/dev/ui-gallery";

/** 共用元件展示頁，只給開發和介面驗收用：npm run dev 後開 /ui-gallery。正式站是 404 */
export default function UiGalleryPage() {
  if (process.env.NODE_ENV === "production" && process.env.UI_GALLERY !== "1") notFound();
  return <UiGallery />;
}
