// components/real-world/real-world-app.tsx — 現實世界：所在地、時區、天氣、節假日與角色世界觀。
"use client";

import type { CSSProperties } from "react";
import { returnToChatInfo, takeChatInfoOrigin } from "@/lib/chat-info-return";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { useHomeGlass } from "@/components/ui/use-home-glass";
import { Toggle } from "@/components/ui/form";
import { loadCharacters, saveCharacters } from "@/lib/character-storage";
import { hasCustomOrder, orderCharacters } from "@/lib/character-view";
import { MEET_OPTIONS, RELATION_OPTIONS, defaultMeetModeForView } from "@/lib/real-world/relationship";
import { getMostRecentCharacterId } from "@/lib/recent-character";
import { consumeCharacterDeepLink } from "@/lib/character-deeplink";
import {
  defaultRealWorldCharacter,
  loadRealWorldSettings,
  saveRealWorldSettings,
  REAL_WORLD_UPDATED_EVENT,
  WORLD_VIEWS,
  type RealWorldCharacter,
  type RealWorldSettings,
  type UserRhythmMode,
  type WorldView,
} from "@/lib/real-world/types";
import { getAiSelfModelState } from "@/lib/real-world/ai-self-model";
import { SelfProfileCard, ToneSamplesCard } from "./self-profile-cards";
import { readGeoCache, refreshRealWorldWeather } from "@/lib/real-world/weather";
import { KnowPage, MyLocationCard, PrivacyCard, RwLink, useHereText, ZonesPage } from "./where-pages";
import { myWeather, WeatherPage } from "./weather-page";
import { AutoScheduleSection } from "@/components/chat/auto-schedule-section";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { savePushQuietHours } from "@/lib/push-client";
import { mascotNavigate } from "@/lib/mascot-events";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

function AiSelfModelHint({ characterId }: { characterId: string }) {
  const state = getAiSelfModelState(characterId);
  const changed = state?.previous && state.changedAt
    ? `上次換模型：${new Date(state.changedAt).toLocaleDateString("zh-TW")}，原本是 ${state.previous}`
    : "";
  return (
    <p className="rw-hint">
      {state ? `目前模型：${state.model}` : "還沒聊過，先用設定的模型"}
      {changed ? `。${changed}` : ""}
    </p>
  );
}

function FoundPlace({ city }: { city: string }) {
  const geo = city.trim() ? readGeoCache(city) : null;
  return <p className="rw-hint">{geo ? `查到：${geo.name}${geo.country ? `（${geo.country}）` : ""}` : CITY_HINT}</p>;
}
import {
  findImportedWeatherApp,
  importWeatherAppData,
  isWeatherCompanionPluginActive,
  type ImportedWeatherInfo,
} from "@/lib/real-world/migration";

const TIME_ZONES = [
  "Asia/Taipei", "Asia/Tokyo", "Asia/Shanghai", "Asia/Hong_Kong", "Asia/Seoul", "Asia/Singapore",
  "Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles", "Australia/Sydney",
];

const VIRTUAL_HINT = "像幫城市取暱稱：角色會叫這個名字，天氣還是看真實城市";
const ZONE_HINT = "留空就跟手機一樣";
const RHYTHM_HINT: Record<string, string> = {
  regular: "角色會知道你平常的睡起時間",
  night: "深夜清醒很正常，角色不會因為晚就催你睡",
  flexible: "角色從你的話判斷，例如你說剛起床就是剛起床",
};
const CITY_HINT = "中文英文都可以；查不到就加「市」或改英文，例：Osaka";

type CharLite = { id: string; name: string; timeZone: string };

function TimeZoneSelect({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const list = value && !TIME_ZONES.includes(value) ? [value, ...TIME_ZONES] : TIME_ZONES;
  return (
    <select className="rw-input" disabled={disabled} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">跟隨手機</option>
      {list.map(z => <option key={z} value={z}>{z}</option>)}
    </select>
  );
}

type Page = "home" | "where" | "know" | "zones" | "weather" | "time" | "more";
const PAGE_TITLES: Record<Exclude<Page, "home">, string> = { where: "我們在哪裡", know: "角色會知道什麼", zones: "隱藏地點", weather: "天氣", time: "時間與節日", more: "進階" };

export function RealWorldApp({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<RealWorldSettings>(() => loadRealWorldSettings());
  const [timeAware, setTimeAware] = useState<boolean>(() => loadChatAppSettings().timeAware !== false);
  const [quietMsg, setQuietMsg] = useState("");
  const [chars, setChars] = useState<CharLite[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  // 跟設定同一套；桌面也能直接打開這頁，所以自己掛
  useHomeGlass();
  const [page, setPage] = useState<Page>("home");
  /** 每一頁各記各的捲動位置 */
  const tops = useRef<Partial<Record<Page, number>>>({});
  const [, setTick] = useState(0);
  const [imported, setImported] = useState<ImportedWeatherInfo>({ found: false, cities: [], hasAuthCode: false });
  const [companion, setCompanion] = useState(false);
  const saveTimer = useRef<number | undefined>(undefined);
  /** 還沒存的修改。存的時候套在最新的設定上，只蓋掉自己改的欄位 */
  const edits = useRef<Array<(s: RealWorldSettings) => RealWorldSettings>>([]);
  const saving = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** 從聊天資訊點進來的：返回直接回那間聊天 */
  const chatOrigin = useRef<ReturnType<typeof takeChatInfoOrigin>>(null);

  useEffect(() => {
    try {
      const recentId = getMostRecentCharacterId();
      const list = loadCharacters().map(c => ({ id: c.id, name: c.name, timeZone: c.timeZone ?? "" }));
      // 自訂過角色順序就照自訂的；沒有的話最近聊天的排最前面，其餘維持原順序
      setChars(hasCustomOrder() ? orderCharacters(list) : [...list.filter(c => c.id === recentId), ...list.filter(c => c.id !== recentId)]);
      const linked = consumeCharacterDeepLink("realworld");
      const origin = takeChatInfoOrigin();
      if (linked && list.some(c => c.id === linked)) {
        setPage("where");
        setOpenId(linked);
        chatOrigin.current = origin;
      }
    } catch { /* ignore */ }
    setImported(findImportedWeatherApp());
    setCompanion(isWeatherCompanionPluginActive());
  }, []);

  const latest = useCallback(() => edits.current.reduce((s, fn) => fn(s), loadRealWorldSettings()), []);

  const flush = useCallback(() => {
    if (saveTimer.current !== undefined) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
    }
    if (edits.current.length) {
      const next = latest();
      edits.current = [];
      saving.current = true;
      try {
        saveRealWorldSettings(next);
      } finally {
        saving.current = false;
      }
      void refreshRealWorldWeather().then(() => setTick(t => t + 1)).catch(() => { /* 靜默 */ });
    }
  }, [latest]);

  useEffect(() => () => flush(), [flush]);

  // 別處存了設定（背景補城市、另一個畫面）就跟著換新的；自己存的不重讀，打到一半的空白才不會被吃掉
  useEffect(() => {
    const sync = () => { if (!saving.current) setSettings(latest()); };
    window.addEventListener(REAL_WORLD_UPDATED_EVENT, sync);
    return () => window.removeEventListener(REAL_WORLD_UPDATED_EVENT, sync);
  }, [latest]);

  const update = useCallback((fn: (s: RealWorldSettings) => RealWorldSettings) => {
    edits.current.push(fn);
    setSettings(latest());
    if (saveTimer.current !== undefined) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flush, 400);
  }, [flush, latest]);

  const updateChar = (id: string, patch: Partial<RealWorldCharacter>) =>
    update(s => ({ ...s, characters: { ...s.characters, [id]: { ...(s.characters[id] ?? defaultRealWorldCharacter()), ...patch } } }));

  const setCharTimeZone = (id: string, timeZone: string) => {
    try {
      const all = loadCharacters();
      saveCharacters(all.map(c => (c.id === id ? { ...c, timeZone: timeZone || undefined } : c)));
      setChars(prev => prev.map(c => (c.id === id ? { ...c, timeZone } : c)));
    } catch { /* ignore */ }
  };

  const hereText = useHereText(settings);
  const open = (next: Page) => { tops.current[page] = bodyRef.current?.scrollTop ?? 0; setPage(next); };
  const back = () => { flush(); setPage(page === "know" || page === "zones" ? "where" : "home"); };
  const openChar = openId ? chars.find(c => c.id === openId) : null;
  const openCharId = openChar?.id;
  // 兩頁共用同一個捲動區：點進角色從頂端開始，返回時回到剛才的位置
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = openCharId ? 0 : tops.current[page] ?? 0;
  }, [openCharId, page]);

  if (openChar) {
    const cfg = settings.characters[openChar.id] ?? defaultRealWorldCharacter();
    return (
      <PageShell title={openChar.name} onBack={() => { flush(); if (chatOrigin.current) returnToChatInfo(chatOrigin.current); else setOpenId(null); }}>
        <div ref={bodyRef} className="rw-body">
          <div className="rw-card">
            <h3 className="rw-title">世界觀</h3>
            <div className="rw-views">
              {WORLD_VIEWS.map(v => (
                <button key={v.id} type="button" className="rw-view" aria-pressed={cfg.worldView === v.id} onClick={() => updateChar(openChar.id, { worldView: v.id as WorldView })}>
                  <span className="rw-view-name">{v.label}</span>
                  <span className="rw-view-desc">{v.desc}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="rw-card">
            <h3 className="rw-title">他在哪裡</h3>
            {cfg.worldView === "ai_self" && <p className="rw-hint">本體模式下他沒有實體，不需要所在地</p>}
            {cfg.worldView === "ai_self" && <AiSelfModelHint characterId={openChar.id} />}
            <div className="rw-field">
              <span className="rw-label">他的真實城市</span>
              <input className="rw-input" value={cfg.city} disabled={cfg.worldView === "ai_self"} placeholder="例：東京" onChange={e => updateChar(openChar.id, { city: e.target.value })} />
              {cfg.worldView !== "ai_self" && <FoundPlace city={cfg.city} />}
            </div>
            <div className="rw-field">
              <span className="rw-label">虛擬地名（選填）</span>
              <input className="rw-input" value={cfg.virtualName} disabled={cfg.worldView === "ai_self"} placeholder="例：花圃區" onChange={e => updateChar(openChar.id, { virtualName: e.target.value })} />
              <p className="rw-hint">{VIRTUAL_HINT}</p>
            </div>
            <div className="rw-field">
              <span className="rw-label">時區</span>
              <TimeZoneSelect disabled={cfg.worldView === "ai_self"} value={openChar.timeZone} onChange={v => setCharTimeZone(openChar.id, v)} />
              <p className="rw-hint">{ZONE_HINT}</p>
            </div>
          </div>
          {cfg.worldView !== "ai_self" && (
            <div className="rw-card rw-daily-card">
              <h3 className="rw-title">他的作息與每一天</h3>
              <AutoScheduleSection characterId={openChar.id} accent={BINDING_ACCENTS.memory} mode="realworld" />
            </div>
          )}
          <div className="rw-card">
            <h3 className="rw-title">能不能見面</h3>
            {cfg.worldView === "ai_self" ? (
              <p className="rw-hint">本體只能透過手機相處，不能見面</p>
            ) : (
              <>
                {!cfg.meetMode && (cfg.worldView === "parallel" || cfg.worldView === "aware_fiction") && (
                  <p className="rw-hint">還沒選：目前當作可以見面，請選一個</p>
                )}
                <div className="rw-views">
                  {MEET_OPTIONS.map(o => {
                    const on = (cfg.meetMode || defaultMeetModeForView(cfg.worldView)) === o.id && (cfg.meetMode !== "" || cfg.worldView !== "parallel" && cfg.worldView !== "aware_fiction");
                    return (
                      <button key={o.id} type="button" className="rw-view" aria-pressed={on} onClick={() => updateChar(openChar.id, { meetMode: o.id })}>
                        <span className="rw-view-name">{o.label}</span>
                        <span className="rw-view-desc">{o.desc}</span>
                      </button>
                    );
                  })}
                </div>
                {cfg.meetMode === "special" && (
                  <div className="rw-field">
                    <input className="rw-input" value={cfg.meetNote} maxLength={100} placeholder="例：只能在夢裡見面" onChange={e => updateChar(openChar.id, { meetNote: e.target.value })} />
                  </div>
                )}
              </>
            )}
          </div>
          <div className="rw-card">
            <h3 className="rw-title">你們的關係</h3>
            <div className="rw-views">
              {RELATION_OPTIONS.map(label => {
                const on = cfg.relations.includes(label);
                return (
                  <button key={label} type="button" className="rw-view" aria-pressed={on} onClick={() => updateChar(openChar.id, { relations: on ? cfg.relations.filter(l => l !== label) : [...cfg.relations, label] })}>
                    <span className="rw-view-name">{label}</span>
                  </button>
                );
              })}
            </div>
            <div className="rw-field">
              <input className="rw-input" value={cfg.relationNote} maxLength={200} placeholder="補充描述（選填），例：從小一起長大的鄰居" onChange={e => updateChar(openChar.id, { relationNote: e.target.value })} />
              <p className="rw-hint">沒填就照角色卡，不會預設是情侶</p>
            </div>
          </div>
          {(cfg.worldView === "parallel" || cfg.worldView === "aware_fiction") && (
            <div className="rw-card">
              <h3 className="rw-title">他那邊的曆法</h3>
              <p className="rw-hint">古代或未來的角色可以不用西元年；月日和時間流逝照現實，你這邊過一天他那邊也過一天。留空就照現實日期。</p>
              <div className="rw-field">
                <span className="rw-label">紀年名稱</span>
                <input className="rw-input" value={cfg.eraName} maxLength={12} placeholder="例：星曆、永樂" onChange={e => updateChar(openChar.id, { eraName: e.target.value })} />
              </div>
              <div className="rw-field">
                <span className="rw-label">今年是第幾年</span>
                <input className="rw-input num-field" style={{ "--num-digits": 8 } as CSSProperties} type="number" min={1} max={99999} value={cfg.eraYear > 0 ? cfg.eraYear + (new Date().getFullYear() - cfg.eraAnchor) : ""} placeholder="例：2391" onChange={e => { const n = Math.floor(Number(e.target.value)); updateChar(openChar.id, n > 0 ? { eraYear: Math.min(n, 99999), eraAnchor: new Date().getFullYear() } : { eraYear: 0, eraAnchor: 0 }); }} />
                <p className="rw-hint">明年會自動加一年</p>
              </div>
              <div className="rw-row">
                <span className="rw-label">古代時辰</span>
                <Toggle checked={cfg.ancientHours} onChange={v => updateChar(openChar.id, { ancientHours: v })} />
              </div>
              <p className="rw-hint">開啟後他看到的時間是子時、丑時，不是幾點幾分</p>
            </div>
          )}
          {(cfg.worldView === "same" || cfg.worldView === "same_far") && (
            <p className="rw-hint">他看到的是所在地的時間：上面設好城市和時區，間隔與早晚的說法都會照他那邊算。</p>
          )}
          {cfg.worldView === "ai_self" && <SelfProfileCard characterId={openChar.id} />}
          <ToneSamplesCard characterId={openChar.id} />
        </div>
      </PageShell>
    );
  }

  if (page !== "home") {
    return (
      <PageShell title={PAGE_TITLES[page]} onBack={back}>
        <div ref={bodyRef} className="rw-body">
          {page === "where" ? (
            <>
              <MyLocationCard settings={settings} update={update} flush={flush} cityHint={<FoundPlace city={settings.user.city} />} virtualHint={VIRTUAL_HINT} onOpenKnow={() => open("know")} onOpenZones={() => open("zones")} />
            <div className="rw-card">
              <h3 className="rw-title">角色</h3>
              {chars.length === 0 && <p className="rw-hint">還沒有角色，先到「角色」建一個</p>}
              {chars.map(c => {
                const cfg = settings.characters[c.id];
                const view = WORLD_VIEWS.find(v => v.id === (cfg?.worldView ?? "default"));
                return (
                  <button key={c.id} type="button" className="rw-char" onClick={() => { tops.current[page] = bodyRef.current?.scrollTop ?? 0; setOpenId(c.id); }}>
                    <span>{c.name}</span>
                    <span className="rw-char-sub">{[cfg?.virtualName || cfg?.city, view?.label].filter(Boolean).join("・")}</span>
                  </button>
                );
              })}
            </div>
            </>
          ) : null}
          {page === "know" ? <KnowPage settings={settings} chars={chars} update={update} flush={flush} /> : null}
          {page === "zones" ? <ZonesPage settings={settings} update={update} flush={flush} /> : null}
          {page === "weather" ? <WeatherPage settings={settings} update={update} flush={flush} /> : null}
          {page === "time" ? (
            <>
            <div className="rw-card">
              <div className="rw-row">
                <h3 className="rw-title">時間感知</h3>
                <Toggle checked={timeAware} onChange={v => {
                  setTimeAware(v);
                  saveChatAppSettings({ ...loadChatAppSettings(), timeAware: v });
                }} />
              </div>
              <p className="rw-hint">角色知道現在幾點、隔了多久，會照你們的作息說話；關掉後提示詞不帶任何現在幾點與節假日</p>
            </div>
              <div className="rw-card">
              <div className="rw-field">
                <span className="rw-label">時區</span>
                <TimeZoneSelect value={settings.user.timeZone} onChange={v => update(s => ({ ...s, user: { ...s.user, timeZone: v } }))} />
                <p className="rw-hint">{ZONE_HINT}</p>
              </div>
              <div className="rw-field">
                <span className="rw-label">我的作息</span>
                <select className="rw-input" value={settings.user.rhythm.mode} onChange={e => update(s => ({ ...s, user: { ...s.user, rhythm: { ...s.user.rhythm, mode: e.target.value as UserRhythmMode } } }))}>
                  <option value="">不特別說明</option>
                  <option value="regular">規律</option>
                  <option value="night">夜貓子</option>
                  <option value="flexible">不固定</option>
                </select>
                {settings.user.rhythm.mode === "regular" && (
                  <div className="rw-row">
                    <label className="rw-hint">幾點睡 <input className="rw-input" type="time" value={settings.user.rhythm.sleepAt} onChange={e => update(s => ({ ...s, user: { ...s.user, rhythm: { ...s.user.rhythm, sleepAt: e.target.value } } }))} /></label>
                    <label className="rw-hint">幾點起 <input className="rw-input" type="time" value={settings.user.rhythm.wakeAt} onChange={e => update(s => ({ ...s, user: { ...s.user, rhythm: { ...s.user.rhythm, wakeAt: e.target.value } } }))} /></label>
                  </div>
                )}
                <p className="rw-hint">{RHYTHM_HINT[settings.user.rhythm.mode] || "設了之後，角色不會照時鐘催你睡或吃飯"}</p>
                {settings.user.rhythm.mode === "regular" && settings.user.rhythm.sleepAt && settings.user.rhythm.wakeAt && (
                  <div className="rw-row">
                    <button type="button" className="rw-btn" onClick={() => {
                      savePushQuietHours(`${settings.user.rhythm.sleepAt}-${settings.user.rhythm.wakeAt}`);
                      setQuietMsg(`推送安靜時段已設為 ${settings.user.rhythm.sleepAt}–${settings.user.rhythm.wakeAt}`);
                    }}>把睡覺時間設成推送安靜時段</button>
                    <span className="rw-hint">{quietMsg}</span>
                  </div>
                )}
              </div>
              </div>
            <div className="rw-card">
              <div className="rw-row">
                <h3 className="rw-title">節假日</h3>
                <Toggle checked={settings.holidaysEnabled} onChange={v => update(s => ({ ...s, holidaysEnabled: v }))} />
              </div>
              <p className="rw-hint">只認得台灣的國定假日，照你和角色各自所在地判斷；時間感知關掉時不帶</p>
            </div>
            </>
          ) : null}
          {page === "more" ? (
            <>
              <PrivacyCard />
            <div className="rw-card">
              <RwLink label="iOS 現實橋" status="用捷徑送手機資料進來" onClick={() => { flush(); mascotNavigate("realitybridge"); }} />
            </div>

            {imported.found && (
              <div className="rw-card">
                <h3 className="rw-title">匯入版天氣</h3>
                <p className="rw-hint">
                  找到匯入的天氣 App 資料：城市 {imported.cities.length ? imported.cities.join("、") : "沒有"}、氣象署授權碼 {imported.hasAuthCode ? "已找到" : "沒有"}
                </p>
                {settings.migratedFromImported && <p className="rw-hint">已帶進內建天氣，之後由這裡提供。匯入的天氣 App 沒有刪，確認沒問題後可以自己移除。</p>}
                <div>
                  <button type="button" className="rw-btn" onClick={() => {
                    importWeatherAppData(imported);
                    setSettings(loadRealWorldSettings());
                      }}>帶入</button>
                </div>
              </div>
            )}
            {companion && (
              <div className="rw-card">
                <p className="rw-hint">天氣伴侶外掛還開著，內建天氣先不重複提供，確認城市帶過來後可到外掛管理解除安裝。</p>
              </div>
            )}
            </>
          ) : null}
        </div>
      </PageShell>
    );
  }

  const weather = myWeather(settings);
  return (
    <PageShell title="現實世界" onBack={() => { flush(); onClose(); }}>
      <div ref={bodyRef} className="rw-body">
        <section className="rw-now" aria-label="此刻">
          <WorldTime />
          <h2>{hereText}</h2>
          <p>{settings.weatherEnabled ? weather.line ? weather.short : weather.problem : "天氣還沒開"}</p>
        </section>
        <div className="rw-card rw-links">
          <RwLink label="我們在哪裡" status={hereText} onClick={() => open("where")} />
          <RwLink label="天氣" status={weather.short} onClick={() => open("weather")} />
          <RwLink label="時間與節日" status={[timeAware ? "" : "時間感知關", settings.holidaysEnabled ? "節假日開" : "", settings.user.timeZone ? `時區 ${settings.user.timeZone}` : ""].filter(Boolean).join("・") || "照手機時間"} onClick={() => open("time")} />
        </div>
        <div className="rw-card rw-links">
          <RwLink label="進階" status="隱私說明、現實橋" onClick={() => open("more")} />
        </div>
      </div>
    </PageShell>
  );
}

function WorldTime() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10000);
    return () => window.clearInterval(id);
  }, []);
  return <time dateTime={now.toISOString()}>{now.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false })}</time>;
}
