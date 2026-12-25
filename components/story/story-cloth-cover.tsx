"use client";

/** 劇情的小書封：跟閱讀 App 同一批布面書。沒換過圖就燙角色名第一個字；換過的圖印在布面中間，四周留布邊。
 *  尺寸全部用封面寬的百分比，書頁右上、目錄、開書動效共用同一本。 */
export function StoryClothCover({ image, name }: { image?: string; name: string }) {
  return (
    <span className="story-cloth-cover" aria-hidden="true">
      {image
        ? <img src={image} alt="" />
        : <span className="story-cloth-mark">{Array.from(name.trim())[0] || "書"}</span>}
    </span>
  );
}
