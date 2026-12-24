"use client";

import { useEffect, useState, type ReactNode } from "react";
import { nextPaint } from "@/lib/next-paint";

/** 內容很多的頁面：先讓頁面框（標題、返回鍵）出現，下一格再放內容，按下去才不會停住。 */
export function AfterPaint({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void nextPaint().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, []);
  return ready ? <>{children}</> : null;
}
