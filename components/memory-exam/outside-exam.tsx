"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/** 測驗小框裡不掛 App 的背景元件：它們會讀寫使用者真的資料 */
export function OutsideExam({ children }: { children: ReactNode }) {
  return usePathname() === "/memory-exam" ? null : children;
}
