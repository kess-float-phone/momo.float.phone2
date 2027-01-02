"use client";

import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { Toggle } from "./form";
import { RowMenu, type RowMenuItem } from "./row-menu";

/** 一列最前面的圖示。line：設定頁那種只有線；其他是圓框，color 給底色（變數，不寫死） */
export function SettingIcon({ icon: Icon, color, kind = "card" }: { icon: LucideIcon; color?: string; kind?: "line" | "card" | "chat" }) {
  return (
    <span className={{ line: "settings-row-icon", card: "card-icon", chat: "chat-info-icon" }[kind]} style={color ? { "--icon-color": color } as CSSProperties : undefined} aria-hidden="true">
      <Icon size={kind === "line" ? 19 : 22} strokeWidth={1.75} />
    </span>
  );
}

type SettingRowProps = Omit<HTMLAttributes<HTMLElement>, "onChange" | "onClick"> & {
  /** 左邊的圖示；沒有就不留位置 */
  icon?: ReactNode;
  label: ReactNode;
  /** 一句話說明 */
  desc?: ReactNode;
  /** 說明下面再一行（用量、提醒）；給整個元素 */
  note?: ReactNode;
  /** 右邊的目前狀態，放在箭頭或開關左邊 */
  value?: ReactNode;
  /** 整列可以按（進下一頁、打開視窗）；沒給 checked 時右邊自動有箭頭 */
  onClick?: () => void;
  /** 開關：給了這兩個，開關自動放在最右邊，馬上生效 */
  checked?: boolean;
  onChange?: (next: boolean) => void;
  /** 編輯、刪除收在「⋯」裡，放在開關左邊；刪除要在 run 裡先問 */
  menu?: RowMenuItem[];
  disabled?: boolean;
  /** 開關讀屏念的名稱；沒給就念標題。同一頁有同名的列（每個角色一列）才用 */
  toggleLabel?: string;
  /** 打開後才有的細項，放在這一列下面、跟文字對齊 */
  below?: ReactNode;
  /** 右邊要放別的（下拉、按鈕）才用；連開關最多三個 */
  children?: ReactNode;
};

/**
 * 設定頁的一列。新增設定只要給文字、資料和要做的事，大小、間距、位置都在這裡和共用樣式：
 *   開關      <SettingRow label desc checked onChange />
 *   進下一頁  <SettingRow label desc value onClick />
 *   一筆資料  <SettingRow label desc checked onChange menu={[編輯, 刪除]} />
 * 幾列包在 <div className="menu-group"> 裡就是一張卡片。
 */
export function SettingRow({ icon, label, desc, note, value, onClick, checked, onChange, menu, disabled, toggleLabel, children, below, className, ...rest }: SettingRowProps) {
  const hasToggle = checked !== undefined && onChange !== undefined;
  const title = typeof label === "string" ? label : undefined;
  const content = (
    <>
      {icon}
      <div className="menu-label-group">
        <span className="menu-label">{label}</span>
        {desc ? <span className="menu-desc">{desc}</span> : null}
        {note}
      </div>
      {value ? <span className="settings-row-status">{value}</span> : null}
      {children || menu || hasToggle || onClick ? (
        <div className="menu-right" onClick={onClick && (hasToggle || menu) ? event => event.stopPropagation() : undefined}>
          {children}
          {menu ? <RowMenu title={title ?? "這一項"} items={menu} /> : null}
          {hasToggle ? <Toggle checked={checked} onChange={onChange} disabled={disabled} label={toggleLabel ?? title} /> : onClick && !children ? <ChevronRight size={16} /> : null}
        </div>
      ) : null}
      {below}
    </>
  );
  const cls = className ? `menu-item ${className}` : "menu-item";
  // 右邊還有開關或「⋯」時，外層不能是按鈕（按鈕裡不能再有按鈕），按右邊也不會進下一頁
  return onClick && !hasToggle && !menu
    ? <button type="button" className={cls} onClick={onClick} disabled={disabled} {...rest}>{content}</button>
    : <div className={onClick ? `${cls} cursor-pointer` : cls} onClick={onClick} {...rest}>{content}</div>;
}
