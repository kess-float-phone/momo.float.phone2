/** 原圖等比鋪滿。只在有水平裁切餘量時右移臉部，永遠從最上方開始顯示。 */
export function photoPosition(photo: { ratio: number; faceX: number }, frame: { w: number; h: number }): string {
    const width = Math.max(frame.w, frame.h * photo.ratio);
    const extra = width - frame.w;
    if (extra < 1) return "50% top";
    // 方形頭像只裁掉靠右的餘量，避免將膚色相近的背景誤判為偏右的臉。
    const face = photo.ratio <= 1.1 && photo.faceX < 0.72 ? Math.min(0.5, photo.faceX) : photo.faceX;
    const offset = face * width - frame.w * 0.566;
    return `${Math.max(0, Math.min(1, offset / extra)) * 100}% top`;
}
