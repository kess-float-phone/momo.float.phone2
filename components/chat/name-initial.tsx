/** 沒有頭像時用名字的第一個字（樣式在 styles/chat-list.css） */
export function NameInitial({ name }: { name?: string }) {
    return <span className="chat-list-initial" aria-hidden="true">{[...(name?.trim() || "？")][0].toUpperCase()}</span>;
}
