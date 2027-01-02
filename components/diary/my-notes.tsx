"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clock3, Eye, MoreHorizontal, Pencil, Trash2, WandSparkles } from "lucide-react";

import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { AutoResizingTextarea } from "@/components/ui/auto-resizing-textarea";
import { BottomSheet, ConfirmDialog } from "@/components/ui/modal";
import { NoOneHere } from "@/components/ui/no-one-here";
import { PageShell } from "@/components/ui/page-shell";
import { HeaderAction } from "@/components/ui/header-action";
import { SettingRow } from "@/components/ui/setting-row";
import { orderCharacters } from "@/lib/character-view";
import { loadCharacters } from "@/lib/character-storage";
import {
  loadMyNotes, loadPeekRecords, loadPeekSettings, MY_NOTES_EVENT, NOTE_BODY_MAX, NOTE_TITLE_MAX, NoteChangedError,
  PEEK_DELAY_MAX, PEEK_DELAY_MIN, refreshMyNotes, saveMyNote, updatePeekSettings, clampPeekDelay, type MyNote, type NoteText, type PeekRecord, type PeekSettings,
} from "@/lib/my-notes-storage";
import { deleteMyNote } from "@/lib/note-peek";
import { clipText } from "@/lib/clip-text";

const SKY = "/art/chat/sky-diary.webp";
const SKY_DARK = "/art/diary/sky-dark.webp";

const day = (iso: string) => new Date(iso).toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });
const moment = (iso: string) => new Date(iso).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/** base：打開編輯時的字。只寫回她改過的那一欄，別的分頁改的照留 */
type Draft = NoteText & { id?: string; base: NoteText };
const draftOf = ({ id, title, body }: NoteText & { id?: string }): Draft => ({ id, title, body, base: { title, body } });

export function MyNotes({ onBack, onNotice }: { onBack: () => void; onNotice?: (message: string) => void }) {
  const [notes, setNotes] = useState<MyNote[]>(() => loadMyNotes());
  const [records, setRecords] = useState<PeekRecord[]>(() => loadPeekRecords());
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleting, setDeleting] = useState<MyNote | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const refresh = useCallback(() => { setNotes(loadMyNotes()); setRecords(loadPeekRecords()); }, []);
  useEffect(() => {
    window.addEventListener(MY_NOTES_EVENT, refresh);
    // 別的分頁寫的、刪的、改的設定：打開和切回來時重讀；讀不到就先照原本的
    const reread = () => { if (!document.hidden) void refreshMyNotes().catch(() => undefined); };
    reread();
    document.addEventListener("visibilitychange", reread);
    return () => { window.removeEventListener(MY_NOTES_EVENT, refresh); document.removeEventListener("visibilitychange", reread); };
  }, [refresh]);

  const open = notes.find(note => note.id === openId);
  const seenBy = (noteId: string) => records.filter(record => record.noteId === noteId && record.state === "done");

  const leaveEditor = () => {
    const dirty = draft && (draft.title !== draft.base.title || draft.body !== draft.base.body);
    if (dirty) setDiscarding(true); else setDraft(null);
  };
  const saving = useRef(false);
  const save = async () => {
    if (!draft || saving.current) return;
    saving.current = true;
    try {
      const { id, ...text } = draft, saved = await saveMyNote(id ? { ...text, id } : text);
      if (!saved) { onNotice?.(draft.body.trim() ? "這篇已經刪掉了。" : "內文是空的，先寫一點。"); return; }
      setDraft(null);
      setOpenId(saved.id);
    } catch (error) {
      if (error instanceof NoteChangedError) {
        // 沒動過的那一欄換成現在存著的；改過的留著她的字，再按一次就照她的
        const { title, body } = error.current;
        setDraft(now => now && { ...now, title: now.title === now.base.title ? title : now.title, body: now.body === now.base.body ? body : now.body, base: { title, body } });
        onNotice?.("別的分頁也改了這一篇，還沒有存。再按一次儲存，就換成你現在寫的。");
      } else onNotice?.("沒有存進手機，字還在，請再按一次儲存。");
    } finally { saving.current = false; }
  };
  const remove = async (id: string) => {
    try {
      if (!await deleteMyNote(id)) onNotice?.("手記刪掉了；角色記下的那條還沒清掉，稍後會自動再清。");
    } catch { onNotice?.("沒有刪掉，請再試一次。"); }
  };

  return (
    <section className="diary-app diary-entry-app" data-view="list">
      <ArtBackdrop src={SKY} darkSrc={SKY_DARK} tone="#a3bbe4" />
      <PageShell
        title="我的手記"
        onBack={onBack}
        rightAction={<HeaderAction label="偷看手記設定" icon={Eye} items={[{ label: "偷看手記設定", icon: Eye, onSelect: () => setSettingsOpen(true) }]} />}
        footer={
          <div className="diary-list-foot">
            <button type="button" className="diary-write-btn" onClick={() => setDraft(draftOf({ title: "", body: "" }))}>
              <WandSparkles size={16} strokeWidth={1.1} />
              <span>寫一篇</span>
            </button>
          </div>
        }
      >
        {notes.length ? (
          <div className="diary-entry-list">
            {notes.map(note => (
              <button key={note.id} type="button" className="diary-entry-card" data-hand="" aria-label={`讀手記：${note.title || clipText(note.body, 20)}`} onClick={() => setOpenId(note.id)}>
                <time dateTime={note.createdAt}>{day(note.createdAt)}</time>
                <strong>{note.title || clipText(note.body, 20)}</strong>
                <span className="diary-entry-card-text">{clipText(note.body, 130)}</span>
                {seenBy(note.id).length ? <span className="diary-entry-markers">{seenBy(note.id).length} 則感想</span> : null}
              </button>
            ))}
          </div>
        ) : (
          <p className="diary-list-caption">還沒有手記，按「寫一篇」開始。</p>
        )}
      </PageShell>

      {open ? (
        <div className="diary-reader" role="dialog" aria-modal="true" aria-label="讀我的手記">
          <ArtBackdrop src={SKY} darkSrc={SKY_DARK} tone="#a3bbe4" />
          <PageShell
            title="我的手記"
            onBack={() => setOpenId(null)}
            rightAction={<HeaderAction label="這篇手記 的選單" icon={MoreHorizontal} items={[
              { label: "編輯", icon: Pencil, onSelect: () => setDraft(draftOf(open)) },
              { label: "刪除", icon: Trash2, onSelect: () => setDeleting(open) },
            ]} />}
          >
            <article className="diary-leaf" data-hand="">
              <div className="diary-leaf-scroll">
                <div className="diary-leaf-text diary-lined">
                  <p className="diary-leaf-date"><time dateTime={open.createdAt}>{day(open.createdAt)}</time></p>
                  {open.title ? <h2>{open.title}</h2> : null}
                  <p className="diary-entry-paragraph diary-mine-body">{open.body}</p>
                  {records.filter(record => record.noteId === open.id && record.state !== "removed").map(record => (
                    <section key={record.characterId} className="diary-peek">
                      <h3>{record.characterName}<time dateTime={record.at}>{moment(record.at)}</time></h3>
                      <p>{record.state === "done" ? record.thought
                        : record.state === "failed" ? `偷看了，但感想沒寫成：${record.reason || "原因不明"}`
                          : "偷看中；如果一直停在這裡，代表這次沒收到感想。"}</p>
                      {record.cut ? <p className="diary-entry-markers">寫到這裡就停了。</p> : null}
                    </section>
                  ))}
                </div>
              </div>
            </article>
          </PageShell>
        </div>
      ) : null}

      {draft ? (
        <div className="diary-reader" role="dialog" aria-modal="true" aria-label={draft.id ? "編輯手記" : "寫手記"}>
          <ArtBackdrop src={SKY} darkSrc={SKY_DARK} tone="#a3bbe4" />
          <PageShell
            title={draft.id ? "編輯手記" : "寫手記"}
            onBack={leaveEditor}
            footer={<div className="diary-list-foot"><button type="button" className="diary-write-btn" onClick={() => void save()}><span>儲存</span></button></div>}
          >
            <div className="diary-mine-editor">
              <input className="ui-input" aria-label="標題" placeholder="標題（可不填）" maxLength={NOTE_TITLE_MAX} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} />
              <AutoResizingTextarea className="ui-textarea" label="內文" placeholder="今天想記下什麼" minHeight={240} maxLength={NOTE_BODY_MAX} value={draft.body} onChange={body => setDraft({ ...draft, body })} />
            </div>
          </PageShell>
        </div>
      ) : null}

      {settingsOpen ? <PeekSettingsSheet onNotice={onNotice} onClose={() => setSettingsOpen(false)} /> : null}

      {discarding ? (
        <ConfirmDialog title="放棄這次修改？" message="還沒儲存的字會不見。" confirmLabel="放棄" variant="danger" dialogClassName="diary-mist-dialog"
          onConfirm={() => { setDiscarding(false); setDraft(null); }} onCancel={() => setDiscarding(false)} />
      ) : null}
      {deleting ? (
        <ConfirmDialog title="刪除手記" message="這篇手記、後面的感想，和看過的角色記下的那條記憶都會刪掉。" icon={Trash2} confirmLabel="刪除" variant="danger" dialogClassName="diary-mist-dialog"
          onConfirm={() => { const note = deleting; setDeleting(null); setOpenId(null); void remove(note.id); }}
          onCancel={() => setDeleting(null)} />
      ) : null}
    </section>
  );
}

function PeekSettingsSheet({ onClose, onNotice }: { onClose: () => void; onNotice?: (message: string) => void }) {
  const [settings, setSettings] = useState<PeekSettings>(() => loadPeekSettings());
  const [characters] = useState(() => orderCharacters(loadCharacters()));
  /** 她在分鐘那格打的字；null 是沒動過，照現在存著的顯示，也不寫回 */
  const [typed, setTyped] = useState<string | null>(null);
  /** 會多呼叫的變更先問 */
  const [pending, setPending] = useState<Parameters<typeof updatePeekSettings>[0] | null>(null);
  const picked = settings.characterIds.filter(id => characters.some(character => character.id === id));

  useEffect(() => {
    const reread = () => setSettings(loadPeekSettings());
    window.addEventListener(MY_NOTES_EVENT, reread);
    return () => window.removeEventListener(MY_NOTES_EVENT, reread);
  }, []);

  /** 只送這次動到的那一項：別的分頁改過的其他項不會被蓋回去 */
  const apply = (change: Parameters<typeof updatePeekSettings>[0], saved?: () => void) => void updatePeekSettings(change).then(next => { setSettings(next); saved?.(); }, () => onNotice?.("設定沒有存進手機，請再試一次。"));
  const settle = () => {
    if (typed === null) return;
    const next = clampPeekDelay(typed), text = String(next);
    if (next === settings.delayMinutes) { setTyped(null); return; }
    setTyped(text);
    apply({ delayMinutes: next }, () => setTyped(now => now === text ? null : now));
  };
  const toggle = (id: string, on: boolean) => {
    if (on && settings.enabled) setPending({ character: { id, on } }); else apply({ character: { id, on } });
  };
  const count = picked.length + (pending?.character ? 1 : 0);

  return (
    <>
      <BottomSheet title="偷看手記" onClose={() => { settle(); onClose(); }}>
        <div className="menu-group">
          <SettingRow label="偷看手記" desc="勾選的角色會在時間到了以後看你的手記"
            note={<span className="menu-desc">{picked.length ? "每篇每位勾選角色各用 1 次 API" : "還沒勾選角色，不會呼叫模型"}</span>}
            checked={settings.enabled}
            onChange={on => on && picked.length ? setPending({ enabled: true }) : apply({ enabled: on })} />
          <SettingRow label="寫完多久後看" desc={`分鐘，最少 ${PEEK_DELAY_MIN}、最多 ${PEEK_DELAY_MAX}（7 天）`}>
            <input className="ui-input num-field" type="number" aria-label="寫完幾分鐘後看" min={PEEK_DELAY_MIN} max={PEEK_DELAY_MAX} value={typed ?? String(settings.delayMinutes)} onChange={event => setTyped(event.target.value)} onBlur={settle} />
          </SettingRow>
        </div>
        <div className="menu-group">
          {characters.map(character => (
            <SettingRow key={character.id} label={character.name} checked={picked.includes(character.id)} onChange={on => toggle(character.id, on)} />
          ))}
          {characters.length === 0 ? <p><NoOneHere hidden={false}>還沒有角色，先到「角色」建一個。</NoOneHere></p> : null}
        </div>
        <p className="menu-desc px-[14px]">只看開啟並勾選後寫的手記；全部暫停時不看。</p>
      </BottomSheet>
      {pending ? (
        <ConfirmDialog
          title={pending.enabled ? "開啟偷看手記？" : "讓這位也看？"}
          message={`之後每寫一篇，${count} 位角色各呼叫模型 1 次。現在不會馬上呼叫，寫失敗不會自動重試。`}
          icon={Clock3}
          dialogClassName="diary-mist-dialog"
          confirmLabel="確認開啟"
          onConfirm={() => { apply(pending); setPending(null); }}
          onCancel={() => setPending(null)}
        />
      ) : null}
    </>
  );
}
