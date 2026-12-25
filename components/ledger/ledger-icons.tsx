// components/ledger/ledger-icons.tsx — 記帳的線條圖示，照設計圖描的（lucide 的比例和細節和圖上不一樣）。
import type { ReactNode } from "react";

export type LedgerIconProps = { size?: number; strokeWidth?: number };

/** 座標是設計圖上的像素（54 格＝24.5px），線粗 2.4 等於畫面上約 1.1px */
const draw = (paths: ReactNode, viewBox = "0 0 54 54", line = 2.4) => function LedgerIcon({ size = 24.5, strokeWidth = line }: LedgerIconProps) {
  return (
    <svg width={size} height={size} viewBox={viewBox} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>
  );
};
const dots = (points: [number, number][], r: number) => points.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill="currentColor" stroke="none" />);

export const BowlIcon = draw(<>
  {[0, 8.8, 17.6].map(x => <path key={x} d={`M${18.4 + x} 7.2c-1.4 1.9-2.2 3.3-1.5 5.3.7 2 2 3.1 1.9 5.1-.1 1.5-.6 2.4-1.1 3.9`} />)}
  <path d="M7.3 27h39.6c.7 0 1.1.4 1 1.1C47.4 36 42.6 42.2 35.3 45v3H18.6v-3C11.3 42.2 6.5 36 6.2 28.1c0-.7.4-1.1 1.1-1.1Z" strokeLinejoin="miter" />
</>);
export const BusIcon = draw(<>
  <rect x="8" y="12" width="36.4" height="31.6" rx="5" />
  <path d="M8 18.6h36.4M8 33.2h36.4M12.2 44v2.1a1.9 1.9 0 0 0 3.8 0V44M36.6 44v2.1a1.9 1.9 0 0 0 3.8 0V44" />
  <path d="M15 38h1.6M35.9 38h1.6" strokeWidth="3.8" />
</>, "-.8 0 54 54");
export const BagIcon = draw(<>
  <path d="M18 22v-8.4a7.6 7.6 0 0 1 15.2 0V22" strokeLinecap="butt" />
  <path d="M11.4 17.1h28.4c1.5 0 2.3.8 2.5 2.2l2.5 25.2c.2 2.6-1.4 4.4-3.8 4.4H10.2c-2.4 0-4-1.8-3.8-4.4l2.5-25.2c.2-1.4 1-2.2 2.5-2.2Z" />
</>, "-1.3 0 54 54");
export const PadIcon = draw(<>
  <path d="M14 15.4h26.2c4.4 0 6.6 2.8 7 7l1.4 14.4c.4 4.4-2.1 7.2-5.4 7.2-4.2 0-5.7-2.4-7.7-5.7-1.4-2.3-2-3.3-3.9-3.3h-9.2c-1.9 0-2.5 1-3.9 3.3-2 3.3-3.5 5.7-7.7 5.7-3.3 0-5.8-2.8-5.4-7.2L6.9 22.4c.4-4.2 2.7-7 7.1-7Z" />
  <path d="M13.3 25.6h7.4M17 21.9v7.4" />
  {dots([[36.5, 22.5], [39.5, 25.1], [32.6, 26.7], [35.2, 28.8]], 1.6)}
</>);
export const HouseIcon = draw(<>
  <path d="M5.7 27.2 25.6 9.4c.7-.6 1.4-.6 2.1 0l19.9 17.8M6 27.3h3.6M47.4 27.3h-3.6" />
  <path d="M9.8 27v16.9c0 2.3 1.3 3.7 3.5 3.7h8.2V36c0-2.1 1-3.1 3-3.1h4.3c2 0 3 1 3 3.1v11.6H40c2.2 0 3.6-1.4 3.6-3.7V27" strokeLinecap="butt" />
</>, "-.4 0 54 54");
export const MoreIcon = draw(<>
  <circle cx="28" cy="28" r="20.7" />
  {dots([[19.5, 28.1], [28.2, 28.1], [36.9, 28.1]], 2.1)}
</>, "1 0 54 54");
export const WalletIcon = draw(<>
  <path d="M42.8 18.6v-5.2c0-2-1.2-3.2-3.2-3.2H11.8c-3 0-5 1.8-5 4.4s2 4.4 5 4.4h31.4c2.6 0 4 1.4 4 4v18.6c0 2.6-1.4 4-4 4H11.8c-3 0-5-1.8-5-4.6V14.6" />
  <path d="M47.2 27.6H38a4.7 4.7 0 0 0 0 9.4h9.2" />
</>);
export const PencilIcon = draw(
  <path d="m2.4 28.6.5-6.2L20.8 4.7a4.5 4.5 0 0 1 6.9 5.9L9.2 27.8ZM20.4 5.6l5.3 5.3" />, "0 0 31 31", 1.9);
export const CalendarIcon = draw(<>
  <rect x="1.4" y="4.4" width="30.6" height="27" rx="3.2" />
  <path d="M1.4 13.4H32M8.7 1.3v6.1M24.5 1.3v6.1" strokeLinecap="butt" />
</>, "0 0 33.4 33.4", 2.1);
export const PlusIcon = draw(<path d="M14 1v26M1 14h26" strokeLinecap="butt" />, "0 0 28 28", 1.95);
