"use client";

import { useState, type ReactNode } from "react";
import { BookOpen, Cloud, Loader2, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { Alert, BottomSheet, Button, ConfirmDialog, EmptyState, IconButton, Input, LinkButton, PageShell, ProgressBar, Select, Slider, StatusTag, Tag, Textarea, Toggle } from "@/components/ui";
import { ContentDialog } from "@/components/ui/modal";
import { HeaderAction } from "@/components/ui/header-action";
import { SettingIcon, SettingRow } from "@/components/ui/setting-row";

// 直接用正式的共用元件，不另外做展示版。改了 styles/tokens.css、components.css 或 components/ui，來這一頁一次看完所有變體。
// ?dark=1 深色；?w=320 窄螢幕。介面驗收（scripts/qa/ui/ui-audit.cjs）也會開這一頁量。
const LONG = "一個名字很長很長、長到一行一定放不下的設定項目";
const VARIANTS = ["primary", "success", "danger", "ghost", "outline", "soft-action", "soft-danger"] as const;
const nothing = () => {};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2 className="card-section-label ts-13">{title}</h2>{children}</section>;
}

export function UiGallery() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  const [level, setLevel] = useState(40);
  const [open, setOpen] = useState<"" | "confirm" | "danger" | "content" | "sheet">("");
  const close = () => setOpen("");
  const menu = [{ label: "編輯", icon: Pencil, run: nothing }, { label: "刪除", icon: Trash2, run: () => setOpen("danger") }];
  return (
    <div className="phone-shell-wrap" id="ui-gallery">
      <main className="phone-shell app-open-shell" data-app="settings" data-system-glass="" data-home-glass="sky">
        <div className="phone-wallpaper" />
        <section className="phone-app-pane" data-ui-surface="settings">
          <PageShell title="共用元件" onBack={nothing} rightAction={<HeaderAction label="新增" items={[{ label: "新增一個", icon: Plus, onSelect: nothing }, { label: "匯入", icon: Upload, onSelect: nothing }]} />}>
            <div className="settings-inner flex flex-col gap-4">
              <Group title="設定列">
                <div className="menu-group">
                  <SettingRow icon={<SettingIcon kind="line" icon={Cloud} />} label="開關" desc="按下去馬上生效" checked={on} onChange={setOn} />
                  <SettingRow icon={<SettingIcon kind="line" icon={BookOpen} />} label="進下一頁" desc="整列都能按" value="3 組" onClick={nothing} />
                  <SettingRow label="一筆資料" desc="編輯、刪除收在「⋯」" checked={off} onChange={setOff} menu={menu} />
                  <SettingRow label="不能用" checked={false} onChange={nothing} disabled />
                  <SettingRow label={LONG} desc={`${LONG}，說明也很長，要自己折行，不能把右邊擠掉`} value="999,999" checked={on} onChange={setOn} menu={menu} />
                  <SettingRow label="右邊放按鈕"><Button variant="outline">測試</Button></SettingRow>
                </div>
              </Group>
              <Group title="按鈕（大）">
                <div className="g-card p-4 flex flex-col gap-3">
                  {VARIANTS.map(name => <Button key={name} variant={name}>{name}</Button>)}
                  <Button variant="primary" disabled>不能按</Button>
                  <Button variant="primary" disabled><Loader2 size={16} className="animate-spin" />處理中</Button>
                  <Button variant="outline"><Plus size={16} />圖示和字</Button>
                  <Button variant="outline">{LONG}</Button>
                </div>
              </Group>
              <Group title="按鈕（小）">
                <div className="g-card p-4"><div className="flex flex-wrap items-center gap-4">
                  <Button className="ui-btn-small" variant="primary">確定</Button>
                  <Button className="ui-btn-small" variant="outline"><Upload size={14} />匯入</Button>
                </div></div>
              </Group>
              <Group title="圖示按鈕">
                <div className="g-card p-4"><IconButton icon={Plus} aria-label="新增" /></div>
              </Group>
              <Group title="文字按鈕">
                <div className="g-card p-4"><LinkButton icon={Pencil}>文字按鈕</LinkButton></div>
              </Group>
              <Group title="輸入和選擇">
                <div className="g-card p-4 flex flex-col gap-3">
                  <Input placeholder="一行文字" aria-label="一行文字" />
                  <Textarea placeholder="很多行" aria-label="很多行" />
                  <Select aria-label="下拉" defaultValue="a"><option value="a">第一個</option><option value="b">{LONG}</option></Select>
                  <Slider label="比例" value={level} displayValue={`${level}%`} onChange={event => setLevel(Number(event.target.value))} />
                  <div className="flex gap-3"><Toggle checked={on} onChange={setOn} label="開著" /><Toggle checked={off} onChange={setOff} label="關著" /></div>
                </div>
              </Group>
              <Group title="標籤和提示">
                <div className="g-card p-4 flex flex-col gap-3">
                  <div className="flex flex-wrap gap-2"><Tag>標籤</Tag><Tag variant="muted">次要</Tag><StatusTag>狀態</StatusTag><StatusTag variant="success">完成</StatusTag><StatusTag variant="warning">注意</StatusTag></div>
                  <Alert variant="success">存好了</Alert>
                  <Alert variant="danger">{LONG}，請再試一次</Alert>
                  <ProgressBar value={level} />
                </div>
              </Group>
              <Group title="彈窗">
                <div className="g-card p-4 flex flex-wrap gap-3">
                  <Button variant="outline" onClick={() => setOpen("confirm")}>確認彈窗</Button>
                  <Button variant="outline" onClick={() => setOpen("danger")}>危險彈窗</Button>
                  <Button variant="outline" onClick={() => setOpen("content")}>表單彈窗</Button>
                  <Button variant="outline" onClick={() => setOpen("sheet")}>底部面板</Button>
                </div>
              </Group>
              <Group title="空白狀態"><EmptyState icon={BookOpen} message="這裡還沒有東西，加一個就會出現在這裡。" action={<Button variant="primary"><Plus size={16} />新增</Button>} /></Group>
            </div>
            {open === "confirm" ? <ConfirmDialog title="要套用嗎？" message="套用後馬上生效，之後隨時可以改回來。" onConfirm={close} onCancel={close} /> : null}
            {open === "danger" ? <ConfirmDialog title="確認刪除？" message="裡面的 3 個子項目會一起刪掉，刪掉後找不回來。" icon={Trash2} variant="danger" confirmLabel="確認刪除" onConfirm={close} onCancel={close} /> : null}
            {open === "content" ? <ContentDialog title="改名字" onConfirm={close} onCancel={close}><Input aria-label="名字" placeholder="新的名字" /></ContentDialog> : null}
            {open === "sheet" ? <BottomSheet title="選一個" onClose={close} onDone={close}><div className="menu-group"><SettingRow label="第一個" onClick={close} /><SettingRow label="第二個" onClick={close} /></div></BottomSheet> : null}
          </PageShell>
        </section>
      </main>
    </div>
  );
}
