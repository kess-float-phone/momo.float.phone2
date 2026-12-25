"use client";

import { useSyncExternalStore } from "react";

/** App 內頁現在是不是深色（跟 CSS 用的條件同一個） */
export const isNight = () => document.documentElement.dataset.floatTheme === "dark" && document.documentElement.dataset.floatDark === "app";

const watch = (onChange: () => void) => {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-float-theme", "data-float-dark"] });
    return () => observer.disconnect();
};

export const useNight = () => useSyncExternalStore(watch, isNight, () => false);
