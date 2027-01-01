"use client";

// 設定 › 更新紀錄：每版改了什麼，新的在上，往下分批顯示。
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/primitives";
import { allNews, newsByDay } from "@/lib/whats-new";

const BATCH = 12;

export function NewsList({ lines }: { lines: string[] }) {
    return <ul>{lines.map(text => <li key={text}>{text}</li>)}</ul>;
}

export function WhatsNewPage() {
    const [shown, setShown] = useState(BATCH);
    const news = allNews();
    if (!news.length) return <EmptyState message="還沒有更新紀錄。" />;
    return (
        <div className="float-update float-news">
            {newsByDay(news.slice(0, shown)).map(({ day, entries }) => (
                <section key={day} className="settings-section">
                    <h3 className="settings-menu-section-title">{day}</h3>
                    {entries.map(entry => (
                        <div key={entry.version} className="float-update-news">
                            <p className="menu-label">{entry.version} 版</p>
                            <NewsList lines={entry.lines} />
                        </div>
                    ))}
                </section>
            ))}
            {news.length > shown && <Button variant="outline" onClick={() => setShown(count => count + BATCH)}>看更早的</Button>}
        </div>
    );
}
