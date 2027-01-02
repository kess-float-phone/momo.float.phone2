"use client";

import { useState } from "react";

import { NOTE_WALL_UI_ENABLED } from "@/lib/feature-flags";
import { DiaryEntriesApp, describeRecallApis } from "./diary-entries-app";
import { MyNotes } from "./my-notes";
import { NoteWallApp } from "./note-wall-app";

type DiaryAppProps = {
  onClose: () => void;
  onNotice?: (message: string) => void;
};

export function DiaryApp({ onClose, onNotice }: DiaryAppProps) {
  const [notesOpen, setNotesOpen] = useState(false);
  const [mineOpen, setMineOpen] = useState(false);

  if (mineOpen) return <MyNotes onBack={() => setMineOpen(false)} onNotice={onNotice} extraApis={describeRecallApis} />;

  if (NOTE_WALL_UI_ENABLED && notesOpen) {
    return <NoteWallApp onBack={() => setNotesOpen(false)} onNotice={onNotice} />;
  }
  return <DiaryEntriesApp onBack={onClose} onNotice={onNotice} onOpenMine={() => setMineOpen(true)} onOpenNotes={NOTE_WALL_UI_ENABLED ? () => setNotesOpen(true) : undefined} />;
}
