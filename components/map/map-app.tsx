"use client";
import { useCallback, useEffect, useState } from "react";
import MapLobby from "./map-lobby";
import MapView from "./map-view";
import type { MapWorld, GameSave } from "@/lib/map-types";

type Session = { world: MapWorld; save: GameSave; busy: boolean };

/**
 * 正在寫的那一局離開後先不拆掉（藏起來繼續收），寫完才收：
 * 以前一離開，已經算過錢的劇情就不見，回來還會叫人再按一次。
 */
export default function MapApp({ onClose, onBusyChange }: { onClose: () => void; onBusyChange?: (busy: boolean) => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeWorldId, setActiveWorldId] = useState<string | null>(null);
  const anyBusy = sessions.some(session => session.busy);

  useEffect(() => { onBusyChange?.(anyBusy); }, [anyBusy, onBusyChange]);
  // 離開後才寫完的那一局：這時可以收掉
  useEffect(() => {
    setSessions(prev => (prev.some(s => !s.busy && s.world.id !== activeWorldId) ? prev.filter(s => s.busy || s.world.id === activeWorldId) : prev));
  }, [sessions, activeWorldId]);

  const patch = useCallback((worldId: string, change: Partial<Session>) => {
    setSessions(prev => prev.map(s => (s.world.id === worldId ? { ...s, ...change } : s)));
  }, []);

  const handleStartGame = useCallback((world: MapWorld, save: GameSave) => {
    // 還在寫的同一局：回到原本那個畫面，不另開一份
    setSessions(prev => (prev.some(s => s.world.id === world.id) ? prev : [...prev, { world, save, busy: false }]));
    setActiveWorldId(world.id);
  }, []);

  return (
    <>
      {sessions.map(session => (
        <div key={session.world.id} style={{ display: session.world.id === activeWorldId ? "contents" : "none" }}>
          <MapView
            world={session.world}
            save={session.save}
            onSaveUpdate={save => patch(session.world.id, { save })}
            onBusyChange={busy => patch(session.world.id, { busy })}
            onBack={() => setActiveWorldId(null)}
          />
        </div>
      ))}
      {activeWorldId === null && <MapLobby onClose={onClose} onStartGame={handleStartGame} />}
    </>
  );
}
