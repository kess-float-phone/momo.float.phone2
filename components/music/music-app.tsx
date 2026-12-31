// components/music/music-app.tsx — Music App main page (immersive, no PageShell)
"use client";

import { firstChar } from "@/lib/first-char";
import { DEFAULT_NETEASE_API_BASE } from "@/lib/music-api-defaults";
import { CoverImage } from "./cover-image";

import { useState, useEffect, useRef, useCallback, type ReactNode } from "react";
import {
    loadAllTracks, saveTrack, deleteTrack,
    generateTrackId, parseFilename, getAudioDuration,
    type MusicTrack,
} from "@/lib/music-storage";
import { clipText } from "@/lib/clip-text";
import { buildPlayQueue, playTurnPassed, takePlayTurn } from "@/lib/music-queue";
import { noticeSaveError } from "@/lib/storage-health";
import { Pause, Play } from "lucide-react";
import { useMusicControls, useMusicPlayer, type MusicControlsValue } from "@/lib/music-context";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import {
    isNeteaseConfigured, loadMusicApiConfig, saveMusicApiConfig,
    searchNetease, getNeteasePlayInfo, getNeteaseLyrics, getNeteaseSongDetail,
    testNeteaseConnection, getQrKey, getQrImage, checkQrStatus, checkLoginStatus,
    getUserPlaylists, getPlaylistTracks, saveNeteaseCookie, clearNeteaseCookie,
    getDailyRecommendSongs, getHotSearchDetail, getPersonalizedPlaylists,
    getRecommendResource, getToplists, getUserRecordWithCounts,
    getPlaylistDetail, getUserDetail, subscribePlaylist,
    getDjSublist, getDjPrograms, getAlbumSublist, getAlbumTracks,
    getUserEvents, getRecentSongs, getIntelligenceList,
    type NeteaseHotSearch, type NeteaseSearchResult,
    type NeteasePlaylist, type NeteaseToplist, type MusicApiConfig,
    type NeteasePlaylistDetail, type NeteaseUserDetail, type NeteasePlayRecord,
    type NeteaseDjRadio, type NeteaseDjProgram, type NeteaseAlbumSub, type NeteaseUserEvent,
} from "@/lib/music-service";
import { clearMusicCloudSyncData } from "@/lib/chat-engine";
import MusicCommentsPage from "./music-comments";
import {
    loadMusicBg, saveMusicBg, clearMusicBg, fileToCompressedDataUrl, appBgStyle,
    MUSIC_BG_EVENT, type MusicBgConfig, type MusicPlayerBgMode,
} from "@/lib/music-bg";

type Props = { onClose: () => void };
type TabId = "recommend" | "mine" | "search" | "local";

/** 使用者自己定過強調色沒有；沒有的話淺色的歌單詳情留著珊瑚紅 */
function hasOwnAccent(): boolean {
    const theme = readThemeProfile();
    return Boolean(theme.cssOverrides?.["--c-icon-active"]) || /--c-icon-active\s*:/.test(theme.globalCustomCSS || "");
}

export default function MusicApp({ onClose }: Props) {
    const [tracks, setTracks] = useState<MusicTrack[]>([]);
    const [loading, setLoading] = useState(true);
    const [tab, setTab] = useState<TabId>("local");
    // 從熱搜點進搜尋頁時帶過去的關鍵字
    const [searchKeyword, setSearchKeyword] = useState("");
    const [ownAccent] = useState(hasOwnAccent);
    const [hasNetease, setHasNetease] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [showCssEditor, setShowCssEditor] = useState(false);
    const [customCss, setCustomCss] = useState("");
    const [activePlaylist, setActivePlaylist] = useState<NeteasePlaylist | null>(null);
    const [dailyView, setDailyView] = useState<NeteaseSearchResult[] | null>(null);
    const [playlists, setPlaylists] = useState<NeteasePlaylist[]>([]);
    const [playlistsLoading, setPlaylistsLoading] = useState(true);
    /** 讀歌單的編號：換帳號或離開之後，前一次慢回來的不收 */
    const playlistsRunRef = useRef(0);
    /** 換一次帳號加一：推薦頁整頁重來，不留上一個帳號的內容 */
    const [accountRun, setAccountRun] = useState(0);
    const [musicToast, setMusicToast] = useState<string | null>(null);
    const [pendingPlayTrackId, setPendingPlayTrackId] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const musicToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const musicLoadingFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [bgCfg, setBgCfg] = useState<MusicBgConfig>(() => loadMusicBg());
    const player = useMusicControls();

    useEffect(() => {
        const handleBgChange = () => setBgCfg(loadMusicBg());
        window.addEventListener(MUSIC_BG_EVENT, handleBgChange);
        return () => window.removeEventListener(MUSIC_BG_EVENT, handleBgChange);
    }, []);

    // kv cache hydrates asynchronously — re-read the custom background until settled
    useEffect(() => {
        const timers = [300, 1200, 3000].map(ms => setTimeout(() => {
            setBgCfg(prev => {
                const fresh = loadMusicBg();
                return JSON.stringify(prev) === JSON.stringify(fresh) ? prev : fresh;
            });
        }, ms));
        return () => timers.forEach(clearTimeout);
    }, []);

    const refreshPlaylists = () => {
        const run = ++playlistsRunRef.current;
        // 連不上會走 catch、留著原本看得到的；真的一張都沒有，存著的舊歌單也清掉
        getUserPlaylists({ throwOnError: true }).then(p => {
            if (run !== playlistsRunRef.current) return;
            setPlaylists(p);
            setPlaylistsLoading(false);
            if (p.length > 0) kvSet("music-playlists-cache", JSON.stringify(p));
            else kvRemove("music-playlists-cache");
        }).catch(() => { if (run === playlistsRunRef.current) setPlaylistsLoading(false); });
    };

    useEffect(() => {
        loadAllTracks().then(t => { setTracks(t); setLoading(false); });
        const neteaseOk = isNeteaseConfigured();
        setHasNetease(neteaseOk);
        if (neteaseOk) setTab("recommend");
        setCustomCss(kvGet("music-custom-css") || "");
        // Load cached playlists immediately, then refresh from API
        if (neteaseOk) {
            try {
                const cached = kvGet("music-playlists-cache");
                if (cached) { setPlaylists(JSON.parse(cached)); setPlaylistsLoading(false); }
            } catch { /* ignore */ }
            refreshPlaylists();
        } else {
            setPlaylistsLoading(false);
        }
        return () => { playlistsRunRef.current += 1; };
    }, []);

    useEffect(() => {
        const handleLibraryUpdated = () => {
            void loadAllTracks().then(setTracks);
        };
        window.addEventListener("music-library-updated", handleLibraryUpdated);
        return () => window.removeEventListener("music-library-updated", handleLibraryUpdated);
    }, []);

    const clearMusicToast = useCallback(() => {
        if (musicToastTimerRef.current) clearTimeout(musicToastTimerRef.current);
        if (musicLoadingFallbackRef.current) clearTimeout(musicLoadingFallbackRef.current);
        musicToastTimerRef.current = null;
        musicLoadingFallbackRef.current = null;
        setMusicToast(null);
        setPendingPlayTrackId(null);
    }, []);

    const showMusicToast = useCallback((text: string, duration = 2000) => {
        if (musicToastTimerRef.current) clearTimeout(musicToastTimerRef.current);
        if (musicLoadingFallbackRef.current) clearTimeout(musicLoadingFallbackRef.current);
        musicToastTimerRef.current = null;
        musicLoadingFallbackRef.current = null;
        setPendingPlayTrackId(null);
        setMusicToast(text);
        if (duration > 0) {
            musicToastTimerRef.current = setTimeout(() => {
                setMusicToast(null);
                musicToastTimerRef.current = null;
            }, duration);
        }
    }, []);

    const beginMusicLoadingToast = useCallback((trackId: string) => {
        if (musicToastTimerRef.current) clearTimeout(musicToastTimerRef.current);
        if (musicLoadingFallbackRef.current) clearTimeout(musicLoadingFallbackRef.current);
        musicToastTimerRef.current = null;
        setPendingPlayTrackId(trackId);
        setMusicToast("載入音樂中...");
        musicLoadingFallbackRef.current = setTimeout(() => {
            setMusicToast(null);
            setPendingPlayTrackId(null);
            musicLoadingFallbackRef.current = null;
        }, 8000);
    }, []);

    useEffect(() => {
        if (!pendingPlayTrackId || player.currentTrack?.id !== pendingPlayTrackId) return;
        clearMusicToast();
    }, [clearMusicToast, pendingPlayTrackId, player.currentTrack?.id]);

    useEffect(() => () => {
        if (musicToastTimerRef.current) clearTimeout(musicToastTimerRef.current);
        if (musicLoadingFallbackRef.current) clearTimeout(musicLoadingFallbackRef.current);
    }, []);

    // ── Upload handler ──
    const handleUpload = async (files: FileList | null) => {
        if (!files || files.length === 0) return;
        const newTracks: MusicTrack[] = [], empty: string[] = [];
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
            const audioExts = ["mp3", "m4a", "aac", "ogg", "wav", "flac", "wma", "opus", "webm"];
            if (!file.type.startsWith("audio/") && !audioExts.includes(ext)) continue;
            const { title, artist } = parseFilename(file.name);
            if (!file.size) { empty.push(file.name); continue; }
            const duration = await getAudioDuration(file);
            const track: MusicTrack = { id: generateTrackId(), title, artist, duration, liked: false, addedAt: new Date().toISOString() };
            try {
                await saveTrack(track, file);
            } catch (err) {
                noticeSaveError(err, `「${title}」`);
                break;
            }
            newTracks.push(track);
        }
        if (newTracks.length > 0) setTracks(prev => [...newTracks, ...prev]);
        if (empty.length > 0) showMusicToast(`「${empty[0]}」${empty.length > 1 ? `等 ${empty.length} 個` : ""}是空的檔案，沒有加進來`, 2600);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const handlePlay = (track: MusicTrack) => {
        // 佇列＝畫面上的本地清單，播完接著播下一首
        player.setQueue(buildPlayQueue(tracks, track));
        player.playTrack(track);
    };

    const handleDelete = async (trackId: string, e: React.MouseEvent) => {
        e.stopPropagation();
        try {
            await deleteTrack(trackId);
        } catch (err) {
            noticeSaveError(err, "刪除");
            return;
        }
        setTracks(prev => prev.filter(t => t.id !== trackId));
        if (player.currentTrack?.id === trackId) player.stop();
        player.removeFromQueue(trackId);
    };

    /** Convert NeteaseSearchResult → MusicTrack */
    const toMusicTrack = useCallback((r: NeteaseSearchResult, extra?: { lyrics?: string; coverUrl?: string; name?: string; artists?: string }): MusicTrack => ({
        id: `netease_${r.id}`,
        title: extra?.name || r.name,
        artist: extra?.artists || r.artists,
        duration: r.duration / 1000,
        coverUrl: extra?.coverUrl || r.coverUrl,
        lyrics: extra?.lyrics,
        liked: false,
        addedAt: new Date().toISOString(),
    }), []);

    /** Play a Netease song. list＝畫面上的清單，整份當佇列；沒有清單（動態）才只加這一首 */
    const handlePlayNetease = useCallback(async (result: NeteaseSearchResult, list?: NeteaseSearchResult[]) => {
        const trackId = `netease_${result.id}`;
        const turn = takePlayTurn();
        beginMusicLoadingToast(trackId);
        const info = await getNeteasePlayInfo(result.id);
        if (playTurnPassed(turn)) return;
        if (!info.url) {
            showMusicToast(info.reason || "載入失敗，請稍後重試", 2600);
            return;
        }
        const detail = await getNeteaseSongDetail(result.id);
        const lyrics = await getNeteaseLyrics(result.id);
        if (playTurnPassed(turn)) return;
        const track = toMusicTrack(result, { lyrics, coverUrl: detail?.coverUrl, name: detail?.name, artists: detail?.artists });
        if (list) {
            player.setQueue(buildPlayQueue(list.map(r => toMusicTrack(r)), track));
        } else if (!player.queue.some(t => t.id === track.id)) {
            player.setQueue([track, ...player.queue]);
        }
        player.playUrl(info.url, track);
        if (info.trial) showMusicToast("VIP 歌曲，目前播放 30 秒試聽", 2600);
    }, [beginMusicLoadingToast, player, showMusicToast, toMusicTrack]);

    /** Play all tracks from a playlist — replace queue */
    const handlePlayAllNetease = useCallback(async (results: NeteaseSearchResult[]) => {
        if (results.length === 0) return;
        const turn = takePlayTurn();
        beginMusicLoadingToast(`netease_${results[0].id}`);
        let playable: { song: NeteaseSearchResult; url: string; index: number; trial: boolean } | null = null;
        let firstReason = "";
        for (let i = 0; i < results.length; i++) {
            const song = results[i];
            const info = await getNeteasePlayInfo(song.id);
            if (playTurnPassed(turn)) return;
            if (info.url) {
                playable = { song, url: info.url, index: i, trial: info.trial };
                break;
            }
            if (!firstReason && info.reason) firstReason = info.reason;
        }

        if (!playable) {
            showMusicToast(firstReason || "歌單內沒有可播放歌曲", 2600);
            return;
        }

        beginMusicLoadingToast(`netease_${playable.song.id}`);
        const detail = await getNeteaseSongDetail(playable.song.id);
        const lyrics = await getNeteaseLyrics(playable.song.id);
        if (playTurnPassed(turn)) return;
        const track = toMusicTrack(playable.song, { lyrics, coverUrl: detail?.coverUrl, name: detail?.name, artists: detail?.artists });
        // 有歌可播才換掉原本的佇列；歌單超過上限時，正在播的這首一定在裡面
        player.setQueue(buildPlayQueue(results.map(r => toMusicTrack(r)), track));
        player.playUrl(playable.url, track);
        if (playable.index > 0) showMusicToast(`已跳過 ${playable.index} 首不可播放歌曲${playable.trial ? "，目前播放 30 秒試聽" : ""}`, playable.trial ? 2600 : 2000);
        else if (playable.trial) showMusicToast("VIP 歌曲，目前播放 30 秒試聽", 2600);
    }, [beginMusicLoadingToast, player, showMusicToast, toMusicTrack]);

    const formatTime = (s: number) => {
        if (!s || !isFinite(s)) return "--:--";
        const m = Math.floor(s / 60);
        const sec = Math.floor(s % 60);
        return `${m}:${sec.toString().padStart(2, "0")}`;
    };

    const onSettingsSaved = (accountChanged = false) => {
        const neteaseOk = isNeteaseConfigured();
        setHasNetease(neteaseOk);
        playlistsRunRef.current += 1;
        setDailyView(null);
        setActivePlaylist(null);
        if (accountChanged) setAccountRun(run => run + 1);
        if (neteaseOk) {
            setTab("recommend");
            // API address may have changed — clear old cache and reload playlists
            kvRemove("music-playlists-cache");
            setPlaylistsLoading(true);
            setPlaylists([]);
            refreshPlaylists();
        } else {
            setTab("local");
            kvRemove("music-playlists-cache");
            setPlaylists([]);
            setPlaylistsLoading(false);
        }
    };

    // 切到別的分頁時，開著的歌單和每日推薦不在畫面上：標題和返回都照看得到的
    const dailyOpen = Boolean(dailyView) && tab === "recommend";
    const playlistOpen = Boolean(activePlaylist) && (tab === "recommend" || tab === "mine");

    return (
        <div className="music-app" data-own-accent={ownAccent ? "" : undefined} style={appBgStyle(bgCfg)} {...(player.currentTrack ? { "data-nowbar": "" } : {})}>
            {customCss && <SessionCustomCSS css={customCss} scope=".music-app" />}
            {musicToast && (
                <div className="music-toast-overlay">
                    <div className="music-toast-chip">
                        {musicToast === "載入音樂中..." ? (
                            <span className="ui-loading-toast-content">
                                <span className="ui-loading-spinner" />
                                <span>{musicToast}</span>
                            </span>
                        ) : musicToast}
                    </div>
                </div>
            )}

            {/* Header */}
            <div className="music-header">
                <div className="music-header-left">
                    <button className="music-header-action" onClick={() => {
                        if (dailyOpen) { setDailyView(null); }
                        else if (playlistOpen) { setActivePlaylist(null); }
                        else { onClose(); }
                    }} title="返回" aria-label="返回">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="15 18 9 12 15 6" />
                        </svg>
                    </button>
                </div>
                <div className="music-header-title">
                    {dailyOpen ? "每日推薦" : activePlaylist && tab === "recommend" ? "歌單詳情" : tab === "recommend" ? "" : tab === "search" ? "搜尋" : tab === "mine" ? "我的" : "裝置上的音樂"}
                </div>
                <div className="music-header-right">
                    <button className="music-header-action" onClick={() => setShowSettings(true)} title="設定" aria-label="設定">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                        </svg>
                    </button>
                </div>
            </div>

            {/* Tab content */}
            {tab === "recommend" && hasNetease && (dailyView ? (
                <DailySongsPage
                    songs={dailyView}
                    player={player}
                    formatTime={formatTime}
                    onPlayNetease={handlePlayNetease}
                    onPlayAll={handlePlayAllNetease}
                />
            ) : activePlaylist ? (
                <PlaylistsTab
                    player={player}
                    formatTime={formatTime}
                    onPlayNetease={handlePlayNetease}
                    onPlayAll={handlePlayAllNetease}
                    activePlaylist={activePlaylist}
                    setActivePlaylist={setActivePlaylist}
                    playlists={playlists}
                    loading={playlistsLoading}
                    onToast={showMusicToast}
                />
            ) : (
                <RecommendTab
                    key={accountRun}
                    formatTime={formatTime}
                    onPlayNetease={handlePlayNetease}
                    onPlayAll={handlePlayAllNetease}
                    onGoSearch={(keyword) => { setSearchKeyword(keyword ?? ""); setTab("search"); }}
                    onOpenDaily={setDailyView}
                    onOpenPlaylist={setActivePlaylist}
                />
            ))}

            {tab === "mine" && hasNetease && (
                <MineTab
                    player={player}
                    formatTime={formatTime}
                    onPlayNetease={handlePlayNetease}
                    onPlayAll={handlePlayAllNetease}
                    activePlaylist={activePlaylist}
                    setActivePlaylist={setActivePlaylist}
                    playlists={playlists}
                    loading={playlistsLoading}
                    onToast={showMusicToast}
                    onGoLocal={() => setTab("local")}
                    onOpenSettings={() => setShowSettings(true)}
                />
            )}

            {tab === "local" && (
                <>
                    {/* Header Action: Upload Area inside the tab - Removed inline version */}
                    <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.m4a,.aac,.ogg,.wav,.flac" multiple hidden onChange={(e) => handleUpload(e.target.files)} />

                    {/* Song list */}
                    {loading ? (
                        <div className="music-empty"><div className="music-empty-text">載入中...</div></div>
                    ) : tracks.length === 0 ? (
                        <div className="music-first">
                            <img className="music-first-cover" src="/dusk-sky.webp" alt="" />
                            <div className="mp-glass">
                                <h2 className="mp-song">還沒有音樂</h2>
                                <button className="system-primary" onClick={() => fileInputRef.current?.click()}>加入音樂</button>
                            </div>
                        </div>
                    ) : (
                        <SongList tracks={tracks} player={player} formatTime={formatTime} onDelete={handleDelete} onPlay={handlePlay} />
                    )}
                </>
            )}

            {tab === "search" && hasNetease && (
                <OnlineSearchTab initialQuery={searchKeyword} player={player} formatTime={formatTime} onPlayNetease={handlePlayNetease} />
            )}

            {/* 空清單直接在面板內上傳。 */}
            {tab === "local" && tracks.length > 0 && (
                <>
                    <button
                        className="music-fab-add"
                        onClick={() => fileInputRef.current?.click()}
                        title="新增裝置上的音樂"
                        style={{ bottom: player.currentTrack ? "calc(var(--music-tabs) + 72px)" : "calc(var(--music-tabs) + 16px)" }}
                    >
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="12" y1="5" x2="12" y2="19" />
                            <line x1="5" y1="12" x2="19" y2="12" />
                        </svg>
                    </button>
                </>
            )}

            {/* Bottom dock: mini player + tab bar share one glass slab */}
            <div className="music-bottom-dock">
            {player.currentTrack && (
                <div className="music-now-bar" onClick={player.openFullPlayer}>
                    <div className="music-birds">
                        <img src="/birds/小鸟1.png" className="music-bird bird-1" alt="bird" />
                        <img src="/birds/小鸟2.png" className="music-bird bird-2" alt="bird" />
                        <img src="/birds/小鸟3.png" className="music-bird bird-3" alt="bird" />
                        <img src="/birds/小鸟4.png" className="music-bird bird-4" alt="bird" />
                    </div>
                    <div className="music-now-bar-cover" {...(player.isPlaying ? { "data-playing": "" } : {})}>
                        {player.currentTrack.coverUrl ? (
                            <CoverImage src={player.currentTrack.coverUrl} alt="" />
                        ) : (
                            <div className="music-now-bar-cover-placeholder">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--c-music-accent)" strokeWidth="1.2">
                                    <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
                                </svg>
                            </div>
                        )}
                    </div>
                    <div className="music-now-bar-info">
                        <div className="music-now-bar-title">{player.currentTrack.title}</div>
                        <div className="music-now-bar-artist">{player.currentTrack.artist}</div>
                    </div>
                    <div className="music-now-bar-controls">
                        <button className="music-now-bar-btn" onClick={(e) => { e.stopPropagation(); player.prev(); }}>
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" /></svg>
                        </button>
                        <button className="music-now-bar-btn" onClick={(e) => { e.stopPropagation(); player.togglePlay(); }}>
                            {player.isPlaying ? (
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zm8 0h4v16h-4z" /></svg>
                            ) : (
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                            )}
                        </button>
                        <button className="music-now-bar-btn" onClick={(e) => { e.stopPropagation(); player.next(); }}>
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zm8.5 0h2V6h-2v12z" /></svg>
                        </button>
                    </div>
                </div>
            )}

            {/* Bottom tab bar */}
            {hasNetease && (<div className="music-tabbar">
                <button className="music-tabbar-item" {...(tab === "recommend" ? { "data-active": "" } : {})} onClick={() => { setTab("recommend"); setActivePlaylist(null); setDailyView(null); }}>
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5V21h-6v-6h-6v6H3z" /></svg>
                    <span>推薦</span>
                </button>
                <button className="music-tabbar-item" {...(tab === "search" ? { "data-active": "" } : {})} onClick={() => { if (tab !== "search") setSearchKeyword(""); setTab("search"); }}>
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                    <span>搜尋</span>
                </button>
                <button className="music-tabbar-item" {...(tab === "mine" ? { "data-active": "" } : {})} onClick={() => { setTab("mine"); setActivePlaylist(null); }}>
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 5-5.5 8-5.5s6.5 1.5 8 5.5" /></svg>
                    <span>我的</span>
                </button>
                <button className="music-tabbar-item" {...(tab === "local" ? { "data-active": "" } : {})} onClick={() => { setTab("local"); setActivePlaylist(null); }}>
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                    <span>裝置上</span>
                </button>
            </div>)}
            </div>

            {/* Settings Modal */}
            {showSettings && (
                <div className="music-settings-modal-overlay" onClick={() => setShowSettings(false)}>
                    <div className="music-settings-modal-dialog" onClick={(e) => e.stopPropagation()}>
                        <MusicSettingsTab onBack={() => setShowSettings(false)} onSaved={onSettingsSaved} onOpenCss={() => { setShowSettings(false); setShowCssEditor(true); }} />
                    </div>
                </div>
            )}

            {/* CSS Editor Modal */}
            {showCssEditor && (
                <div className="music-settings-modal-overlay" onClick={() => setShowCssEditor(false)}>
                    <div className="music-settings-modal-dialog" onClick={(e) => e.stopPropagation()}>
                        <MusicCssEditor onClose={() => setShowCssEditor(false)} onSave={setCustomCss} />
                    </div>
                </div>
            )}
        </div>
    );
}

// ── Recommend Tab (home) ──

function greetingByHour(): { hello: string; sub: string } {
    const h = new Date().getHours();
    if (h < 5) return { hello: "夜深了", sub: "適合戴上耳機的時刻" };
    if (h < 11) return { hello: "早上好", sub: "用一首歌開啟今天" };
    if (h < 14) return { hello: "中午好", sub: "午後小憩，來點輕音樂" };
    if (h < 18) return { hello: "下午好", sub: "為你準備了新的推薦" };
    if (h < 23) return { hello: "晚上好", sub: "今晚想聽點什麼" };
    return { hello: "夜深了", sub: "適合戴上耳機的時刻" };
}

function RecommendTab({ formatTime, onPlayNetease, onPlayAll, onGoSearch, onOpenDaily, onOpenPlaylist }: {
    formatTime: (s: number) => string;
    onPlayNetease: (r: NeteaseSearchResult, list?: NeteaseSearchResult[]) => void;
    onPlayAll: (results: NeteaseSearchResult[]) => void;
    onGoSearch: (keyword?: string) => void;
    onOpenDaily: (songs: NeteaseSearchResult[]) => void;
    onOpenPlaylist: (playlist: NeteasePlaylist) => void;
}) {
    const [dailySongs, setDailySongs] = useState<NeteaseSearchResult[]>(() => readMusicCache("music-recommend-daily", []));
    const [playlists, setPlaylists] = useState<NeteasePlaylist[]>(() => readMusicCache("music-recommend-playlists", []));
    const [hotSearches, setHotSearches] = useState<NeteaseHotSearch[]>(() => readMusicCache("music-recommend-hot-search", []));
    const [toplists, setToplists] = useState<NeteaseToplist[]>(() => readMusicCache("music-recommend-toplists", []));
    const [loading, setLoading] = useState(dailySongs.length + playlists.length + hotSearches.length === 0);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        Promise.all([
            getDailyRecommendSongs(),
            getRecommendResource().then(items => items.length > 0 ? items : getPersonalizedPlaylists(12)),
            getHotSearchDetail(),
            getToplists(),
        ]).then(([daily, recPlaylists, hot, charts]) => {
            if (cancelled) return;
            setDailySongs(daily);
            setPlaylists(recPlaylists);
            setHotSearches(hot);
            setToplists(charts);
            writeMusicCache("music-recommend-daily", daily);
            writeMusicCache("music-recommend-playlists", recPlaylists);
            writeMusicCache("music-recommend-hot-search", hot);
            writeMusicCache("music-recommend-toplists", charts);
        }).finally(() => {
            if (!cancelled) setLoading(false);
        });
        return () => { cancelled = true; };
    }, []);

    const hasRecommendContent = dailySongs.length + playlists.length + hotSearches.length + toplists.length > 0;
    const greeting = greetingByHour();
    const today = new Date();
    const dailyCover = dailySongs[0]?.coverUrl;

    return (
        <div className="music-discovery">
            {/* Greeting + search entry */}
            <div className="music-greet">
                <div className="music-greet-hello">{greeting.hello}</div>
                <div className="music-greet-sub">{dailySongs.length > 0 ? `根據你的口味，今天更新了 ${dailySongs.length} 首推薦` : greeting.sub}</div>
                <button className="music-search-pill" onClick={() => onGoSearch()}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                    <span>{hotSearches[0]?.keyword || "搜尋歌曲、歌手、歌單"}</span>
                </button>
            </div>

            {loading && !hasRecommendContent ? (
                <div className="music-empty"><div className="music-empty-text">載入推薦中...</div></div>
            ) : (
                <>
                    {/* Daily recommendation hero card — opens the daily page */}
                    {dailySongs.length > 0 && (
                        <div className="music-daily-card">
                            <button type="button" className="music-daily-open" onClick={() => onOpenDaily(dailySongs)}>
                                <AlbumArt cover={dailyCover} />
                                <span className="music-daily-inner">
                                    <span className="music-daily-date">每日推薦 · {today.getMonth() + 1} / {today.getDate()}</span>
                                    <span className="music-daily-title">今天為你選了 {dailySongs.length} 首</span>
                                    <span className="music-daily-sub">{dailySongs[0]?.name}{dailySongs[0]?.artists ? ` — ${dailySongs[0].artists}` : ""} 等</span>
                                </span>
                            </button>
                            <button
                                className="music-daily-play"
                                onClick={(e) => { e.stopPropagation(); onPlayAll(dailySongs); }}
                                title="播放全部"
                            >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                            </button>
                        </div>
                    )}

                    {/* Recommended playlists — horizontal rail */}
                    {playlists.length > 0 && (
                        <MusicSection title="為你推薦的歌單" action="更多靈感">
                            <div className="music-rail">
                                {playlists.slice(0, 10).map(pl => (
                                    <div key={pl.id} className="music-rail-card" onClick={() => onOpenPlaylist(pl)}>
                                        <div className="music-rail-cover">
                                            <CoverImage src={pl.coverUrl} alt="" />
                                            {(pl.playCount ?? 0) > 0 && (
                                                <span className="music-rail-count">▶ {formatMusicCount(pl.playCount!)}</span>
                                            )}
                                        </div>
                                        <div className="music-rail-name">{pl.name}</div>
                                    </div>
                                ))}
                            </div>
                        </MusicSection>
                    )}

                    {/* Top charts */}
                    {toplists.length > 0 && (
                        <MusicSection title="排行榜" action="每天更新">
                            <div className="music-chart-grid">
                                {toplists.slice(0, 4).map(chart => (
                                    <button key={chart.id} className="music-chart-card" onClick={() => onOpenPlaylist(chart)}>
                                        <CoverImage src={chart.coverUrl} alt="" className="music-chart-cover" />
                                        <div className="music-chart-info">
                                            <div className="music-chart-name">{chart.name}</div>
                                            {chart.tracks?.slice(0, 3).map((track, idx) => (
                                                <div key={idx} className="music-chart-track">
                                                    <em>{idx + 1}</em> {track.first}{track.second ? ` - ${track.second}` : ""}
                                                </div>
                                            ))}
                                        </div>
                                        {chart.updateFrequency && <span className="music-chart-freq">{chart.updateFrequency}</span>}
                                    </button>
                                ))}
                            </div>
                        </MusicSection>
                    )}

                    {/* Hot searches */}
                    {hotSearches.length > 0 && (
                        <MusicSection title="熱搜" action="即時">
                            <div className="music-hot-list">
                                {hotSearches.slice(0, 8).map((item, idx) => (
                                    <button key={`${item.keyword}-${idx}`} className="music-hot-item" onClick={() => onGoSearch(item.keyword)}>
                                        <span className="music-hot-rank" {...(idx < 3 ? { "data-top": "" } : {})}>{idx + 1}</span>
                                        <span className="music-hot-word">{item.keyword}</span>
                                        {item.content && <span className="music-hot-desc">{item.content}</span>}
                                    </button>
                                ))}
                            </div>
                        </MusicSection>
                    )}
                </>
            )}
        </div>
    );
}

// ── Daily Recommendation Page (second-level, like a playlist) ──
function DailySongsPage({ songs, player, formatTime, onPlayNetease, onPlayAll }: {
    songs: NeteaseSearchResult[];
    player: MusicControlsValue;
    formatTime: (s: number) => string;
    onPlayNetease: (r: NeteaseSearchResult, list?: NeteaseSearchResult[]) => void;
    onPlayAll: (results: NeteaseSearchResult[]) => void;
}) {
    const today = new Date();
    return (
        <div className="music-playlist-detail">
            <div className="music-pl-hero">
                <div className="music-pl-hero-cover">
                    {songs[0]?.coverUrl && <CoverImage src={songs[0].coverUrl} alt="" />}
                    <span className="music-rail-count">{today.getMonth() + 1} / {today.getDate()}</span>
                </div>
                <div className="music-pl-hero-info">
                    <div className="music-pl-hero-name">每日推薦</div>
                    <div className="music-pl-hero-meta">
                        <span>根據你的口味生成</span>
                        <span>{songs.length} 首</span>
                    </div>
                    <div className="music-pl-hero-tags"><span>每天 6:00 更新</span></div>
                </div>
            </div>
            <div className="music-playlist-detail-header">
                <button className="music-playlist-play-all" onClick={() => onPlayAll(songs)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                    <span>播放全部</span>
                    <i>{songs.length}首</i>
                </button>
            </div>
            <div className="music-list">
                {songs.map((r, idx) => {
                    const isCurrent = player.currentTrack?.id === `netease_${r.id}`;
                    return (
                        <div key={r.id} className="music-song" {...(isCurrent ? { "data-playing": "" } : {})} style={{ animationDelay: `${Math.min(idx * 0.03, 0.4)}s` }} onClick={() => onPlayNetease(r, songs)}>
                            {isCurrent && player.isPlaying ? (
                                <span className="music-song-idx"><span className="music-wave music-queue-wave">{[0, 1, 2].map(i => <span key={i} className="music-wave-bar" style={{ animationDelay: `${i * 0.15}s` }} />)}</span></span>
                            ) : (
                                <span className="music-song-idx">{idx + 1}</span>
                            )}
                            <div className="music-song-info">
                                <div className="music-song-title">{r.name}</div>
                                <div className="music-song-artist">{r.artists}{r.album ? ` · ${r.album}` : ""}</div>
                            </div>
                            <div className="music-song-duration">{formatTime(r.duration / 1000)}</div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

// ── Mine Tab（網易雲「我的」頁式排版：全部真資料，拿不到的板塊直接隱藏） ──
function MineTab({ player, formatTime, onPlayNetease, onPlayAll, activePlaylist, setActivePlaylist, playlists, loading, onToast, onGoLocal, onOpenSettings }: {
    player: MusicControlsValue;
    formatTime: (s: number) => string;
    onPlayNetease: (r: NeteaseSearchResult, list?: NeteaseSearchResult[]) => void;
    onPlayAll: (results: NeteaseSearchResult[]) => void;
    activePlaylist: NeteasePlaylist | null;
    setActivePlaylist: (pl: NeteasePlaylist | null) => void;
    playlists: NeteasePlaylist[];
    loading: boolean;
    onToast: (text: string) => void;
    onGoLocal: () => void;
    onOpenSettings: () => void;
}) {
    const [weekRecords, setWeekRecords] = useState<NeteasePlayRecord[]>(() => readMusicCache("music-user-week-records", []));
    const [userDetail, setUserDetail] = useState<NeteaseUserDetail | null>(() => readMusicCache("music-user-detail", null));
    const [recentSongs, setRecentSongs] = useState<NeteaseSearchResult[]>(() => readMusicCache("music-user-recent-songs", []));
    const [djRadios, setDjRadios] = useState<NeteaseDjRadio[]>(() => readMusicCache("music-user-dj-sublist", []));
    const [subAlbums, setSubAlbums] = useState<NeteaseAlbumSub[]>(() => readMusicCache("music-user-album-sublist", []));
    const [userEvents, setUserEvents] = useState<NeteaseUserEvent[]>(() => readMusicCache("music-user-events", []));
    const [mineTab, setMineTab] = useState<"music" | "podcast" | "note">("music");
    const [mineSub, setMineSub] = useState<"recent" | "created" | "collected" | "album">("recent");
    const [openRadioId, setOpenRadioId] = useState<number | null>(null);
    const [radioPrograms, setRadioPrograms] = useState<Record<number, NeteaseDjProgram[]>>({});
    const [heartBusy, setHeartBusy] = useState(false);

    useEffect(() => {
        let cancelled = false;
        const cfg = loadMusicApiConfig();
        if (!cfg.baseUrl.trim()) return;
        getUserRecordWithCounts(1).then(records => {
            if (cancelled) return;
            setWeekRecords(records);
            writeMusicCache("music-user-week-records", records);
        });
        getUserDetail().then(detail => {
            if (cancelled || !detail) return;
            setUserDetail(detail);
            writeMusicCache("music-user-detail", detail);
        });
        getRecentSongs().then(songs => {
            if (cancelled || songs.length === 0) return;
            setRecentSongs(songs);
            writeMusicCache("music-user-recent-songs", songs);
        });
        getDjSublist().then(radios => {
            if (cancelled) return;
            setDjRadios(radios);
            writeMusicCache("music-user-dj-sublist", radios);
        });
        getAlbumSublist().then(albums => {
            if (cancelled) return;
            setSubAlbums(albums);
            writeMusicCache("music-user-album-sublist", albums);
        });
        getUserEvents().then(events => {
            if (cancelled) return;
            setUserEvents(events);
            writeMusicCache("music-user-events", events);
        });
        return () => { cancelled = true; };
    }, []);

    if (activePlaylist) {
        return (
            <PlaylistsTab
                player={player}
                formatTime={formatTime}
                onPlayNetease={onPlayNetease}
                onPlayAll={onPlayAll}
                activePlaylist={activePlaylist}
                setActivePlaylist={setActivePlaylist}
                playlists={playlists}
                loading={loading}
                onToast={onToast}
            />
        );
    }

    // ── 派生資料（週報按播放次數估算，標註見卡片腳註） ──
    const totalPlays = weekRecords.reduce((sum, r) => sum + r.playCount, 0);
    const estimatedHours = weekRecords.reduce((sum, r) => sum + r.playCount * (r.song.duration / 1000), 0) / 3600;
    const artistCounts = new Map<string, number>();
    for (const r of weekRecords) {
        const first = (r.song.artists || "").split("/")[0];
        if (first) artistCounts.set(first, (artistCounts.get(first) || 0) + r.playCount);
    }
    const topArtist = [...artistCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const topSongs = weekRecords.slice(0, 7);
    const maxPlay = Math.max(1, ...topSongs.map(r => r.playCount));

    const likePlaylist = playlists.find(pl => pl.specialType === 5 && !pl.subscribed) ?? playlists.find(pl => !pl.subscribed && (pl.name.includes("喜歡的音樂") || pl.name.includes("喜欢的音乐"))) ?? null;
    const createdPlaylists = playlists.filter(pl => !pl.subscribed && pl !== likePlaylist);
    const collectedPlaylists = playlists.filter(pl => pl.subscribed);
    const recentList = recentSongs.length > 0 ? recentSongs : weekRecords.map(r => r.song);

    const startHeartMode = async () => {
        if (!likePlaylist || heartBusy) return;
        setHeartBusy(true);
        try {
            const likeTracks = await getPlaylistTracks(likePlaylist.id);
            const seed = likeTracks[0];
            if (!seed) { onToast("喜歡列表是空的，先收藏幾首歌"); return; }
            const smart = await getIntelligenceList(seed.id, likePlaylist.id);
            if (smart.length === 0) { onToast("心動模式介面不可用"); return; }
            onPlayAll([seed, ...smart.filter(track => track.id !== seed.id)]);
            onToast("心動模式已開啟");
        } finally {
            setHeartBusy(false);
        }
    };

    const openRadio = async (radio: NeteaseDjRadio) => {
        if (openRadioId === radio.id) { setOpenRadioId(null); return; }
        setOpenRadioId(radio.id);
        if (!radioPrograms[radio.id]) {
            const programs = await getDjPrograms(radio.id);
            setRadioPrograms(prev => ({ ...prev, [radio.id]: programs }));
        }
    };

    const playProgram = (radio: NeteaseDjRadio, program: NeteaseDjProgram) => {
        const toSong = (p: NeteaseDjProgram): NeteaseSearchResult => ({
            id: p.mainSongId,
            name: p.name,
            artists: radio.dj || radio.name,
            album: radio.name,
            duration: p.duration,
            coverUrl: p.coverUrl || radio.picUrl,
        });
        onPlayNetease(toSong(program), (radioPrograms[radio.id] || []).map(toSong));
    };

    const playAlbum = async (album: NeteaseAlbumSub) => {
        const tracks = await getAlbumTracks(album.id);
        if (tracks.length === 0) { onToast("專輯曲目拉取失敗"); return; }
        onPlayAll(tracks);
        onToast("播放專輯「" + album.name + "」");
    };

    const statItems: Array<{ label: string; value: string }> = [];
    if (typeof userDetail?.follows === "number") statItems.push({ label: "關注", value: String(userDetail.follows) });
    if (typeof userDetail?.followeds === "number") statItems.push({ label: "粉絲", value: String(userDetail.followeds) });
    if (userDetail?.level) statItems.push({ label: "", value: "Lv." + userDetail.level });
    if (userDetail?.listenSongs) statItems.push({ label: "首", value: userDetail.listenSongs.toLocaleString() });

    return (
        <div className="music-discovery music-mine">
            {/* 頭部：無獨立背景，整頁共用 App 背景 */}
            <div className="music-mine-hero">
                <div className="music-mine-hero-body">
                    <div className="music-mine-ava">
                        {userDetail?.avatarUrl ? <img src={userDetail.avatarUrl} alt="" /> : <span>{firstChar(userDetail?.nickname || "我")}</span>}
                    </div>
                    <div className="music-mine-name">{userDetail?.nickname || "未登入"}</div>
                    {userDetail?.signature && <div className="music-mine-sig">{userDetail.signature}</div>}
                    {statItems.length > 0 && (
                        <div className="music-mine-stats">
                            {statItems.map(item => (
                                <span key={item.label}><b>{item.value}</b>{item.label}</span>
                            ))}
                        </div>
                    )}
                    <div className="music-mine-chips">
                        <button onClick={() => { setMineTab("music"); setMineSub("recent"); }}>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
                            最近
                        </button>
                        <button onClick={onGoLocal}>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v10" /><path d="m8 9 4 4 4-4" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>
                            裝置上
                        </button>
                        <button onClick={() => { setMineTab("music"); setMineSub("created"); }}>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h13" /><path d="M3 12h9" /><path d="M3 18h6" /><circle cx="17.5" cy="17" r="2.5" /><path d="M20 17V9l3-1" /></svg>
                            歌單
                        </button>
                        <button onClick={onOpenSettings}>
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 21v-6" /><path d="M5 11V3" /><path d="M12 21v-9" /><path d="M12 8V3" /><path d="M19 21v-4" /><path d="M19 13V3" /><path d="M3 15h4" /><path d="M10 8h4" /><path d="M17 17h4" /></svg>
                            設定
                        </button>
                    </div>
                </div>
            </div>

            {/* 歌單封面橫滑 */}
            {playlists.length > 0 && (
                <div className="music-mine-covers">
                    {playlists.slice(0, 10).map(pl => (
                        <div key={pl.id} className="music-mine-cover-card" onClick={() => setActivePlaylist(pl)}>
                            {pl.coverUrl && <CoverImage src={pl.coverUrl} alt="" />}
                            <span>{pl.name}</span>
                        </div>
                    ))}
                </div>
            )}

            {/* 頂層 tabs：播客/筆記拿不到內容就不出現 */}
            {(djRadios.length > 0 || userEvents.length > 0) && (
                <div className="music-mine-tabs">
                    <button {...(mineTab === "music" ? { "data-active": "" } : {})} onClick={() => setMineTab("music")}>音樂</button>
                    {djRadios.length > 0 && <button {...(mineTab === "podcast" ? { "data-active": "" } : {})} onClick={() => setMineTab("podcast")}>播客</button>}
                    {userEvents.length > 0 && <button {...(mineTab === "note" ? { "data-active": "" } : {})} onClick={() => setMineTab("note")}>筆記</button>}
                </div>
            )}

            {mineTab === "music" && (
                <>
                    <div className="music-mine-subtabs">
                        <button {...(mineSub === "recent" ? { "data-active": "" } : {})} onClick={() => setMineSub("recent")}>近期</button>
                        <button {...(mineSub === "created" ? { "data-active": "" } : {})} onClick={() => setMineSub("created")}>建立<sup>{createdPlaylists.length + (likePlaylist ? 1 : 0)}</sup></button>
                        {collectedPlaylists.length > 0 && <button {...(mineSub === "collected" ? { "data-active": "" } : {})} onClick={() => setMineSub("collected")}>收藏<sup>{collectedPlaylists.length}</sup></button>}
                        {subAlbums.length > 0 && <button {...(mineSub === "album" ? { "data-active": "" } : {})} onClick={() => setMineSub("album")}>專輯<sup>{subAlbums.length}</sup></button>}
                    </div>

                    {mineSub === "recent" && (
                        <>
                            {topSongs.length > 0 && (
                                <div className="music-week-card">
                                    <div className="music-week-eyebrow">聽歌週報</div>
                                    <div className="music-week-big">
                                        本週聽了 <em>{totalPlays}</em> 次{estimatedHours >= 0.1 ? <>，約 <em>{Math.round(estimatedHours * 10) / 10}</em> 小時</> : null}
                                    </div>
                                    {topArtist && <div className="music-week-sub">最常聽：{topArtist}</div>}
                                    <div className="music-week-bars">
                                        {topSongs.map(r => (
                                            <div key={r.song.id} className="music-week-bar" title={r.song.name + " · " + r.playCount + "次"} onClick={() => onPlayNetease(r.song)}>
                                                <i style={{ height: Math.max(12, Math.round(r.playCount / maxPlay * 100)) + "%" }} />
                                                <span>{clipText(r.song.name, 4)}</span>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="music-week-note">時長按播放次數 × 歌曲長度估算</div>
                                </div>
                            )}
                            {recentList.length > 0 ? (
                                <MusicSection title="最近播放" action={recentList.length + " 首"}>
                                    <div className="music-list music-list-compact">
                                        {recentList.slice(0, 30).map((song, idx) => (
                                            <NeteaseSongRow key={song.id + "_" + idx} song={song} index={idx} formatTime={formatTime} onPlay={(s) => onPlayNetease(s, recentList.slice(0, 30))} />
                                        ))}
                                    </div>
                                </MusicSection>
                            ) : (
                                <div className="music-empty"><div className="music-empty-text">還沒有播放記錄</div></div>
                            )}
                        </>
                    )}

                    {mineSub === "created" && (
                        <div className="music-mine-pl-list">
                            {likePlaylist && (
                                <div className="music-mine-pl-row music-mine-like-row" onClick={() => setActivePlaylist(likePlaylist)}>
                                    <div className="music-mine-pl-cover">
                                        {likePlaylist.coverUrl && <CoverImage src={likePlaylist.coverUrl} alt="" />}
                                        <span className="music-mine-like-heart">♥</span>
                                    </div>
                                    <div className="music-mine-pl-info">
                                        <div className="music-mine-pl-name">{likePlaylist.name}</div>
                                        <div className="music-mine-pl-meta">
                                            {likePlaylist.trackCount} 首{typeof likePlaylist.playCount === "number" ? " · " + formatMusicCount(likePlaylist.playCount) + "次播放" : ""}
                                        </div>
                                    </div>
                                    <button
                                        className="music-heart-btn"
                                        disabled={heartBusy}
                                        onClick={e => { e.stopPropagation(); void startHeartMode(); }}
                                    >
                                        {heartBusy ? "..." : "♥ 心動模式"}
                                    </button>
                                </div>
                            )}
                            {createdPlaylists.map(pl => (
                                <MinePlaylistRow key={pl.id} playlist={pl} onOpen={setActivePlaylist} />
                            ))}
                        </div>
                    )}

                    {mineSub === "collected" && (
                        <div className="music-mine-pl-list">
                            {collectedPlaylists.map(pl => (
                                <MinePlaylistRow key={pl.id} playlist={pl} onOpen={setActivePlaylist} />
                            ))}
                        </div>
                    )}

                    {mineSub === "album" && (
                        <div className="music-mine-pl-list">
                            {subAlbums.map(album => (
                                <div key={album.id} className="music-mine-pl-row" onClick={() => void playAlbum(album)}>
                                    <div className="music-mine-pl-cover music-mine-album-cover">
                                        {album.picUrl && <img src={album.picUrl} alt="" />}
                                    </div>
                                    <div className="music-mine-pl-info">
                                        <div className="music-mine-pl-name">{album.name}</div>
                                        <div className="music-mine-pl-meta">{album.artist}{album.size ? " · " + album.size + " 首" : ""}</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}

            {mineTab === "podcast" && (
                <div className="music-mine-pl-list">
                    {djRadios.map(radio => (
                        <div key={radio.id}>
                            <div className="music-mine-pl-row" onClick={() => void openRadio(radio)}>
                                <div className="music-mine-pl-cover music-mine-album-cover">
                                    {radio.picUrl && <img src={radio.picUrl} alt="" />}
                                </div>
                                <div className="music-mine-pl-info">
                                    <div className="music-mine-pl-name">{radio.name}</div>
                                    <div className="music-mine-pl-meta">
                                        {radio.dj}{radio.programCount ? " · " + radio.programCount + " 期" : ""}{radio.lastProgramName ? " · 最新：" + radio.lastProgramName : ""}
                                    </div>
                                </div>
                            </div>
                            {openRadioId === radio.id && (
                                <div className="music-mine-radio-eps">
                                    {(radioPrograms[radio.id] || []).map(program => (
                                        <div key={program.id} className="music-mine-ep-row" onClick={() => playProgram(radio, program)}>
                                            <span className="music-mine-ep-name">{program.name}</span>
                                            <span className="music-mine-ep-meta">{formatTime(program.duration / 1000)}</span>
                                        </div>
                                    ))}
                                    {!radioPrograms[radio.id] && <div className="music-mine-ep-row music-mine-ep-loading">載入節目...</div>}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {mineTab === "note" && (
                <div className="music-mine-events">
                    {userEvents.map(ev => (
                        <div key={ev.id} className="music-mine-event-card">
                            {ev.text && <div className="music-mine-event-text">{ev.text}</div>}
                            {ev.pics.length > 0 && (
                                <div className="music-mine-event-pics">
                                    {ev.pics.slice(0, 3).map((pic, idx) => <img key={idx} src={pic} alt="" />)}
                                </div>
                            )}
                            {ev.song && (
                                <div className="music-mine-event-song" onClick={() => onPlayNetease(ev.song!)}>
                                    ♪ {ev.song.name} — {ev.song.artists}
                                </div>
                            )}
                            {ev.time && <div className="music-mine-event-time">{new Date(ev.time).toLocaleDateString("zh-CN")}</div>}
                        </div>
                    ))}
                </div>
            )}

            {playlists.length === 0 && !loading && (
                <div className="music-empty"><div className="music-empty-text">沒有雲端歌單，請先在設定中登入網易雲帳號</div></div>
            )}
        </div>
    );
}

function MinePlaylistRow({ playlist, onOpen }: { playlist: NeteasePlaylist; onOpen: (pl: NeteasePlaylist) => void }) {
    return (
        <div className="music-mine-pl-row" onClick={() => onOpen(playlist)}>
            <div className="music-mine-pl-cover">
                {playlist.coverUrl && <CoverImage src={playlist.coverUrl} alt="" />}
            </div>
            <div className="music-mine-pl-info">
                <div className="music-mine-pl-name">{playlist.name}</div>
                <div className="music-mine-pl-meta">
                    {playlist.trackCount} 首{typeof playlist.playCount === "number" ? " · " + formatMusicCount(playlist.playCount) + "次播放" : ""}
                </div>
            </div>
        </div>
    );
}

function MusicSection({ title, action, children }: { title: string; action?: string; children: ReactNode }) {
    return (
        <section className="music-section">
            <div className="music-section-head">
                <h3>{title}</h3>
                {action && <span>{action}</span>}
            </div>
            {children}
        </section>
    );
}

function PlaylistGrid({ playlists, onOpen }: { playlists: NeteasePlaylist[]; onOpen: (playlist: NeteasePlaylist) => void }) {
    return (
        <div className="music-playlist-grid">
            {playlists.map(pl => (
                <div key={pl.id} className="music-playlist-card" onClick={() => onOpen(pl)}>
                    <div className="music-playlist-cover">
                        <CoverImage src={pl.coverUrl} alt="" />
                        <span className="music-playlist-count">{formatMusicCount(pl.trackCount)}</span>
                    </div>
                    <div className="music-playlist-name">{pl.name}</div>
                </div>
            ))}
        </div>
    );
}

function NeteaseSongRow({ song, index, formatTime, onPlay }: {
    song: NeteaseSearchResult;
    index: number;
    formatTime: (s: number) => string;
    onPlay: (song: NeteaseSearchResult) => void;
}) {
    return (
        <div className="music-song" style={{ animationDelay: `${Math.min(index * 0.04, 0.5)}s` }} onClick={() => onPlay(song)}>
            <div className="music-song-cover">
                <CoverImage src={song.coverUrl} />
            </div>
            <div className="music-song-info">
                <div className="music-song-title">{song.name}</div>
                <div className="music-song-artist">{song.artists}{song.album ? ` · ${song.album}` : ""}</div>
            </div>
            <div className="music-song-duration">{formatTime(song.duration / 1000)}</div>
        </div>
    );
}

function AlbumArt({ cover }: { cover?: string }) {
    return <CoverImage className="music-first-cover" src={cover} />;
}

function LocalPlayer({ track, index, onPlay, formatTime }: {
    track: MusicTrack;
    index: number;
    onPlay: (track: MusicTrack) => void;
    formatTime: (s: number) => string;
}) {
    const { currentTime, duration, isPlaying, togglePlay } = useMusicPlayer();
    const selected = index >= 0;
    const playing = selected && isPlaying;
    const total = selected && duration > 0 ? duration : track.duration;
    const elapsed = selected ? currentTime : 0;
    return (
        <button type="button" className="music-local-player" data-playing={playing || undefined}
            aria-label={`${playing ? "暫停" : "播放"}《${track.title}》`}
            onClick={() => selected ? togglePlay() : onPlay(track)}>
            <span className="music-album" key={track.id}>
                <AlbumArt cover={track.coverUrl} />
                <span className="music-deck-index">{String(Math.max(0, index) + 1).padStart(2, "0")}</span>
            </span>
            <span className="music-transport">
                <span className="music-transport-meta">
                    <small>{playing ? "播放中" : selected ? "已暫停" : "準備播放"}</small>
                    <strong>{track.title}</strong>
                    <span>{track.artist}</span>
                </span>
                <span className="music-transport-toggle">
                    {playing ? <Pause fill="currentColor" size={19} /> : <Play fill="currentColor" size={19} />}
                </span>
            </span>
            {selected && (
                <span className="music-elapsed">
                    {elapsed ? formatTime(elapsed) : "0:00"}
                    <span><i style={{ width: `${total > 0 ? Math.min(100, 100 * elapsed / total) : 0}%` }} /></span>
                    {formatTime(total)}
                </span>
            )}
        </button>
    );
}

/** 放歌時私聊會帶上歌名和歌詞：在音樂這邊先說一聲 */
const LISTEN_NOTE = "放歌時去私聊，他會知道你在聽哪首";

// ── Song List (local) ──
function SongList({ tracks, player, formatTime, onDelete, onPlay }: {
    tracks: MusicTrack[];
    player: MusicControlsValue;
    formatTime: (s: number) => string;
    onDelete: (id: string, e: React.MouseEvent) => void;
    onPlay: (t: MusicTrack) => void;
}) {
    const [deleteTarget, setDeleteTarget] = useState<MusicTrack | null>(null);
    const currentIndex = tracks.findIndex(track => track.id === player.currentTrack?.id);

    return (
        <div className="music-list music-local">
            <LocalPlayer track={tracks[currentIndex] ?? tracks[0]} index={currentIndex} onPlay={onPlay} formatTime={formatTime} />
            <p className="music-settings-hint music-local-note">{LISTEN_NOTE}</p>
            <h2 className="music-local-heading">全部曲目 <span>{tracks.length} 首</span></h2>
            {tracks.map((track, idx) => {
                const isCurrent = player.currentTrack?.id === track.id;
                return (
                    <div key={track.id} className="music-song" {...(isCurrent ? { "data-playing": "" } : {})} style={{ animationDelay: `${Math.min(idx * 0.04, 0.5)}s` }}>
                        <div className="music-song-cover">
                            <CoverImage src={track.coverUrl} />
                            {isCurrent && player.isPlaying && (
                                <div className="music-song-playing-overlay">
                                    <div className="music-wave">{[0, 1, 2, 3].map(i => <span key={i} className="music-wave-bar" style={{ animationDelay: `${i * 0.15}s` }} />)}</div>
                                </div>
                            )}
                        </div>
                        <div className="music-song-info">
                            <button type="button" className="music-song-title" onClick={() => onPlay(track)}>{track.title}</button>
                            <div className="music-song-artist">
                                {track.liked && (
                                    <svg className="music-song-liked" role="img" aria-label="已喜歡" width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                                    </svg>
                                )}
                                {track.artist}
                            </div>
                        </div>
                        <div className="music-song-duration">{formatTime(track.duration)}</div>
                        <div className="music-song-actions">
                            <button className="music-song-action-btn" data-danger="" aria-label={`刪除《${track.title}》`} onClick={(e) => { e.stopPropagation(); setDeleteTarget(track); }}>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                </svg>
                            </button>
                        </div>
                    </div>
                );
            })}

            {/* Delete confirm modal */}
            {deleteTarget && (
                <div className="music-settings-modal-overlay" onClick={() => setDeleteTarget(null)}>
                    <div className="music-settings-modal-dialog music-confirm-dialog" onClick={e => e.stopPropagation()}>
                        <div className="music-settings-header"><h2>刪除確認</h2></div>
                        <div className="music-settings-body">
                            <div className="music-confirm-text">確定刪除「{deleteTarget.title}」嗎？</div>
                            <div className="music-settings-actions">
                                <button className="music-settings-btn" onClick={() => setDeleteTarget(null)}>取消</button>
                                <button className="music-settings-btn music-settings-btn-danger" onClick={(e) => { onDelete(deleteTarget.id, e); setDeleteTarget(null); }}>刪除</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
}

// ── Online Search Tab ──
function OnlineSearchTab({ initialQuery, player, formatTime, onPlayNetease }: {
    initialQuery: string;
    player: MusicControlsValue;
    formatTime: (s: number) => string;
    onPlayNetease: (r: NeteaseSearchResult, list?: NeteaseSearchResult[]) => void;
}) {
    const [query, setQuery] = useState(initialQuery);
    const [results, setResults] = useState<NeteaseSearchResult[]>([]);
    const [searching, setSearching] = useState(Boolean(initialQuery));
    const [searchedFor, setSearchedFor] = useState("");
    const [failed, setFailed] = useState(false);
    const searchRunRef = useRef(0);

    const search = async (keyword: string) => {
        // 只收最後一次搜尋的結果
        const run = ++searchRunRef.current;
        setSearching(true);
        const r = await searchNetease(keyword, 20, { throwOnError: true }).catch(() => null);
        if (run !== searchRunRef.current) return;
        setFailed(!r);
        setResults(r ?? []);
        setSearchedFor(keyword);
        setSearching(false);
    };
    const doSearch = () => {
        const keyword = query.trim();
        if (keyword) void search(keyword);
    };

    // 從熱搜進來：先列出結果，要聽哪一首自己點
    useEffect(() => {
        if (initialQuery) void search(initialQuery);
        return () => { searchRunRef.current += 1; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialQuery]);

    return (
        <div className="music-search-tab">
            <div className="music-search-bar">
                <input
                    className="music-search-input"
                    placeholder="搜尋歌曲、歌手..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) doSearch(); }}
                />
                <button className="music-search-btn" onClick={doSearch} disabled={searching} title="搜尋">
                    {searching ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="music-spin">
                            <line x1="12" y1="2" x2="12" y2="6"></line><line x1="12" y1="18" x2="12" y2="22"></line><line x1="4.93" y1="4.93" x2="7.76" y2="7.76"></line><line x1="16.24" y1="16.24" x2="19.07" y2="19.07"></line><line x1="2" y1="12" x2="6" y2="12"></line><line x1="18" y1="12" x2="22" y2="12"></line><line x1="4.93" y1="19.07" x2="7.76" y2="16.24"></line><line x1="16.24" y1="7.76" x2="19.07" y2="4.93"></line>
                        </svg>
                    ) : (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                        </svg>
                    )}
                </button>
            </div>

            {results.length > 0 ? (
                <div className="music-list">
                    {results.map((r, idx) => (
                        <div key={r.id} className="music-song" style={{ animationDelay: `${Math.min(idx * 0.04, 0.5)}s` }} onClick={() => onPlayNetease(r, results)}>
                            <div className="music-song-cover">
                                <CoverImage src={r.coverUrl} />
                            </div>
                            <div className="music-song-info">
                                <div className="music-song-title">{r.name}</div>
                                <div className="music-song-artist">{r.artists}{r.album ? ` · ${r.album}` : ""}</div>
                            </div>
                            <div className="music-song-duration">{formatTime(r.duration / 1000)}</div>
                        </div>
                    ))}
                </div>
            ) : searching ? (
                <div className="music-empty"><div className="music-empty-text">搜尋中...</div></div>
            ) : (
                <div className="music-empty">
                    <div className="music-empty-icon">
                        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
                    </div>
                    <div className="music-empty-text">{failed ? "連不上音樂服務，再試一次" : searchedFor ? `找不到「${searchedFor}」` : "搜尋網易雲音樂"}</div>
                </div>
            )}
        </div>
    );
}

// ── Playlists Tab ──
function PlaylistsTab({ player, formatTime, onPlayNetease, onPlayAll, activePlaylist, setActivePlaylist, playlists, loading, onToast }: {
    player: MusicControlsValue;
    formatTime: (s: number) => string;
    onPlayNetease: (r: NeteaseSearchResult, list?: NeteaseSearchResult[]) => void;
    onPlayAll: (results: NeteaseSearchResult[]) => void;
    activePlaylist: NeteasePlaylist | null;
    setActivePlaylist: (pl: NeteasePlaylist | null) => void;
    playlists: NeteasePlaylist[];
    loading: boolean;
    onToast: (text: string) => void;
}) {
    const [tracks, setTracks] = useState<NeteaseSearchResult[]>([]);
    const [loadingTracks, setLoadingTracks] = useState(false);
    const [detail, setDetail] = useState<NeteasePlaylistDetail | null>(null);
    const [isSubscribed, setIsSubscribed] = useState(false);
    const [subDelta, setSubDelta] = useState(0);
    const [subscribing, setSubscribing] = useState(false);
    const [showComments, setShowComments] = useState(false);
    /** 打開這張歌單之後她按的收藏：比較早送出的查詢晚回來時，照她按的 */
    const collectedRef = useRef<boolean | null>(null);

    // Fetch rich playlist meta (play count / tags / description)
    useEffect(() => {
        collectedRef.current = null;
        setShowComments(false);
        setSubDelta(0);
        setIsSubscribed(false);
        if (!activePlaylist) {
            setDetail(null);
            return;
        }
        let cancelled = false;
        const cacheKey = `music-playlist-detail-${activePlaylist.id}`;
        const cached = readMusicCache<NeteasePlaylistDetail | null>(cacheKey, null);
        if (cached) {
            setDetail(cached);
            setIsSubscribed(!!cached.subscribed);
        }
        getPlaylistDetail(activePlaylist.id).then(d => {
            if (cancelled || !d) return;
            const collected = collectedRef.current;
            setDetail(d);
            if (collected === null) {
                setIsSubscribed(!!d.subscribed);
                setSubDelta(0);
            }
            writeMusicCache(cacheKey, collected === null ? d : { ...d, subscribed: collected });
        });
        return () => { cancelled = true; };
    }, [activePlaylist]);

    const shownIdRef = useRef<number | undefined>(undefined);
    shownIdRef.current = activePlaylist?.id;
    const handleCollect = async () => {
        if (!activePlaylist || subscribing) return;
        const next = !isSubscribed;
        const forId = activePlaylist.id;
        setSubscribing(true);
        const result = await subscribePlaylist(forId, next);
        setSubscribing(false);
        onToast(result.message);
        if (result.ok && shownIdRef.current === forId) {
            collectedRef.current = next;
            setIsSubscribed(next);
            setSubDelta(d => d + (next ? 1 : -1));
        }
    };

    // Clear tracks when navigating back to playlist list
    useEffect(() => {
        if (!activePlaylist) {
            setTracks([]);
            return;
        }

        let cancelled = false;
        const cacheKey = `music-playlist-tracks-${activePlaylist.id}`;
        let shown = false;
        try {
            const cached = kvGet(cacheKey);
            if (cached) { setTracks(JSON.parse(cached)); setLoadingTracks(false); shown = true; }
            else { setLoadingTracks(true); }
        } catch { setLoadingTracks(true); }

        getPlaylistTracks(activePlaylist.id, { throwOnError: true }).then((nextTracks) => {
            if (cancelled) return;
            setTracks(nextTracks);
            setLoadingTracks(false);
            if (nextTracks.length > 0) kvSet(cacheKey, JSON.stringify(nextTracks));
            else kvRemove(cacheKey);
        }).catch(() => {
            if (cancelled) return;
            // 存著的還看得到就留著
            setLoadingTracks(false);
            if (!shown) onToast("連不上音樂服務，稍後再打開");
        });

        return () => { cancelled = true; };
    }, [activePlaylist]);

    const openPlaylist = async (pl: NeteasePlaylist) => {
        setActivePlaylist(pl);
    };

    // Showing tracks inside a playlist
    if (activePlaylist) {
        const playCountText = detail?.playCount ? formatMusicCount(detail.playCount) : "";
        return (
            <>
            <div className="music-playlist-detail">
                {/* Hero header with rich meta */}
                <div className="music-pl-hero">
                    <div className="music-pl-hero-cover">
                        <CoverImage src={detail?.coverUrl || activePlaylist.coverUrl} alt="" />
                        {playCountText && <span className="music-rail-count">▶ {playCountText}</span>}
                    </div>
                    <div className="music-pl-hero-info">
                        <div className="music-pl-hero-name">{activePlaylist.name}</div>
                        <div className="music-pl-hero-meta">
                            {(detail?.creator || activePlaylist.creator) && <span>{detail?.creator || activePlaylist.creator}</span>}
                            <span>{detail?.trackCount ?? activePlaylist.trackCount} 首</span>
                        </div>
                        {(detail?.tags?.length ?? 0) > 0 && (
                            <div className="music-pl-hero-tags">
                                {detail!.tags!.slice(0, 3).map(tag => <span key={tag}>{tag}</span>)}
                            </div>
                        )}
                    </div>
                </div>
                {detail?.description && (
                    <div className="music-pl-hero-desc">{detail.description}</div>
                )}
                <div className="music-playlist-detail-header">
                    {tracks.length > 0 && (
                        <button className="music-playlist-play-all" onClick={() => onPlayAll(tracks)}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                            <span>播放全部</span>
                            <i>{tracks.length}首</i>
                        </button>
                    )}
                    <button
                        className="music-pl-chip"
                        {...(isSubscribed ? { "data-on": "" } : {})}
                        onClick={handleCollect}
                        disabled={subscribing}
                        title={isSubscribed ? "取消收藏" : "收藏歌單"}
                    >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill={isSubscribed ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8z" /></svg>
                        {detail?.subscribedCount ? formatMusicCount(detail.subscribedCount + subDelta) : (isSubscribed ? "已收藏" : "收藏")}
                    </button>
                    <button className="music-pl-chip" onClick={() => setShowComments(true)} title="檢視評論">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M21 12a8.5 8.5 0 0 1-12.4 7.6L4 21l1.5-4.3A8.5 8.5 0 1 1 21 12z" /></svg>
                        {detail?.commentCount ? formatMusicCount(detail.commentCount) : "評論"}
                    </button>
                </div>
                {loadingTracks ? (
                    <div className="music-empty"><div className="music-empty-text">載入中...</div></div>
                ) : (
                    <div className="music-list">
                        {tracks.map((r, idx) => {
                            const isCurrent = player.currentTrack?.id === `netease_${r.id}`;
                            return (
                            <div key={r.id} className="music-song" {...(isCurrent ? { "data-playing": "" } : {})} style={{ animationDelay: `${Math.min(idx * 0.03, 0.4)}s` }} onClick={() => onPlayNetease(r, tracks)}>
                                {isCurrent && player.isPlaying ? (
                                    <span className="music-song-idx"><span className="music-wave music-queue-wave">{[0, 1, 2].map(i => <span key={i} className="music-wave-bar" style={{ animationDelay: `${i * 0.15}s` }} />)}</span></span>
                                ) : (
                                    <span className="music-song-idx">{idx + 1}</span>
                                )}
                                <div className="music-song-info">
                                    <div className="music-song-title">{r.name}</div>
                                    <div className="music-song-artist">{r.artists}{r.album ? ` · ${r.album}` : ""}</div>
                                </div>
                                <div className="music-song-duration">{formatTime(r.duration / 1000)}</div>
                            </div>
                            );
                        })}
                    </div>
                )}

            </div>

            {/* Playlist comments overlay — outside the scroll container */}
            {showComments && (
                <MusicCommentsPage
                    songId={activePlaylist.id}
                    resType={2}
                    title={activePlaylist.name}
                    artist={detail?.creator || activePlaylist.creator || "歌單"}
                    coverUrl={detail?.coverUrl || activePlaylist.coverUrl}
                    onClose={() => setShowComments(false)}
                />
            )}
            </>
        );
    }

    // Playlist grid
    return (
        <div className="music-playlists">
            {loading ? (
                <div className="music-empty"><div className="music-empty-text">載入歌單...</div></div>
            ) : playlists.length === 0 ? (
                <div className="music-empty">
                    <div className="music-empty-icon">
                        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round"><rect x="2" y="3" width="20" height="18" rx="2" /><path d="M8 12h8M8 16h5" /></svg>
                    </div>
                    <div className="music-empty-text">沒有歌單</div>
                    <div className="music-empty-text" style={{ fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))", opacity: 0.5 }}>請先在設定中登入網易雲帳號</div>
                </div>
            ) : (
                <div className="music-playlist-grid">
                    {playlists.map(pl => (
                        <div key={pl.id} className="music-playlist-card" onClick={() => openPlaylist(pl)}>
                            <div className="music-playlist-cover">
                                <CoverImage src={pl.coverUrl} alt="" />
                                <span className="music-playlist-count">{pl.trackCount}</span>
                            </div>
                            <div className="music-playlist-name">{pl.name}</div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

// ── Settings Tab ──
function MusicSettingsTab({ onBack, onSaved, onOpenCss }: { onBack: () => void; onSaved: (accountChanged?: boolean) => void; onOpenCss: () => void }) {
    const [config, setConfig] = useState<MusicApiConfig>(() => loadMusicApiConfig());
    const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
    const [testing, setTesting] = useState(false);

    // QR login state
    const [qrImg, setQrImg] = useState<string | null>(null);
    const [qrKey, setQrKey] = useState<string | null>(null);
    const [qrStatus, setQrStatus] = useState<string>("");
    const [qrPolling, setQrPolling] = useState(false);
    const [loginNickname, setLoginNickname] = useState<string | null>(null);
    const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
    /** 掃碼登入的編號：重新掃、登入好了、登出、離開之後，前一次還在路上的回應都不算 */
    const loginRunRef = useRef(0);

    // Custom background state (app pages + player each have their own image)
    const [bg, setBg] = useState<MusicBgConfig>(() => loadMusicBg());
    const [bgMsg, setBgMsg] = useState<string | null>(null);
    const [bgUrlDraft, setBgUrlDraft] = useState(() => {
        const cfg = loadMusicBg();
        return cfg.image.startsWith("data:") ? "" : cfg.image;
    });
    const [playerUrlDraft, setPlayerUrlDraft] = useState(() => {
        const cfg = loadMusicBg();
        return cfg.playerImage.startsWith("data:") ? "" : cfg.playerImage;
    });
    const bgFileRef = useRef<HTMLInputElement>(null);
    const playerFileRef = useRef<HTMLInputElement>(null);

    const applyBg = (next: MusicBgConfig) => {
        const result = saveMusicBg(next);
        setBgMsg(result.ok ? null : result.message);
        if (result.ok) setBg(next);
    };

    const handleBgUpload = async (files: FileList | null, target: "app" | "player") => {
        const file = files?.[0];
        if (!file) return;
        try {
            const dataUrl = await fileToCompressedDataUrl(file);
            // 壓圖要等：這時改過的模式、遮罩照最新的，只換圖
            const latest = loadMusicBg();
            if (target === "app") {
                applyBg({ ...latest, image: dataUrl });
                setBgUrlDraft("");
            } else {
                applyBg({ ...latest, playerImage: dataUrl, playerMode: "custom" });
                setPlayerUrlDraft("");
            }
        } catch (e) {
            setBgMsg(e instanceof Error ? e.message : "圖片處理失敗");
        }
        if (bgFileRef.current) bgFileRef.current.value = "";
        if (playerFileRef.current) playerFileRef.current.value = "";
    };

    const handleBgUrl = (target: "app" | "player") => {
        const url = (target === "app" ? bgUrlDraft : playerUrlDraft).trim();
        if (!url) return;
        if (!/^https?:\/\//.test(url)) { setBgMsg("請輸入 http(s) 圖片連結"); return; }
        const secure = url.replace(/^http:\/\//, "https://");
        if (target === "app") applyBg({ ...bg, image: secure });
        else applyBg({ ...bg, playerImage: secure, playerMode: "custom" });
    };

    const handleBgClear = () => {
        clearMusicBg();
        setBg(loadMusicBg());
        setBgUrlDraft("");
        setPlayerUrlDraft("");
        setBgMsg(null);
    };

    const setPlayerMode = (mode: MusicPlayerBgMode) => {
        applyBg({ ...bg, playerMode: mode });
    };

    const accountRef = useRef(0);
    // Check login status on mount when API is configured
    useEffect(() => {
        const base = config.baseUrl.trim(), account = accountRef.current;
        if (!base) { setLoginNickname(null); return; }
        let cancelled = false;
        checkLoginStatus(base).then(s => {
            // 換了網址、剛登入或登出：之前問的那次不算
            if (cancelled || account !== accountRef.current) return;
            setLoginNickname(s.loggedIn && s.nickname ? s.nickname : null);
        });
        return () => { cancelled = true; };
    }, [config.baseUrl]);

    // Cleanup polling on unmount
    useEffect(() => () => { loginRunRef.current += 1; if (pollRef.current) clearInterval(pollRef.current); }, []);

    const handleSave = () => {
        const nextConfig = { ...config, baseUrl: config.baseUrl.trim(), enabled: true };
        // 換了伺服器，存著的帳號內容就不是這邊的
        const accountChanged = loadMusicApiConfig().baseUrl.trim() !== nextConfig.baseUrl;
        if (accountChanged) forgetMusicAccount();
        saveMusicApiConfig(nextConfig);
        setConfig(nextConfig);
        onSaved(accountChanged);
        onBack();
    };

    /** 換了網址，之前那次測試的結果就不算 */
    const testRunRef = useRef(0);
    const changeBaseUrl = (baseUrl: string) => {
        testRunRef.current += 1;
        setTestResult(null);
        setTesting(false);
        setConfig(prev => ({ ...prev, baseUrl }));
    };
    const handleTest = async () => {
        if (!config.baseUrl.trim()) return;
        const run = ++testRunRef.current;
        setTesting(true);
        setTestResult(null);
        const result = await testNeteaseConnection(config.baseUrl.trim());
        if (run !== testRunRef.current) return;
        setTestResult(result);
        setTesting(false);
    };

    const startQrLogin = async () => {
        const base = config.baseUrl.trim();
        if (!base) return;
        setQrStatus("正在取得 QR Code…");
        setQrImg(null);
        if (pollRef.current) clearInterval(pollRef.current);
        const run = ++loginRunRef.current;

        const key = await getQrKey(base);
        if (run !== loginRunRef.current) return;
        if (!key) { setQrStatus("取得 QR Code 失敗"); return; }
        setQrKey(key);

        const img = await getQrImage(base, key);
        if (run !== loginRunRef.current) return;
        if (!img) { setQrStatus("產生 QR Code 失敗"); return; }
        setQrImg(img);
        setQrStatus("請用網易雲音樂 App 掃碼");
        setQrPolling(true);

        let missed = 0;
        pollRef.current = setInterval(async () => {
            const res = await checkQrStatus(base, key);
            if (run !== loginRunRef.current) return;
            const wasMissing = missed >= 3;
            missed = res.code === 0 ? missed + 1 : 0;
            if (res.code === 803) {
                loginRunRef.current += 1;
                accountRef.current += 1;
                forgetMusicAccount();
                // Authorized — save auth cookie for subsequent API calls
                if (res.cookie) saveNeteaseCookie(res.cookie);
                const nextConfig = { ...config, baseUrl: base, enabled: true };
                saveMusicApiConfig(nextConfig);
                setConfig(nextConfig);
                if (pollRef.current) clearInterval(pollRef.current);
                setQrPolling(false);
                setQrImg(null);
                setQrStatus("");
                setLoginNickname(res.nickname || "已登入");
                onSaved(true);
            } else if (res.code === 802) {
                setQrStatus("已掃碼，請在手機上確認");
            } else if (res.code === 800) {
                loginRunRef.current += 1;
                if (pollRef.current) clearInterval(pollRef.current);
                setQrPolling(false);
                setQrImg(null);
                setQrStatus("QR Code 已過期，請重新取得");
            } else if (missed === 3) {
                setQrStatus("連不上音樂服務，登入還沒成功，恢復連線後會接著等");
            } else if (wasMissing && res.code) {
                setQrStatus("請用網易雲音樂 App 掃碼");
            }
            // 801 = waiting, do nothing
        }, 2000);
    };

    const handleLogout = () => {
        loginRunRef.current += 1;
        accountRef.current += 1;
        if (pollRef.current) clearInterval(pollRef.current);
        setQrPolling(false);
        setQrImg(null);
        setQrKey(null);
        setQrStatus("");
        setLoginNickname(null);
        clearNeteaseCookie();
        clearMusicCloudSyncData();
        forgetMusicAccount();
        onSaved(true);
    };

    return (
        <div className="music-settings">
            <div className="music-settings-header">
                <h2>設定</h2>
                <button className="music-settings-close" onClick={onBack}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                </button>
            </div>

            <div className="music-settings-body">
                <div className="music-settings-section">
                    <div className="music-settings-label">網易雲 API 網址</div>
                    <div className="music-settings-hint">{DEFAULT_NETEASE_API_BASE ? "預設使用公共服務，也可以改成自己的 NeteaseCloudMusicApi 網址" : "填自己的 NeteaseCloudMusicApi 網址，才能搜尋和播放線上音樂；不填就只放裝置上的歌"}</div>
                    <input
                        className="music-settings-input"
                        placeholder="https://your-api.vercel.app"
                        value={config.baseUrl}
                        onChange={(e) => changeBaseUrl(e.target.value)}
                    />
                </div>

                <div className="music-settings-actions">
                    <button className="music-settings-btn" onClick={handleTest} disabled={testing || !config.baseUrl.trim()}>
                        {testing ? "測試中..." : "測試連線"}
                    </button>
                    <button className="music-settings-btn music-settings-btn-primary" onClick={handleSave}>
                        儲存
                    </button>
                </div>

                {testResult && (
                    <div className={`music-settings-result ${testResult.ok ? "music-settings-result-ok" : "music-settings-result-err"}`}>
                        {testResult.ok ? "✓ " : "✗ "}{testResult.message}
                    </div>
                )}

                {/* QR Login Section */}
                {config.baseUrl.trim() && (
                    <div className="music-settings-section music-qr-section">
                        <div className="music-settings-label">網易雲帳號登入</div>
                        <div className="music-settings-hint">登入後可播放 VIP 歌曲（需掃碼）</div>

                        {loginNickname ? (
                            <div className="music-qr-logged">
                                <span className="music-qr-nickname">{loginNickname}</span>
                                <span className="music-qr-badge">已登入</span>
                            </div>
                        ) : (
                            <>
                                <div className="music-settings-actions" style={{ marginTop: '8px' }}>
                                    <button
                                        className="music-settings-btn"
                                        onClick={startQrLogin}
                                        disabled={qrPolling}
                                    >
                                        {qrPolling ? "等待掃碼中..." : "掃碼登入"}
                                    </button>
                                </div>

                                {qrImg && (
                                    <div className="music-qr-wrap">
                                        <img src={qrImg} alt="QR 碼" className="music-qr-img" />
                                    </div>
                                )}
                            </>
                        )}

                        {qrStatus && <div className="music-qr-status">{qrStatus}</div>}
                    </div>
                )}

                {loginNickname && (
                    <div className="music-settings-actions" style={{ marginTop: 20 }}>
                        <button
                            className="music-settings-btn"
                            onClick={handleLogout}
                        >
                            退出登入
                        </button>
                    </div>
                )}

                {/* Custom backgrounds: app pages + player page */}
                <div className="music-settings-section music-qr-section">
                    <div className="music-settings-label">App 頁面背景</div>
                    <div className="music-settings-hint">首頁/歌單/我的等頁面的背景圖，上傳或貼上連結即時生效</div>

                    {bg.image && (
                        <div className="music-bg-preview" style={{ backgroundImage: `url("${bg.image}")` }}>
                            <span style={{ opacity: bg.dim / 100 }} />
                        </div>
                    )}

                    <input ref={bgFileRef} type="file" accept="image/*" hidden onChange={e => { void handleBgUpload(e.target.files, "app"); }} />
                    <div className="music-settings-actions" style={{ marginTop: 8 }}>
                        <button className="music-settings-btn" onClick={() => bgFileRef.current?.click()}>上傳圖片</button>
                        {bg.image && <button className="music-settings-btn" onClick={() => applyBg({ ...bg, image: "" })}>清除此圖</button>}
                    </div>

                    <div className="music-settings-actions">
                        <input
                            className="music-settings-input"
                            placeholder="https:// 圖片連結"
                            value={bgUrlDraft}
                            onChange={e => setBgUrlDraft(e.target.value)}
                            onKeyDown={e => e.key === "Enter" && handleBgUrl("app")}
                        />
                        <button className="music-settings-btn" style={{ flex: "0 0 76px" }} onClick={() => handleBgUrl("app")} disabled={!bgUrlDraft.trim()}>使用</button>
                    </div>

                    {bg.image && (
                        <>
                            <div className="music-settings-row" style={{ marginTop: 4 }}>
                                <span className="music-settings-label">背景暗化 {bg.dim}%</span>
                            </div>
                            <input
                                type="range"
                                className="music-bg-range"
                                min={20}
                                max={85}
                                value={bg.dim}
                                onChange={e => applyBg({ ...bg, dim: parseInt(e.target.value, 10) })}
                            />
                        </>
                    )}
                </div>

                <div className="music-settings-section music-qr-section">
                    <div className="music-settings-label">播放頁背景</div>
                    <div className="music-settings-hint">全屏播放頁可以單獨設定背景</div>

                    <div className="music-bg-modes">
                        <button className="music-bg-mode" {...(bg.playerMode === "cover" ? { "data-on": "" } : {})} onClick={() => setPlayerMode("cover")}>封面取色</button>
                        <button className="music-bg-mode" {...(bg.playerMode === "follow" ? { "data-on": "" } : {})} onClick={() => setPlayerMode("follow")}>跟隨App背景</button>
                        <button className="music-bg-mode" {...(bg.playerMode === "custom" ? { "data-on": "" } : {})} onClick={() => setPlayerMode("custom")}>獨立圖片</button>
                    </div>

                    {bg.playerMode === "custom" && (
                        <>
                            {bg.playerImage && (
                                <div className="music-bg-preview" style={{ backgroundImage: `url("${bg.playerImage}")` }}>
                                    <span style={{ opacity: bg.playerDim / 100 }} />
                                </div>
                            )}

                            <input ref={playerFileRef} type="file" accept="image/*" hidden onChange={e => { void handleBgUpload(e.target.files, "player"); }} />
                            <div className="music-settings-actions" style={{ marginTop: 8 }}>
                                <button className="music-settings-btn" onClick={() => playerFileRef.current?.click()}>上傳圖片</button>
                                {bg.playerImage && <button className="music-settings-btn" onClick={() => applyBg({ ...bg, playerImage: "" })}>清除此圖</button>}
                            </div>

                            <div className="music-settings-actions">
                                <input
                                    className="music-settings-input"
                                    placeholder="https:// 圖片連結"
                                    value={playerUrlDraft}
                                    onChange={e => setPlayerUrlDraft(e.target.value)}
                                    onKeyDown={e => e.key === "Enter" && handleBgUrl("player")}
                                />
                                <button className="music-settings-btn" style={{ flex: "0 0 76px" }} onClick={() => handleBgUrl("player")} disabled={!playerUrlDraft.trim()}>使用</button>
                            </div>

                            {bg.playerImage && (
                                <>
                                    <div className="music-settings-row" style={{ marginTop: 4 }}>
                                        <span className="music-settings-label">背景暗化 {bg.playerDim}%</span>
                                    </div>
                                    <input
                                        type="range"
                                        className="music-bg-range"
                                        min={20}
                                        max={85}
                                        value={bg.playerDim}
                                        onChange={e => applyBg({ ...bg, playerDim: parseInt(e.target.value, 10) })}
                                    />
                                </>
                            )}
                        </>
                    )}

                    {(bg.image || bg.playerImage) && (
                        <div className="music-settings-actions" style={{ marginTop: 8 }}>
                            <button className="music-settings-btn" onClick={handleBgClear}>全部恢復預設背景</button>
                        </div>
                    )}
                    {bgMsg && <div className="music-qr-status">{bgMsg}</div>}
                </div>

                <div className="music-settings-section music-qr-section">
                    <div className="music-settings-label">自訂樣式</div>
                    <div className="music-settings-hint">用 CSS 改音樂頁面的樣子</div>
                    <div className="music-settings-actions" style={{ marginTop: 8 }}>
                        <button className="music-settings-btn" onClick={onOpenCss}>編輯樣式</button>
                    </div>
                </div>
            </div>
        </div>
    );
}

function readMusicCache<T>(key: string, fallback: T): T {
    try {
        const raw = kvGet(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && "data" in parsed) return parsed.data as T;
        return parsed as T;
    } catch {
        return fallback;
    }
}

function writeMusicCache<T>(key: string, data: T): void {
    try {
        kvSet(key, JSON.stringify({ data, updatedAt: Date.now() }));
    } catch { /* ignore */ }
}

/** 跟著帳號走的暫存：登入、登出、換伺服器時清掉，下一個人才不會看到。熱搜和排行榜大家都一樣，留著 */
const ACCOUNT_CACHE_KEYS = [
    "music-playlists-cache", "music-recommend-daily", "music-recommend-playlists",
    "music-user-week-records", "music-user-detail", "music-user-recent-songs", "music-user-dj-sublist", "music-user-album-sublist", "music-user-events",
];
function forgetMusicAccount(): void {
    for (const key of ACCOUNT_CACHE_KEYS) kvRemove(key);
}

function formatMusicCount(value: number): string {
    if (!Number.isFinite(value)) return "0";
    if (value >= 100000000) return `${Math.round(value / 10000000) / 10}億`;
    if (value >= 10000) return `${Math.round(value / 1000) / 10}萬`;
    return String(value);
}

// ── CSS Editor ──
import { MUSIC_CSS_EXAMPLE } from "@/lib/css-examples";
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { readThemeProfile } from "@/lib/theme-storage";

function MusicCssEditor({ onClose, onSave }: { onClose: () => void; onSave: (css: string) => void }) {
    const [css, setCss] = useState(() => kvGet("music-custom-css") || "");

    const handleSave = () => {
        const trimmed = css.trim();
        if (trimmed) kvSet("music-custom-css", trimmed);
        else kvRemove("music-custom-css");
        onSave(trimmed);
        window.dispatchEvent(new CustomEvent("music-css-change", { detail: trimmed }));
        onClose();
    };

    return (
        <div className="music-settings">
            <div className="music-settings-header">
                <h2>自訂樣式</h2>
                <button className="music-settings-close" onClick={onClose}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                </button>
            </div>
            <div className="music-settings-body">
                <div className="music-settings-hint">輸入 CSS 程式碼，覆蓋音樂頁面任意樣式</div>
                <textarea
                    className="music-settings-input"
                    style={{ height: 280, resize: "none", fontFamily: "'SF Mono', 'Menlo', 'Monaco', monospace", fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", lineHeight: 1.6, padding: "12px 14px", whiteSpace: "pre-wrap", wordBreak: "break-all" }}
                    value={css}
                    onChange={e => setCss(e.target.value)}
                    placeholder="/* 在此輸入自訂 CSS... */"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                />
                <div className="music-settings-actions">
                    <CSSSchemeBar target="music" currentCSS={css} onLoad={setCss} btnStyle={{
                      border: "1px solid var(--c-music-surface-solid, rgba(255,255,255,0.12))",
                      background: "var(--c-music-surface, rgba(255,255,255,0.06))",
                      color: "var(--c-music-text, var(--c-text-title))",
                    }} modalVars={{
                      panel: "var(--c-music-bg, #0c0a1a)",
                      border: "var(--c-music-surface-solid, rgba(255,255,255,0.12))",
                      text: "var(--c-music-text, var(--c-text-title))",
                      textDim: "var(--c-music-accent, var(--c-icon-active))",
                      input: "var(--c-music-surface, rgba(255,255,255,0.06))",
                      inputBorder: "var(--c-music-surface-solid, rgba(255,255,255,0.12))",
                      accent: "var(--c-music-accent, var(--c-icon-active))",
                    }} />
                    <button className="music-settings-btn" onClick={() => setCss(MUSIC_CSS_EXAMPLE)}>示例</button>
                    <button className="music-settings-btn" onClick={() => setCss("")}>清空</button>
                    <button className="music-settings-btn music-settings-btn-primary" onClick={handleSave}>儲存</button>
                </div>
            </div>
        </div>
    );
}
