-- LINE Bot 佇列與擁有者設定（float 小手機）
-- 執行位置：Supabase Dashboard → SQL Editor → New query → 貼上整段 → Run
-- 適用專案：與手機雲端備份同一個 Supabase 專案（設定 → 雲服務部署 → 備份裡填的那個）
-- 這兩個表只服務「你這一台小手機」：每個部署用自己的 Supabase，互不相通。
-- 欄位與 app/api/line/route.ts 逐項對過：id 是文字主鍵（webhookEventId）、
-- line_bot_config 的 id 固定為 'default'（route 用 id=eq.default 讀寫）。
-- 執行前請確認：雲端備份設定裡的 Service Role Key 是同一專案的 service_role key，
-- 否則伺服器寫不進來（會顯示「佇列不可用」）。

-- ── 1. 訊息佇列：webhook 收到、還沒回覆的 LINE 訊息 ─────────────────────
create table if not exists public.line_inbox (
    id text primary key,              -- webhookEventId；缺失時 route 用時間戳＋replyToken 合成
    user_id text not null,            -- LINE 傳訊者的 userId（U 開頭）
    reply_token text,                 -- 回覆用 token，1 分鐘有效、只能用一次
    event_type text not null default 'message',  -- message / follow
    message_type text not null default 'text',   -- text / image / sticker…（v1 只回文字）
    message_text text not null default '',       -- 文字內容；非文字事件是佔位描述
    event_timestamp_ms bigint not null default 0, -- LINE 事件時間戳（毫秒）
    status text not null default 'pending',      -- pending / processing / done / failed / ignored（ignored：非白名單，只留記錄不回覆）
    payload jsonb not null default '{}'::jsonb,  -- 原始 webhook 事件（群組／聊天室的 target 從這裡取）
    result_note text,                 -- 處理備註（失敗原因）
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- 只讓 service_role 寫入／讀取；不要開 anon 權限（不要在 RLS 開 public 存取）。
alter table public.line_inbox enable row level security;
do $$
begin
    if not exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'line_inbox' and policyname = 'line_inbox service_role only'
    ) then
        create policy "line_inbox service_role only"
            on public.line_inbox
            for all
            to service_role
            using (true)
            with check (true);
    end if;
end $$;

-- 手機輪詢「待回覆」又快又便宜
create index if not exists line_inbox_pending_idx
    on public.line_inbox (created_at)
    where status = 'pending';

-- 更新時自動刷新 updated_at（route 用它找回超過 10 分鐘卡在 processing 的訊息）
create or replace function public.line_inbox_touch_updated_at()
returns trigger as $$
begin
    new.updated_at = now();
    return new;
end;
$$ language plpgsql;

drop trigger if exists line_inbox_touch_updated_at on public.line_inbox;
create trigger line_inbox_touch_updated_at
    before update on public.line_inbox
    for each row execute function public.line_inbox_touch_updated_at();

-- ── 2. Bot 設定：擁有者 userId 與白名單（單列，id 固定為 'default'） ─────
create table if not exists public.line_bot_config (
    id text primary key,              -- 永遠只用 'default'
    owner_user_id text,               -- 擁有者 userId；第一位傳訊的人自動鎖定
    whitelist text[] not null default '{}',  -- 額外允許的 userId
    updated_at timestamptz not null default now()
);

alter table public.line_bot_config enable row level security;
do $$
begin
    if not exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'line_bot_config' and policyname = 'line_bot_config service_role only'
    ) then
        create policy "line_bot_config service_role only"
            on public.line_bot_config
            for all
            to service_role
            using (true)
            with check (true);
    end if;
end $$;

-- 先建一列空設定（擁有者尚未鎖定）；之後由 webhook 自動寫入擁有者。
insert into public.line_bot_config (id, owner_user_id, whitelist)
values ('default', null, '{}')
on conflict (id) do nothing;

-- ── 3. 舊訊息清理（可選）：避免佇列無限長大 ───────────────────────────
-- 每天清一次 7 天前已處理的訊息。沒有裝 pg_cron 也可以跳過這段，
-- 手機端只讀 pending，舊資料不會影響回覆。
-- select cron.schedule('line-inbox-cleanup', '0 4 * * *', $$
--     delete from public.line_inbox
--     where status in ('done', 'failed', 'ignored') and created_at < now() - interval '7 days';
-- $$);
