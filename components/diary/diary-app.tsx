"use client";

import { useState } from "react";

import { DiaryEntriesApp } from "./diary-entries-app";
import { NoteWallApp } from "./note-wall-app";

type DiaryAppProps = {
  onClose: () => void;
  onNotice?: (message: string) => void;
};

/** 便籤牆目前不開放；打開後入口在手記首頁下方 */
const NOTE_WALL_UI_ENABLED = false;

export function DiaryApp({ onClose, onNotice }: DiaryAppProps) {
  const [notesOpen, setNotesOpen] = useState(false);

  if (NOTE_WALL_UI_ENABLED && notesOpen) {
    return <NoteWallApp onBack={() => setNotesOpen(false)} onNotice={onNotice} />;
  }
  return <DiaryEntriesApp onBack={onClose} onNotice={onNotice} onOpenNotes={NOTE_WALL_UI_ENABLED ? () => setNotesOpen(true) : undefined} />;
}
