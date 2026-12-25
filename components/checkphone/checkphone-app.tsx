"use client";

import { useId, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  AtSign,
  BookOpenText,
  Camera,
  Compass,
  Film,
  Gamepad2,
  Images,
  Landmark,
  Mail,
  MessageCircleMore,
  MessagesSquare,
  Music4,
  NotebookPen,
  PhoneCall,
  Play,
  Radar,
  RefreshCw,
  Send,
  ShoppingBag,
  Sparkles,
  TvMinimalPlay,
  X,
  BatteryMedium,
  Wifi,
  Signal,
  ChevronLeft,
  Trash2,
  Shuffle,
  SkipBack,
  SkipForward,
  Pause,
  Heart,
  ChevronRight,
  Languages,
  History,
  LayoutGrid,
  LockKeyhole,
  LockKeyholeOpen,
  Check,
} from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { ConfirmDialog, Toggle } from "@/components/ui";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { CheckPhoneAssetsPage } from "@/components/checkphone/checkphone-assets-page";
import { CheckPhoneBilibiliPage } from "@/components/checkphone/checkphone-bilibili-page";
import { CheckPhoneBrowserPage } from "@/components/checkphone/checkphone-browser-page";
import { CheckPhoneChatPage } from "@/components/checkphone/checkphone-chat-page";
import { CheckPhoneDoubanPage } from "@/components/checkphone/checkphone-douban-page";
import { CheckPhoneDouyinPage } from "@/components/checkphone/checkphone-douyin-page";
import { CheckPhoneEmailPage } from "@/components/checkphone/checkphone-email-page";
import { CheckPhoneInstagramPage } from "@/components/checkphone/checkphone-instagram-page";
import { CheckPhoneMessagesPage } from "@/components/checkphone/checkphone-messages-page";
import { CheckPhoneMusicPage } from "@/components/checkphone/checkphone-music-page";
import { CheckPhoneNotesPage } from "@/components/checkphone/checkphone-notes-page";
import { CheckPhonePhonePage } from "@/components/checkphone/checkphone-phone-page";
import { CheckPhonePhotosPage } from "@/components/checkphone/checkphone-photos-page";
import { CheckPhoneReadingPage } from "@/components/checkphone/checkphone-reading-page";
import { CheckPhoneRedditPage } from "@/components/checkphone/checkphone-reddit-page";
import { CheckPhoneShoppingPage } from "@/components/checkphone/checkphone-shopping-page";
import { CheckPhoneSteamPage } from "@/components/checkphone/checkphone-steam-page";
import { CheckPhoneTelegramPage } from "@/components/checkphone/checkphone-telegram-page";
import { CheckPhoneTakeoutPage } from "@/components/checkphone/checkphone-takeout-page";
import { CheckPhoneWeiboPage } from "@/components/checkphone/checkphone-weibo-page";
import { CheckPhoneXiaohongshuPage } from "@/components/checkphone/checkphone-xiaohongshu-page";
import { CheckPhoneXPage } from "@/components/checkphone/checkphone-x-page";
import { CheckPhoneYoutubePage } from "@/components/checkphone/checkphone-youtube-page";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import {
  CHECKPHONE_APP_SPECS,
  checkPhoneUiLabel,
  isCheckPhoneAppId,
  type CheckPhoneAppId,
  type CheckPhoneManifest,
  type CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { beginCheckPhoneRefresh, endCheckPhoneRefresh, isCheckPhoneRefreshing, subscribeCheckPhoneRefresh, takeCheckPhoneFailure } from "@/lib/checkphone-refresh-tracker";
import { generateCheckPhoneAppBatch, generateCheckPhoneManifest } from "@/lib/checkphone-engine";
import {
  clearPhoneManifest,
  loadPhoneManifest,
  loadPhoneSnapshot,
  savePhoneManifest,
  savePhoneSnapshot,
  hydrateCheckPhoneStorage,
  readPhoneManifestCache,
  loadCheckPhoneUnreadAppIds,
  saveCheckPhoneUnreadAppIds,
  loadCheckPhoneProjectionEntries,
  removeCheckPhoneProjectionEntry,
  clearCheckPhoneProjectionEntries,
  setCheckPhoneViewingApp,
  type CheckPhoneProjectionEntry,
} from "@/lib/checkphone-storage";
import { ContentDialog } from "@/components/ui/modal";
import {
  loadCheckPhoneSettings,
  saveCheckPhoneSettings,
  type CheckPhoneSettings,
} from "@/lib/checkphone-settings";
import { DEFAULT_CHECKPHONE_BILINGUAL_PROMPT } from "@/lib/bilingual-prompt-defaults";

type CheckPhoneAppProps = {
  onClose: () => void;
};

type ManifestState = {
  manifest: CheckPhoneManifest | null;
  loading: boolean;
  loaded: boolean;
  error: string | null;
  debugRawOutput: string | null;
};

const CHECKPHONE_EMBEDDED_APP_IDS = [
  "chat",
  "phone",
  "notes",
  "shopping",
  "assets",
  "photos",
  "browser",
  "messages",
  "music",
  "reading",
  "weibo",
  "xiaohongshu",
  "email",
  "douyin",
  "takeout",
  "telegram",
  "steam",
  "x",
  "reddit",
  "youtube",
  "instagram",
  "bilibili",
  "douban",
] as const satisfies CheckPhoneAppId[];

function sanitizeCheckPhoneAppIds(value: unknown): CheckPhoneAppId[] {
  if (!Array.isArray(value)) return [];
  return value.filter((appId): appId is CheckPhoneAppId => typeof appId === "string" && isCheckPhoneAppId(appId));
}

const IconSolidChat = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2.25c-5.385 0-9.75 3.825-9.75 8.543 0 2.65 1.488 4.966 3.75 6.444-.34 1.838-1.532 3.596-1.564 3.642a.75.75 0 001.037.98c2.404-1.272 3.882-2.502 4.67-3.21a10.96 10.96 0 001.857.144c5.385 0 9.75-3.825 9.75-8.543S17.385 2.25 12 2.25z" />
  </svg>
);
const IconSolidShop = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M7.5 6v.75H5.513c-.96 0-1.764.724-1.865 1.679l-1.263 12A1.875 1.875 0 004.25 22.5h15.5a1.875 1.875 0 001.865-2.071l-1.263-12a1.875 1.875 0 00-1.865-1.679H16.5V6a4.5 4.5 0 10-9 0zM12 3a3 3 0 00-3 3v.75h6V6a3 3 0 00-3-3zm-3 8.25a3 3 0 106 0v-.75a.75.75 0 011.5 0v.75a4.5 4.5 0 11-9 0v-.75a.75.75 0 011.5 0v.75z" clipRule="evenodd" />
  </svg>
);
const IconSolidBank = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2.05l-8.5 4v1.5h17v-1.5l-8.5-4zM4.5 9v9H6V9H4.5zm4 0v9h1.5V9H8.5zm4 0v9H14V9h-1.5zm4 0v9.5h1.5V9h-1.5zM3 19.5v2h18v-2H3z" />
  </svg>
);
const IconSolidNotes = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M4.5 3.75a2.25 2.25 0 00-2.25 2.25v12a2.25 2.25 0 002.25 2.25h15a2.25 2.25 0 002.25-2.25v-12a2.25 2.25 0 00-2.25-2.25h-15zM7.5 9h9v1.5h-9V9zm0 3.5h9V14h-9v-1.5z" clipRule="evenodd" />
  </svg>
);
const IconSolidPhone = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M20 15.5c-1.25 0-2.45-.2-3.57-.57a1.02 1.02 0 00-1.02.24l-2.2 2.2a15.045 15.045 0 01-6.59-6.59l2.2-2.21a.96.96 0 00.25-1A11.36 11.36 0 018.5 4c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1 0 9.39 7.61 17 17 17 .55 0 1-.45 1-1v-3.5c0-.55-.45-1-1-1z" />
  </svg>
);
const IconSolidPhotos = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M3 6.75A3.75 3.75 0 016.75 3h10.5A3.75 3.75 0 0121 6.75v10.5A3.75 3.75 0 0117.25 21H6.75A3.75 3.75 0 013 17.25V6.75zM17.25 18a2.25 2.25 0 002.25-2.25V12.6l-2.48-2.48a1.5 1.5 0 00-2.12 0L9.12 15.9l-1.4-1.4a1.5 1.5 0 00-2.12 0L4.5 15.6v1.65A2.25 2.25 0 006.75 18h10.5z" />
  </svg>
);
const IconSolidBrowser = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2A10 10 0 1022 12 10 10 0 0012 2zm2.14 12.82l-5.6 1.83a.47.47 0 01-.6-.6l1.83-5.6a1 1 0 01.5-.5l5.6-1.83a.47.47 0 01.6.6l-1.83 5.6a1 1 0 01-.5.5zM12 10.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z" />
  </svg>
);
const IconSolidMessages = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M5.337 21.718a6.707 6.707 0 0 1-.533-.074.75.75 0 0 1-.44-1.223 3.73 3.73 0 0 0 .814-1.686c.023-.115-.022-.317-.254-.543C3.274 16.587 2.25 14.41 2.25 12c0-5.03 4.428-9 9.75-9s9.75 3.97 9.75 9c0 5.03-4.428 9-9.75 9-.833 0-1.643-.097-2.417-.279a6.721 6.721 0 0 1-4.246.997ZM7.5 12a1.5 1.5 0 1 1 3 0 1.5 1.5 0 0 1-3 0ZM11 12a1.5 1.5 0 1 1 3 0 1.5 1.5 0 0 1-3 0ZM14.5 12a1.5 1.5 0 1 1 3 0 1.5 1.5 0 0 1-3 0Z" clipRule="evenodd" />
  </svg>
);

const IconSolidEmail = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M1.5 8.67v8.58a3 3 0 003 3h15a3 3 0 003-3V8.67l-8.928 5.493a3 3 0 01-3.144 0L1.5 8.67z" />
    <path d="M22.5 6.908V6.75a3 3 0 00-3-3h-15a3 3 0 00-3 3v.158l9.714 5.978a1.5 1.5 0 001.572 0L22.5 6.908z" />
  </svg>
);
const IconSolidBook = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M11.25 4.533A9.707 9.707 0 006 3a9.735 9.735 0 00-3.25.555.75.75 0 00-.5.707v14.25a.75.75 0 001 .707A8.237 8.237 0 016 18.75c1.995 0 3.823.707 5.25 1.886V4.533zM12.75 20.636A8.214 8.214 0 0118 18.75c.966 0 1.89.166 2.75.47a.75.75 0 001-.708V4.262a.75.75 0 00-.5-.707A9.735 9.735 0 0018 3a9.707 9.707 0 00-5.25 1.533v16.103z" />
  </svg>
);
const IconSolidMusic = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M19.364 3.208a.75.75 0 00-.916-.145l-9 4.09A.75.75 0 009 7.844v8.283a3.5 3.5 0 101.5 2.873v-7.14l7.5-3.41v5.127a3.5 3.5 0 101.5 2.873V3.75a.75.75 0 00-.136-.542z" clipRule="evenodd" />
  </svg>
);
const IconSolidYoutube = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12zm14.024-.983a1.125 1.125 0 010 1.966l-5.603 3.113A1.125 1.125 0 019 15.113V8.887c0-.857.921-1.4 1.671-.983l5.603 3.113z" clipRule="evenodd" />
  </svg>
);
const IconSolidTv = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M2.25 5.25a3 3 0 013-3h13.5a3 3 0 013 3V15a3 3 0 01-3 3h-3v.257c0 .597.237 1.17.659 1.591l.621.622a.75.75 0 01-.53 1.28h-9a.75.75 0 01-.53-1.28l.621-.622a2.25 2.25 0 00.659-1.59V18h-3a3 3 0 01-3-3V5.25zm1.5 0v7.5a1.5 1.5 0 001.5 1.5h13.5a1.5 1.5 0 001.5-1.5v-7.5a1.5 1.5 0 00-1.5-1.5H5.25a1.5 1.5 0 00-1.5 1.5z" clipRule="evenodd" />
  </svg>
);
const IconSolidCamera = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 9a3.75 3.75 0 100 7.5A3.75 3.75 0 0012 9z" />
    <path fillRule="evenodd" d="M9.344 3.071L9 4.5H5.25v.001c-1.657 0-3 1.343-3 3v9.001c0 1.657 1.343 3 3 3h13.5c1.657 0 3-1.343 3-3V7.502c0-1.657-1.343-3-3-3H15l-.344-1.429A2.25 2.25 0 0012.463 1.5h-.926a2.25 2.25 0 00-2.193 1.571zM12 18a5.25 5.25 0 100-10.5 5.25 5.25 0 000 10.5z" clipRule="evenodd" />
  </svg>
);
const IconSolidSend = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M3.478 2.405a.75.75 0 00-.926.94l2.432 7.905H13.5a.75.75 0 010 1.5H4.984l-2.432 7.905a.75.75 0 00.926.94 60.519 60.519 0 0018.445-8.986.75.75 0 000-1.218A60.517 60.517 0 003.478 2.405z" />
  </svg>
);
const IconSolidX = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </svg>
);
const IconSolidGlobe = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M12 2.25c-5.385 0-9.75 4.365-9.75 9.75s4.365 9.75 9.75 9.75 9.75-4.365 9.75-9.75S17.385 2.25 12 2.25zm-1.5 5.25a.75.75 0 011.5 0v1.954C14.072 9.873 15.688 11.25 17.625 11.25a.75.75 0 010 1.5c-1.937 0-3.553 1.377-5.625 1.796v1.954a.75.75 0 01-1.5 0v-1.954C8.428 14.127 6.812 12.75 4.875 12.75a.75.75 0 010-1.5c1.937 0 3.553-1.377 5.625-1.796V7.5z" clipRule="evenodd" />
  </svg>
);
const IconSolidGame = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12zm10.75-3.5a1.25 1.25 0 100-2.5 1.25 1.25 0 000 2.5zm-5 5a1.25 1.25 0 100-2.5 1.25 1.25 0 000 2.5zm10 0a1.25 1.25 0 100-2.5 1.25 1.25 0 000 2.5zm-5 5a1.25 1.25 0 100-2.5 1.25 1.25 0 000 2.5z" clipRule="evenodd" />
  </svg>
);
const IconSolidEye = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 15a3 3 0 100-6 3 3 0 000 6z" />
    <path fillRule="evenodd" d="M1.323 11.447C2.811 6.976 7.028 3.75 12.001 3.75c4.97 0 9.185 3.223 10.675 7.69.12.362.12.752 0 1.113-1.487 4.471-5.705 7.697-10.677 7.697-4.97 0-9.186-3.223-10.675-7.69a1.762 1.762 0 010-1.113zM17.25 12a5.25 5.25 0 11-10.5 0 5.25 5.25 0 0110.5 0z" clipRule="evenodd" />
  </svg>
);
const IconSolidHeart = ({ size = 32 }: { size?: number | string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path d="M11.645 20.91l-.007-.003-.022-.012a15.247 15.247 0 01-.383-.218 25.18 25.18 0 01-4.244-3.17C4.688 15.36 2.25 12.174 2.25 8.25 2.25 5.322 4.714 3 7.688 3A5.5 5.5 0 0112 5.052 5.5 5.5 0 0116.313 3c2.973 0 5.437 2.322 5.437 5.25 0 3.925-2.438 7.111-4.739 9.256a25.175 25.175 0 01-4.244 3.17 15.247 15.247 0 01-.383.219l-.022.012-.007.004-.003.001a.752.752 0 01-.704 0l-.003-.001z" />
  </svg>
);

function AppGlyph({ appId, size = 26, strokeWidth = 1.5 }: { appId: CheckPhoneAppId, size?: number | string; strokeWidth?: number }) {
  const common = { size, strokeWidth };
  switch (appId) {
    case "phone": return <IconSolidPhone size={size} />;
    case "messages": return <IconSolidMessages size={size} />;
    case "browser": return <IconSolidBrowser size={size} />;
    case "photos": return <IconSolidPhotos size={size} />;
    case "chat": return <IconSolidChat size={size} />;
    case "shopping": return <IconSolidShop size={size} />;
    case "assets": return <IconSolidBank size={size} />;
    case "notes": return <IconSolidNotes size={size} />;
    case "reading": return <IconSolidBook size={size} />;
    case "xiaohongshu": return <IconSolidHeart size={size} />;
    case "takeout": return <IconSolidShop size={size} />;
    case "weibo": return <IconSolidEye size={size} />;
    case "douyin": return <IconSolidMusic size={size} />;
    case "email": return <IconSolidEmail size={size} />;
    case "music": return <IconSolidMusic size={size} />;
    case "x": return <IconSolidX size={size} />;
    case "reddit": return <IconSolidGlobe size={size} />;
    case "youtube": return <IconSolidYoutube size={size} />;
    case "bilibili": return <IconSolidTv size={size} />;
    case "instagram": return <IconSolidCamera size={size} />;
    case "telegram": return <IconSolidSend size={size} />;
    case "steam": return <IconSolidGame size={size} />;
    case "douban": return <IconSolidBook size={size} />;
    default: return <Sparkles {...common} />;
  }
}

function getAppIconClass(appId: CheckPhoneAppId, isDock = false) {
  const baseClass = isDock ? "cp-app-icon cp-app-icon--dock relative" : "cp-app-icon relative";
  // Interspersed distribution to ensure grey icons don't cluster in one column
  const midGreyApps: string[] = ["photos", "weibo", "steam", "telegram", "reddit"];
  const lightGreyApps: string[] = ["messages", "bilibili", "xiaohongshu", "email", "instagram"];
  const whiteApps: string[] = ["browser", "douyin", "reading", "notes", "shopping", "assets", "youtube"];

  if (midGreyApps.includes(appId)) return `${baseClass} cp-app-icon--mid-grey`;
  if (lightGreyApps.includes(appId)) return `${baseClass} cp-app-icon--light-grey`;
  if (whiteApps.includes(appId)) return `${baseClass} cp-app-icon--white`;
  return baseClass;
}

function PhoneScanArt() {
  const gradient = useId();
  return (
    <svg className="cp-scan-art" viewBox="0 0 140 108" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x2=".8" y2="1">
          <stop stopColor="#a5d9ff" />
          <stop offset="1" stopColor="#8474df" />
        </linearGradient>
      </defs>
      <ellipse cx="72" cy="94" rx="48" ry="7" fill="var(--ui-iris)" opacity=".2" />
      <ellipse cx="71" cy="55" rx="64" ry="23" transform="rotate(-20 71 55)" stroke="var(--ui-sky)" strokeDasharray="3 4" />
      <g transform="rotate(14 68 50)">
        <rect x="41" y="8" width="50" height="85" rx="10" fill="#494f94" />
        <rect x="44" y="6" width="49" height="84" rx="10" fill="#eaf3ff" />
        <rect x="47" y="9" width="43" height="78" rx="8" fill={`url(#${gradient})`} />
        <path d="M62 14h12M60 82h17" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        <rect x="54" y="26" width="12" height="12" rx="4" fill="#fff" opacity=".9" />
        <rect x="70" y="26" width="12" height="12" rx="4" fill="#545fa8" />
        <rect x="54" y="42" width="12" height="12" rx="4" fill="#6476c9" />
      </g>
      <path d="m104 67 17 17" stroke="#50559b" strokeWidth="10" strokeLinecap="round" />
      <circle cx="93" cy="55" r="18" fill="#c6e5ff" fillOpacity=".8" stroke="#fff" strokeWidth="5" />
      <path d="M84 54a10 10 0 0 1 9-9" stroke="white" strokeWidth="3" strokeLinecap="round" />
      <path d="m22 42 3 8 8 3-8 3-3 8-3-8-8-3 8-3Z" fill="var(--ui-iris)" />
      <path d="m114 11 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="var(--ui-sky)" />
    </svg>
  );
}

export function CheckPhoneApp({ onClose }: CheckPhoneAppProps) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [activeCharId, setActiveCharId] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, ManifestState>>({});
  const [manifestsCacheMap, setManifestsCacheMap] = useState<Record<string, CheckPhoneManifest>>({});
  
  // Real Date State
  const [currentDate, setCurrentDate] = useState<Date | null>(null);
  useEffect(() => {
    setCurrentDate(new Date());
    const timer = setInterval(() => setCurrentDate(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const calendarData = useMemo(() => {
    if (!currentDate) return null;
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const todayNum = currentDate.getDate();
    
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const monthName = monthNames[month];
    
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    
    const gridCells = [];
    for (let i = 0; i < firstDay; i++) {
      gridCells.push({ key: `empty-start-${i}`, label: "", isActive: false });
    }
    for (let i = 1; i <= daysInMonth; i++) {
      gridCells.push({ key: `day-${i}`, label: i.toString(), isActive: i === todayNum });
    }
    const totalCells = Math.ceil(gridCells.length / 7) * 7;
    const trailingEmpty = totalCells - gridCells.length;
    for (let i = 0; i < trailingEmpty; i++) {
      gridCells.push({ key: `empty-end-${i}`, label: "", isActive: false });
    }
    
    return { monthName, todayNum, gridCells };
  }, [currentDate]);

  // Desktop Swiping State
  const [desktopPage, setDesktopPage] = useState(0);
  const [touchStartX, setTouchStartX] = useState<number>(0);

  const handleTouchStart = (e: React.TouchEvent) => setTouchStartX(e.touches[0].clientX);
  const handleTouchEnd = (e: React.TouchEvent) => {
    const diff = Math.abs(touchStartX - e.changedTouches[0].clientX);
    if (diff > 40) { // sensitivity
      if (touchStartX > e.changedTouches[0].clientX) {
        setDesktopPage(Math.min(1, desktopPage + 1));
      } else {
        setDesktopPage(Math.max(0, desktopPage - 1));
      }
    }
  };
  const [selectedAppId, setSelectedAppId] = useState<CheckPhoneAppId | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyGroups, setHistoryGroups] = useState<{ characterId: string; name: string; entries: CheckPhoneProjectionEntry[] }[]>([]);
  const [confirmClearHistoryCharId, setConfirmClearHistoryCharId] = useState<string | null>(null);
  const [confirmDeleteHistoryEntry, setConfirmDeleteHistoryEntry] = useState<{ characterId: string; entryId: string; label: string } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchAppIds, setBatchAppIds] = useState<CheckPhoneAppId[]>([]);
  const [batchStatus, setBatchStatus] = useState<{ success: boolean; message: string } | null>(null);
  const [unreadAppIdsByCharacter, setUnreadAppIdsByCharacter] = useState<Record<string, CheckPhoneAppId[]>>({});
  const [promptEditorOpen, setPromptEditorOpen] = useState(false);
  const [promptDraft, setPromptDraft] = useState(DEFAULT_CHECKPHONE_BILINGUAL_PROMPT);
  const [checkPhoneSettings, setCheckPhoneSettings] = useState<CheckPhoneSettings>({
    bilingualTranslationEnabled: true,
    collapseBilingualTranslation: true,
    bilingualTranslationPrompt: DEFAULT_CHECKPHONE_BILINGUAL_PROMPT,
  });
  const settingsPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const all = loadCharacters();
    setCharacters(all);
    setCheckPhoneSettings(loadCheckPhoneSettings());
    setUnreadAppIdsByCharacter(Object.fromEntries(
      all.map((character) => [character.id, loadCheckPhoneUnreadAppIds(character.id)]),
    ));

    (async () => {
      await hydrateCheckPhoneStorage();
      const map: Record<string, CheckPhoneManifest> = {};
      for (const char of all) {
        const m = readPhoneManifestCache(char.id);
        if (m) {
          map[char.id] = m;
        }
      }
      setManifestsCacheMap(map);
    })();
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;

    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (settingsPanelRef.current?.contains(target)) return;
      setSettingsOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSettingsOpen(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [settingsOpen]);

  useEffect(() => {
    if (!activeCharId) return;
    const current = states[activeCharId];
    if (current?.loaded) return;
    let cancelled = false;
    (async () => {
      const cached = await loadPhoneManifest(activeCharId);
      if (cancelled) return;
      setStates((prev) => ({
        ...prev,
        [activeCharId]: {
          manifest: cached,
          loading: false,
          loaded: true,
          error: null,
          debugRawOutput: null,
        },
      }));
    })();
    return () => { cancelled = true; };
  }, [activeCharId, states]);

  const activeCharacter = useMemo(
    () => characters.find((item) => item.id === activeCharId) ?? null,
    [characters, activeCharId],
  );
  // 進行中的記在畫面外面：離開再回來還看得到在寫，不會按第二次又算一次
  const [, redrawRefreshing] = useReducer((count: number) => count + 1, 0);
  useEffect(() => subscribeCheckPhoneRefresh(redrawRefreshing), []);
  const manifestLoading = !!activeCharId && isCheckPhoneRefreshing(`${activeCharId}:manifest`);
  const batchLoading = !!activeCharId && isCheckPhoneRefreshing(`${activeCharId}:batch`);
  const storedState = activeCharId ? states[activeCharId] : undefined;
  const activeState: ManifestState | undefined = storedState || manifestLoading
    ? { manifest: null, loaded: false, error: null, debugRawOutput: null, ...storedState, loading: manifestLoading }
    : undefined;
  // 寫完（不管是這個畫面按的、還是離開前按的）換上存好的那份；沒寫成就說原因
  useEffect(() => {
    if (!activeCharId || !storedState?.loaded || manifestLoading || batchLoading) return;
    const saved = readPhoneManifestCache(activeCharId);
    const failure = takeCheckPhoneFailure(`${activeCharId}:manifest`) ?? takeCheckPhoneFailure(`${activeCharId}:batch`);
    if (!failure && (!saved || saved === storedState.manifest)) return;
    setStates((prev) => ({
      ...prev,
      [activeCharId]: { ...prev[activeCharId], manifest: saved ?? prev[activeCharId].manifest, error: failure ?? prev[activeCharId].error },
    }));
  }, [activeCharId, storedState, manifestLoading, batchLoading]);
  const manifest = activeState?.manifest ?? null;
  const isEmbeddedAppOpen =
    !!activeCharacter &&
    !!selectedAppId &&
    CHECKPHONE_EMBEDDED_APP_IDS.includes(selectedAppId as (typeof CHECKPHONE_EMBEDDED_APP_IDS)[number]);

  const closeSelectedApp = () => setSelectedAppId(null);

  // 偷看記錄只在真的打開某個 App 頁面時寫（批次生成、還沒點開的不算）。
  useEffect(() => {
    const viewingId = isEmbeddedAppOpen ? activeCharId : null;
    void setCheckPhoneViewingApp(viewingId, viewingId ? selectedAppId : null);
    return () => { void setCheckPhoneViewingApp(null, null); };
  }, [activeCharId, selectedAppId, isEmbeddedAppOpen]);

  function updateUnreadApps(characterId: string, update: (current: CheckPhoneAppId[]) => CheckPhoneAppId[]) {
    // 直接從存檔改起：批次寫完時這個畫面可能已經關掉，紅點也要記下來
    const nextIds = [...new Set(update(loadCheckPhoneUnreadAppIds(characterId)))];
    saveCheckPhoneUnreadAppIds(characterId, nextIds);
    setUnreadAppIdsByCharacter((previous) => ({ ...previous, [characterId]: nextIds }));
  }

  function openApp(appId: CheckPhoneAppId) {
    if (activeCharId) {
      updateUnreadApps(activeCharId, (current) => current.filter((id) => id !== appId));
    }
    setSelectedAppId(appId);
  }

  function updateCheckPhoneSettings(patch: Partial<CheckPhoneSettings>) {
    const next = { ...checkPhoneSettings, ...patch };
    setCheckPhoneSettings(next);
    saveCheckPhoneSettings(next);
  }

  function openCheckPhonePromptEditor() {
    setPromptDraft(checkPhoneSettings.bilingualTranslationPrompt || DEFAULT_CHECKPHONE_BILINGUAL_PROMPT);
    setPromptEditorOpen(true);
    setSettingsOpen(false);
  }

  function saveCheckPhonePromptDraft() {
    updateCheckPhoneSettings({ bilingualTranslationPrompt: promptDraft });
    setPromptEditorOpen(false);
  }

  const activeEmbeddedAppView = useMemo(() => {
    if (!activeCharacter || !selectedAppId) return null;
    switch (selectedAppId) {
      case "chat":
        return <CheckPhoneChatPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "phone":
        return <CheckPhonePhonePage character={activeCharacter} onBack={closeSelectedApp} />;
      case "notes":
        return <CheckPhoneNotesPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "shopping":
        return <CheckPhoneShoppingPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "assets":
        return <CheckPhoneAssetsPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "photos":
        return <CheckPhonePhotosPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "browser":
        return <CheckPhoneBrowserPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "messages":
        return <CheckPhoneMessagesPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "music":
        return <CheckPhoneMusicPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "reading":
        return <CheckPhoneReadingPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "weibo":
        return <CheckPhoneWeiboPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "xiaohongshu":
        return <CheckPhoneXiaohongshuPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "email":
        return <CheckPhoneEmailPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "douyin":
        return <CheckPhoneDouyinPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "takeout":
        return <CheckPhoneTakeoutPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "telegram":
        return <CheckPhoneTelegramPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "steam":
        return <CheckPhoneSteamPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "x":
        return <CheckPhoneXPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "reddit":
        return <CheckPhoneRedditPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "youtube":
        return <CheckPhoneYoutubePage character={activeCharacter} onBack={closeSelectedApp} />;
      case "instagram":
        return <CheckPhoneInstagramPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "bilibili":
        return <CheckPhoneBilibiliPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "douban":
        return <CheckPhoneDoubanPage character={activeCharacter} onBack={closeSelectedApp} />;
      default:
        return null;
    }
  }, [activeCharacter, selectedAppId]);

  async function handleGenerate() {
    if (!activeCharId || manifestLoading) return;
    const runKey = `${activeCharId}:manifest`;
    beginCheckPhoneRefresh(runKey);
    setStates((prev) => ({
      ...prev,
      [activeCharId]: {
        manifest: prev[activeCharId]?.manifest ?? null,
        loading: true,
        loaded: true,
        error: null,
        debugRawOutput: null,
      },
    }));

    const {
      manifest: nextManifest,
      error,
      debugRawOutput,
    } = await generateCheckPhoneManifest(activeCharId)
      .catch((err: unknown) => ({ manifest: null, error: err instanceof Error ? err.message : "生成失敗", debugRawOutput: "" }));
    if (nextManifest) {
      await savePhoneManifest(nextManifest);
      setManifestsCacheMap((prev) => ({ ...prev, [activeCharId]: nextManifest }));
    }
    endCheckPhoneRefresh(runKey, nextManifest ? undefined : error);

    setStates((prev) => ({
      ...prev,
      [activeCharId]: {
        manifest: nextManifest ?? prev[activeCharId]?.manifest ?? null,
        loading: false,
        loaded: true,
        error: error ?? null,
        debugRawOutput: debugRawOutput ?? null,
      },
    }));
  }

  function toggleBatchApp(appId: CheckPhoneAppId) {
    setBatchStatus(null);
    setBatchAppIds((current) => {
      if (current.includes(appId)) return current.filter((id) => id !== appId);
      if (current.length >= 4) {
        setBatchStatus({ success: false, message: "一次最多選擇 4 個應用。" });
        return current;
      }
      return [...current, appId];
    });
  }

  async function handleBatchGenerate() {
    if (!activeCharId || batchLoading || batchAppIds.length === 0) {
      if (batchAppIds.length === 0) setBatchStatus({ success: false, message: "請至少選擇一個應用。" });
      return;
    }
    const busyApps = batchAppIds.filter((appId) => isCheckPhoneRefreshing(`${activeCharId}:${appId}`));
    if (busyApps.length > 0) {
      setBatchStatus({ success: false, message: `${busyApps.map((appId) => checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)).join("、")}正在更新，等它好了再一起生成。` });
      return;
    }
    setBatchStatus(null);
    const batchKey = `${activeCharId}:batch`;
    // 選到的應用一起標成更新中：點進去看得到在寫，也不會再單獨送一次
    const appKeys = batchAppIds.map((appId) => `${activeCharId}:${appId}`);
    [batchKey, ...appKeys].forEach(beginCheckPhoneRefresh);
    let status: { success: boolean; message: string } = { success: false, message: "批次生成失敗，請再試一次。" };
    try {
      status = await runBatch(activeCharId, batchAppIds);
    } catch (err) {
      if (err instanceof Error) status = { success: false, message: err.message };
    } finally {
      setBatchStatus(status);
      appKeys.forEach((key) => endCheckPhoneRefresh(key));
      // 視窗還開著就看視窗裡的說明；人已經離開，回來時才在桌面上說
      endCheckPhoneRefresh(batchKey, status.success || mountedRef.current ? undefined : status.message);
    }
  }

  async function runBatch(characterId: string, appIds: CheckPhoneAppId[]): Promise<{ success: boolean; message: string }> {
    const previousSnapshots = await Promise.all(appIds.map((appId) => loadPhoneSnapshot(characterId, appId)));
    const result = await generateCheckPhoneAppBatch(characterId, appIds);
    const now = new Date().toISOString();
    let savedCount = 0;
    for (const item of result.items) {
      if (!item.payload) continue;
      const previous = previousSnapshots.find((snapshot) => snapshot?.appId === item.appId);
      const snapshot: CheckPhoneSnapshot = {
        id: `${characterId}:${item.appId}`,
        characterId,
        appId: item.appId,
        generatedAt: previous?.generatedAt ?? now,
        updatedAt: now,
        summary: item.summary,
        payload: item.payload,
      };
      await savePhoneSnapshot(snapshot);
      savedCount += 1;
    }
    const generatedAppIds = result.items.filter((item) => item.payload).map((item) => item.appId);
    if (generatedAppIds.length > 0) updateUnreadApps(characterId, (current) => [...current, ...generatedAppIds]);
    if (result.error) return { success: false, message: result.error };
    const failures = result.items.filter((item) => !item.payload).map((item) => checkPhoneUiLabel(CHECKPHONE_APP_SPECS[item.appId].label));
    return failures.length > 0
      ? { success: savedCount > 0, message: `已更新 ${savedCount} 個；${failures.join("、")}沒有更新，已保留上次內容，可單獨重試。` }
      : { success: true, message: `已用一次 API 呼叫更新 ${savedCount} 個應用。` };
  }

  const handleBack = () => {
    if (activeCharId) {
      setActiveCharId(null);
      setSelectedAppId(null);
    } else {
      onClose();
    }
  };

  async function handleClearManifest() {
    if (!activeCharId || activeState?.loading) return;
    await clearPhoneManifest(activeCharId);
    setManifestsCacheMap((prev) => {
      const next = { ...prev };
      delete next[activeCharId];
      return next;
    });
    setStates((prev) => ({
      ...prev,
      [activeCharId]: {
        manifest: null,
        loading: false,
        loaded: true,
        error: null,
        debugRawOutput: null,
      },
    }));
    setSelectedAppId(null);
    updateUnreadApps(activeCharId, () => []);
    setConfirmClearOpen(false);
  }

  const topApps = sanitizeCheckPhoneAppIds(manifest?.topAppIds);
  const dockApps = sanitizeCheckPhoneAppIds(manifest?.dockAppIds);
  const unreadAppIds = activeCharId ? unreadAppIdsByCharacter[activeCharId] || [] : [];
  const selectedAppSpec = selectedAppId && isCheckPhoneAppId(selectedAppId) ? CHECKPHONE_APP_SPECS[selectedAppId] : null;

  const desktopApps = sanitizeCheckPhoneAppIds(manifest?.allAppIds);
  const newApps = desktopApps.filter(id => unreadAppIds.includes(id));

  // STAGE 2: PURE FULLSCREEN IMMERSIVE SIMULATOR
  if (activeCharacter) {
    const ownerHeader = (page: number) => (
      <div className="cp-owner">
        {activeCharacter.avatar && <img src={activeCharacter.avatar} alt="" />}
        <div>
          <strong>{activeCharacter.name || "Unknown"}</strong>
          <span>{desktopApps.length} 個應用{newApps.length > 0 && ` · ${newApps.length} 個有新內容`}</span>
        </div>
        <span className="cp-page-index">{page} / 2</span>
      </div>
    );

    return (
      <div className="cp-fullscreen-simulator">
        <div className={`cp-fullscreen-inner ${!manifest ? "is-empty" : ""}`}>
          {/* Floating Controls overhauled for real status bar */}
          {!isEmbeddedAppOpen && (
            <div className="cp-floating-controls">
              <div className="cp-floating-settings" ref={settingsPanelRef}>
                <button className="cp-float-back" onClick={handleBack} aria-label="返回">
                  <ChevronLeft size={22} strokeWidth={2.5} />
                </button>
                <button
                  className={`cp-float-settings ${settingsOpen ? "is-active" : ""}`}
                  onClick={() => setSettingsOpen((open) => !open)}
                  aria-label="查手機設定"
                  aria-expanded={settingsOpen}
                >
                  <Languages size={18} strokeWidth={2.25} />
                </button>
                {settingsOpen && (
                  <div className="cp-desktop-settings-popover" role="dialog" aria-label="查手機設定">
                    <div className="cp-desktop-settings-head">
                      <span>Settings</span>
                      <b>CHECKPHONE</b>
                    </div>
                    <div className="cp-desktop-settings-row">
                      <div>
                        <strong>雙語翻譯</strong>
                        <span>外語文本自動附中文譯文</span>
                      </div>
                      <Toggle
                        checked={checkPhoneSettings.bilingualTranslationEnabled}
                        onChange={(checked) => updateCheckPhoneSettings({ bilingualTranslationEnabled: checked })}
                        disabled={!!activeState?.loading}
                      />
                    </div>
                    <div className="cp-desktop-settings-row">
                      <div>
                        <strong>摺疊中文</strong>
                        <span>關閉後預設直接展開中文</span>
                      </div>
                      <Toggle
                        checked={checkPhoneSettings.collapseBilingualTranslation}
                        onChange={(checked) => updateCheckPhoneSettings({ collapseBilingualTranslation: checked })}
                        disabled={!!activeState?.loading}
                      />
                    </div>
                    {checkPhoneSettings.bilingualTranslationEnabled && (
                      <div className="cp-desktop-settings-action">
                        <button
                          type="button"
                          className="ui-btn ui-btn-primary cp-desktop-settings-edit-prompt"
                          onClick={openCheckPhonePromptEditor}
                          disabled={!!activeState?.loading}
                        >
                          編輯雙語提示詞
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="cp-floating-actions">
                {manifest && (
                  <button
                    className="cp-float-refresh"
                    onClick={() => {
                      setBatchAppIds([]);
                      setBatchStatus(null);
                      setBatchOpen(true);
                    }}
                    aria-label="批次生成應用"
                    disabled={!!activeState?.loading || batchLoading}
                  >
                    <LayoutGrid size={18} strokeWidth={2.25} />
                  </button>
                )}
                <button className="cp-float-refresh" onClick={handleGenerate} aria-label="重新整理" disabled={!!activeState?.loading}>
                  <RefreshCw size={18} strokeWidth={2.5} className={activeState?.loading ? "cp-spin" : undefined} />
                </button>
                <button
                  className="cp-float-clear"
                  onClick={() => setConfirmClearOpen(true)}
                  aria-label="清除目前桌面"
                  disabled={!!activeState?.loading || !manifest}
                >
                  <Trash2 size={17} strokeWidth={2.25} />
                </button>
              </div>
            </div>
          )}

          {activeState?.error ? (
            <CheckPhoneDebugErrorCard
              error={activeState.error}
              debugRawOutput={activeState.debugRawOutput}
            />
          ) : null}

          {manifest && activeState?.loading && (
            <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
              <span className="cp-refresh-indicator-text">正在重新整理桌面</span>
              <span className="cp-refresh-indicator-dots" aria-hidden="true">
                <i></i><i></i><i></i>
              </span>
            </div>
          )}

          {!manifest && !activeState?.loading && (
            <div className="cp-screen-empty">
              <div className="cp-empty-circle"><PhoneScanArt /></div>
              <strong>{activeCharacter.name || "Unknown"}</strong>
              <p>還沒有他的手機畫面</p>
              <button className="cp-inline-btn" onClick={handleGenerate}>
                開始查看
              </button>
            </div>
          )}

          {activeState?.loading && !manifest && (
            <div className="cp-screen-loading" role="status">
              <strong>{activeCharacter.name || "Unknown"}</strong>
              <span className="cp-loading-line"></span>
              <span className="cp-loading-text">BOOTING...</span>
            </div>
          )}

          {manifest && (
             <>
              {activeEmbeddedAppView ? (
                activeEmbeddedAppView
              ) : (
                <div className="cp-desktop-view">
                  <div 
                    className="cp-page-slider" 
                    onTouchStart={handleTouchStart} 
                    onTouchEnd={handleTouchEnd}
                    style={{ transform: `translateX(-${desktopPage * 100}%)` }}
                  >
                    {/* PAGE 1 */}
                    <div className="cp-desktop-page">
                      {ownerHeader(1)}
                      <div className="cp-app-grid">
                        {/* Top Apps (slice 0 to 4) */}
                        {topApps.slice(0, 4).map((appId) => {
                          const spec = CHECKPHONE_APP_SPECS[appId];
                          return (
                            <button
                              key={appId}
                              type="button"
                              className="cp-app-btn"
                              onClick={() => openApp(appId)}
                            >
                              <div className={getAppIconClass(appId)}>
                                <AppGlyph appId={appId} size={32} strokeWidth={1.4} />
                                {unreadAppIds.includes(appId) && <span className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[#ff3b30] shadow-sm" aria-label="有新內容" />}
                              </div>
                              <span className="cp-app-label">{checkPhoneUiLabel(spec.shortLabel ?? spec.label)}</span>
                            </button>
                          );
                        })}

                        {/* Huge Music Widget spanning 4 columns */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span4">
                          <div className="cp-widget cp-w-music">
                            <div className="cp-w-music-info">
                              <h4>Sunflower</h4>
                              <p className="cp-artist">- Post Malone</p>
                              <div className="cp-lyrics">
                                <p>Ooh, ooh, ooh, ohh (ooh)</p>
                                <p>Needless to say, I keep a check</p>
                              </div>
                              <div className="cp-w-music-controls">
                                <Shuffle size={13} strokeWidth={2.5} className="cp-music-icon-dim" />
                                <SkipBack size={16} strokeWidth={2.5} />
                                <Pause size={18} strokeWidth={3} />
                                <SkipForward size={16} strokeWidth={2.5} />
                                <Heart size={13} strokeWidth={2.5} className="cp-music-icon-dim" />
                              </div>
                            </div>
                            <div className="cp-w-music-disc"></div>
                            <div className="cp-w-tone-arm"></div>
                          </div>
                          <span className="cp-widget-label">Widgets</span>
                        </div>
                        
                        {/* Core Vitals Widget - 2x2 */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span2">
                          <div className="cp-widget cp-w-base cp-w-core">
                            <div className="cp-w-core-top">
                              <span className="cp-w-core-title">Core Vitals</span>
                              <span className="cp-w-core-dot"></span>
                            </div>
                            <div className="cp-w-core-mid">
                              <div className="cp-w-core-ring">
                                <div className="cp-w-core-ring-inner"></div>
                              </div>
                              <div className="cp-w-core-stats">
                                <span>MEM 42%</span>
                                <span>SYS OK</span>
                              </div>
                            </div>
                          </div>
                          <span className="cp-widget-label">System</span>
                        </div>

                        {/* Resonance Widget - 2x2 */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span2">
                          <div className="cp-widget cp-w-base cp-w-resonance">
                            <div className="cp-w-res-head">
                              <span className="cp-w-res-title">Resonance</span>
                              <span className="cp-w-res-val">98.2%</span>
                            </div>
                            <div className="cp-w-res-graph">
                              <div className="cp-res-bar" style={{height: '30%'}}></div>
                              <div className="cp-res-bar cp-res-active" style={{height: '70%'}}></div>
                              <div className="cp-res-bar" style={{height: '50%'}}></div>
                              <div className="cp-res-bar" style={{height: '90%'}}></div>
                              <div className="cp-res-bar" style={{height: '40%'}}></div>
                            </div>
                            <div className="cp-w-res-footer">Status: Harmonized</div>
                          </div>
                          <span className="cp-widget-label">AI Status</span>
                        </div>

                      </div>
                    </div>

                    {/* PAGE 2 */}
                    <div className="cp-desktop-page">
                      {ownerHeader(2)}
                      <div className="cp-app-grid">
                        {/* Uplink Widget - 2x2 */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span2">
                          <div className="cp-widget cp-w-base cp-w-uplink">
                            <div className="cp-w-up-top">
                              <div className="cp-up-icon">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                              </div>
                              <div className="cp-up-speed">
                                <span className="cp-up-num">1.4</span>
                                <span className="cp-up-unit">GB/s UPLINK</span>
                              </div>
                            </div>
                            <div className="cp-w-up-bottom">
                              <div className="cp-up-stat">
                                <span className="cp-up-lbl">LATENCY</span>
                                <span className="cp-up-val">12ms</span>
                              </div>
                              <div className="cp-up-stat" style={{alignItems: 'flex-end'}}>
                                <span className="cp-up-lbl">PACKET</span>
                                <span className="cp-up-val">0.0%</span>
                              </div>
                            </div>
                          </div>
                          <span className="cp-widget-label">Network</span>
                        </div>
                        
                        {/* Top Apps (slice 4 to 8) fill row 1 and 2 to the right of the 2x2 photo widget */}
                        {topApps.slice(4, 8).map((appId, idx) => {
                          const spec = CHECKPHONE_APP_SPECS[appId];
                          // Bottom row apps are indices 2 and 3 here
                          const isBottomRow = idx >= 2;
                          return (
                            <button 
                              key={appId} 
                              type="button" 
                              className="cp-app-btn" 
                              onClick={() => openApp(appId)}
                              style={isBottomRow ? { transform: "translateY(-8px)" } : undefined}
                            >
                              <div className={getAppIconClass(appId)}>
                                <AppGlyph appId={appId} size={32} strokeWidth={1.4} />
                                {unreadAppIds.includes(appId) && <span className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[#ff3b30] shadow-sm" aria-label="有新內容" />}
                              </div>
                              <span className="cp-app-label">{checkPhoneUiLabel(spec.shortLabel ?? spec.label)}</span>
                            </button>
                          );
                        })}

                        {/* Calendar Widget (Wide 4 columns layout) */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span4">
                          <div className="cp-widget cp-w-calendar">
                            <div className="cp-cal-left">
                              <div className="cp-cal-month-vert">{calendarData ? calendarData.monthName : "..."}</div>
                              <span className="cp-cal-today-num">{calendarData ? calendarData.todayNum : "..."}</span>
                            </div>
                            <div className="cp-cal-right">
                              <div className="cp-cal-header-row">
                                <span>S</span><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span>
                              </div>
                              <div className="cp-cal-grid-month">
                                {calendarData ? calendarData.gridCells.map(cell => (
                                  <span key={cell.key} className={cell.isActive ? "cp-cal-active" : undefined}>
                                    {cell.label}
                                  </span>
                                )) : (
                                  Array.from({ length: 35 }).map((_, i) => <span key={i}></span>)
                                )}
                              </div>
                            </div>
                          </div>
                          <span className="cp-widget-label">iScreen</span>
                        </div>

                        {/* Top Apps (slice 8 to 12) -> Game Library, Music, Xiaohongshu, Reading */}
                        {topApps.slice(8, 12).map((appId) => {
                          const spec = CHECKPHONE_APP_SPECS[appId];
                          return (
                            <button key={appId} type="button" className="cp-app-btn" onClick={() => openApp(appId)}>
                              <div className={getAppIconClass(appId)}>
                                <AppGlyph appId={appId} size={32} strokeWidth={1.4} />
                                {unreadAppIds.includes(appId) && <span className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[#ff3b30] shadow-sm" aria-label="有新內容" />}
                              </div>
                              <span className="cp-app-label">{checkPhoneUiLabel(spec.shortLabel ?? spec.label)}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="cp-page-dots">
                    <span className={desktopPage === 0 ? "active" : ""} onClick={() => setDesktopPage(0)} role="button" aria-label="第 1 頁" aria-current={desktopPage === 0 ? "page" : undefined}></span>
                    <span className={desktopPage === 1 ? "active" : ""} onClick={() => setDesktopPage(1)} role="button" aria-label="第 2 頁" aria-current={desktopPage === 1 ? "page" : undefined}></span>
                  </div>

                  <div className="cp-dock-area">
                    <div className="cp-dock-glass">
                      {dockApps.map((appId) => {
                        return (
                          <button
                            key={appId}
                            type="button"
                            className="cp-app-btn cp-app-btn--dock"
                            onClick={() => openApp(appId)}
                            aria-label={checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].shortLabel ?? CHECKPHONE_APP_SPECS[appId].label)}
                          >
                            <div className={getAppIconClass(appId, true)}>
                              <AppGlyph appId={appId} />
                              {unreadAppIds.includes(appId) && <span className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[#ff3b30] shadow-sm" aria-label="有新內容" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
             </>
          )}

          {batchOpen && manifest && (
            <ContentDialog
              title="批次生成手機內容"
              confirmLabel={batchLoading ? "生成中…" : `生成所選（${batchAppIds.length}/4）`}
              cancelLabel="取消"
              onCancel={() => { if (!batchLoading) setBatchOpen(false); }}
              onConfirm={handleBatchGenerate}
            >
              <div className="flex flex-col gap-3">
                <p className="menu-desc">選擇 1–4 個應用，只調用一次 API 並分別儲存結果。選擇越多，模型輸出越長。</p>
                <div className="cp-batch-options">
                  {desktopApps.map((appId) => {
                    const selected = batchAppIds.includes(appId);
                    return (
                      <button
                        key={appId}
                        type="button"
                        className="cp-batch-choice"
                        aria-pressed={selected}
                        onClick={() => toggleBatchApp(appId)}
                        disabled={batchLoading}
                      >
                        <span className="shrink-0"><AppGlyph appId={appId} size={19} strokeWidth={1.8} /></span>
                        <span className="min-w-0 flex-1">{checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)}</span>
                        <span className="cp-batch-mark">{selected && <Check size={14} />}</span>
                      </button>
                    );
                  })}
                </div>
                {batchStatus && (
                  <div className={`rounded-xl px-3 py-2 text-sm ${batchStatus.success ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                    {batchStatus.message}
                  </div>
                )}
              </div>
            </ContentDialog>
          )}

          {/* Temporary App Modal */}
          {selectedAppId && selectedAppSpec && !activeEmbeddedAppView && (
            <div className="cp-modal-backdrop" onClick={closeSelectedApp}>
              <div className="cp-modal-body" onClick={(e) => e.stopPropagation()}>
                 <div className="cp-modal-icon-container">
                   <AppGlyph appId={selectedAppId} />
                 </div>
                 <h3>{checkPhoneUiLabel(selectedAppSpec.label)}</h3>
                 <p>這個 App 還沒做好，之後會開放。</p>
                 <button className="cp-modal-close" onClick={closeSelectedApp}>關閉</button>
              </div>
            </div>
          )}
        </div>
        {confirmClearOpen && (
          <ConfirmDialog
            title="清空目前桌面？"
            message="確認後會清空這位角色已生成的查手機桌面快取。之後重新整理時，不會再帶入舊桌面內容。"
            variant="danger"
            confirmLabel="確認清空"
            cancelLabel="取消"
            onConfirm={handleClearManifest}
            onCancel={() => setConfirmClearOpen(false)}
          />
        )}
        {promptEditorOpen && (
          <div
            className="cp-prompt-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="編輯查手機雙語提示詞"
            onClick={() => setPromptEditorOpen(false)}
          >
            <div className="cp-prompt-modal" onClick={(event) => event.stopPropagation()}>
              <div className="cp-prompt-modal-head">
                <div>
                  <h3>編輯雙語提示詞</h3>
                  <p>僅影響查手機頁面的雙語文本生成。</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPromptDraft(DEFAULT_CHECKPHONE_BILINGUAL_PROMPT)}
                  disabled={!!activeState?.loading}
                >
                  恢復預設
                </button>
              </div>
              <textarea
                value={promptDraft}
                onChange={(event) => setPromptDraft(event.target.value)}
                disabled={!!activeState?.loading}
              />
              <div className="cp-prompt-modal-actions">
                <button type="button" onClick={() => setPromptEditorOpen(false)}>
                  取消
                </button>
                <button type="button" onClick={saveCheckPhonePromptDraft} disabled={!!activeState?.loading}>
                  儲存
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // STAGE 1: ARCHIVE ROSTER
  const refreshHistoryGroups = () => {
    setHistoryGroups(
      loadCharacters()
        .map(character => ({
          characterId: character.id,
          name: character.name || "未知角色",
          entries: loadCheckPhoneProjectionEntries(character.id),
        }))
        .filter(group => group.entries.length > 0),
    );
  };

  const openHistory = () => {
    refreshHistoryGroups();
    setHistoryOpen(true);
  };

  const handleDeleteHistoryEntry = (characterId: string, entryId: string) => {
    removeCheckPhoneProjectionEntry(characterId, entryId);
    refreshHistoryGroups();
  };

  const handleClearHistoryForChar = () => {
    if (confirmClearHistoryCharId) {
      clearCheckPhoneProjectionEntries(confirmClearHistoryCharId);
    }
    setConfirmClearHistoryCharId(null);
    refreshHistoryGroups();
  };

  const formatHistoryContent = (content: string, characterName: string) =>
    content.replace(/\{\{user\}\}/g, "你").replace(/\{\{char\}\}/g, characterName);

  const devices = characters.map(character => {
    const desktop = manifestsCacheMap[character.id];
    const apps = sanitizeCheckPhoneAppIds(desktop?.allAppIds);
    const unread = apps.filter(id => unreadAppIdsByCharacter[character.id]?.includes(id)).length;
    return { character, isDecrypted: !!desktop, apps, unread };
  });
  const unlocked = devices.filter(device => device.isDecrypted).length;
  const withUpdates = devices.filter(device => device.unread > 0).length;

  return (
    <PageShell
      title={<span className="cp-roster-title">查手機 · Access Control</span>}
      onBack={handleBack}
      className="cp-page-override cp-roster-page"
      rightAction={
        <button
          type="button"
          className="cp-history-btn"
          aria-label="查手機記錄"
          onClick={openHistory}
        >
          <History size={18} strokeWidth={1.8} />
        </button>
      }
    >
      <div className="cp-app-wrapper">
        <div className="cp-roster-view">
          <div className="cp-roster-intro">
            <div className="cp-access-summary">
              <span><strong>{devices.length}</strong>角色</span>
              <span><strong>{unlocked}</strong>已解鎖</span>
              <span><strong>{withUpdates}</strong>有新內容</span>
            </div>
            <div className="cp-access-meter" aria-hidden="true">
              <span style={{ width: devices.length ? `${100 * unlocked / devices.length}%` : 0 }} />
            </div>
          </div>
          <div className="cp-terminal-header">
            <div className="cp-terminal-title-bar">
              <span>SYSTEM: DECRYPTION NODE ACTIVE</span>
              <span className="cp-terminal-pulse-dot" />
            </div>
            <div className="cp-terminal-subtitle">
              MOBILE EVIDENCE FORENSIC WORKSTATION
            </div>
          </div>

          <div className="cp-roster-grid">
            {characters.length === 0 && (
               <div className="cp-roster-empty">還沒有角色，先到「角色」建一個</div>
            )}
            {devices.map(({ character, isDecrypted, apps, unread }) => {
              const previewApps = apps.slice(0, 5);
              return (
                <div
                  key={character.id}
                  className="cp-roster-card"
                  onClick={() => setActiveCharId(character.id)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    setActiveCharId(character.id);
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <div className="cp-roster-avatar-hud">
                    <div className="cp-roster-avatar">
                       {character.avatar ? (
                         <img src={character.avatar} alt="" />
                       ) : (
                         <div className="cp-roster-fallback-inner" aria-hidden="true"><span>{Array.from(character.name || "?")[0]}</span></div>
                       )}
                    </div>
                  </div>

                  <div className="cp-id-line">
                    <div className="cp-name-badge">
                      {character.name || "Unknown"}
                    </div>

                    {/* Decryption status indicator */}
                    <div className={`cp-status-indicator ${isDecrypted ? 'cp-status-indicator--decrypted' : 'cp-status-indicator--encrypted'}`}>
                      {isDecrypted ? <LockKeyholeOpen className="cp-status-dot" aria-hidden="true" size={13} /> : <LockKeyhole className="cp-status-dot" aria-hidden="true" size={13} />}
                      <span>{isDecrypted ? "DECRYPTED" : "LOCKED"}</span>
                    </div>
                  </div>

                  {/* Metadata fields */}
                  <div className="cp-card-metadata">
                    <div className="cp-card-meta-row">
                      <span>SYS-ID:</span>
                      <span className="cp-card-meta-val">CP-{(character.name && character.name.substring(0, 2)) || character.id.substring(0, 4)}</span>
                    </div>
                    {character.wechatID && (
                      <div className="cp-card-meta-row">
                        <span>W-ID:</span>
                        <span className="cp-card-meta-val">{character.wechatID}</span>
                      </div>
                    )}
                  </div>

                  {/* Apps preview list */}
                  <div className="cp-card-apps-preview">
                    <span>{isDecrypted ? `${apps.length} 個應用` : "開始查看"}</span>
                    {previewApps.map((appId) => (
                      <div key={appId} className="cp-card-app-icon-mini" title={appId}>
                        <AppGlyph appId={appId} size={14} strokeWidth={2} />
                      </div>
                    ))}
                    {unread > 0 && <b>{unread} 個有新內容</b>}
                    <ChevronRight size={17} aria-hidden="true" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Access log: 查手機記錄（注入短期記憶的條目，可逐條刪除） */}
        {historyOpen && (
          <div
            className="cp-history-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="查手機記錄"
            onClick={() => setHistoryOpen(false)}
          >
            <div className="cp-history-modal" onClick={(event) => event.stopPropagation()}>
              <div className="cp-history-head">
                <div>
                  <div className="cp-history-title-bar">
                    <span>ACCESS LOG</span>
                    <span className="cp-terminal-pulse-dot" />
                  </div>
                  <div className="cp-history-subtitle">查手機記錄 · 會注入對應角色的短期記憶</div>
                </div>
                <button
                  type="button"
                  className="cp-history-close"
                  aria-label="關閉"
                  onClick={() => setHistoryOpen(false)}
                >
                  <X size={16} strokeWidth={2} />
                </button>
              </div>
              <div className="cp-history-body">
                {historyGroups.length === 0 && (
                  <div className="cp-history-empty">NO ACCESS RECORDS</div>
                )}
                {historyGroups.map((group) => (
                  <div key={group.characterId} className="cp-history-group">
                    <div className="cp-history-group-head">
                      <span className="cp-history-group-name">{group.name}</span>
                      <span className="cp-history-group-count">{group.entries.length} 條</span>
                      <button
                        type="button"
                        className="cp-history-clear-btn"
                        onClick={() => setConfirmClearHistoryCharId(group.characterId)}
                      >
                        清空
                      </button>
                    </div>
                    {[...group.entries].reverse().map((entry) => (
                      <div key={entry.id} className="cp-history-entry">
                        <span className="cp-history-entry-text">
                          <strong>{checkPhoneUiLabel(CHECKPHONE_APP_SPECS[entry.appId].label)}</strong>
                          {formatHistoryContent(entry.content, group.name)}
                        </span>
                        <button
                          type="button"
                          className="cp-history-entry-delete"
                          aria-label="刪除該記錄"
                          onClick={() => setConfirmDeleteHistoryEntry({ characterId: group.characterId, entryId: entry.id, label: checkPhoneUiLabel(CHECKPHONE_APP_SPECS[entry.appId].label) })}
                        >
                          <Trash2 size={14} strokeWidth={1.8} />
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        {confirmDeleteHistoryEntry && (
          <ConfirmDialog
            title="刪除這筆查手機記錄？"
            message={`只刪這 1 筆「${confirmDeleteHistoryEntry.label}」記錄，刪除後不會再進入該角色的短期記憶，無法復原。`}
            variant="danger"
            confirmLabel="刪除"
            cancelLabel="取消"
            onConfirm={() => {
              handleDeleteHistoryEntry(confirmDeleteHistoryEntry.characterId, confirmDeleteHistoryEntry.entryId);
              setConfirmDeleteHistoryEntry(null);
            }}
            onCancel={() => setConfirmDeleteHistoryEntry(null)}
          />
        )}
        {confirmClearHistoryCharId && (
          <ConfirmDialog
            title="清空該角色的查手機記錄？"
            message="清空後這些記錄將不再注入該角色的短期記憶，無法恢復。是否繼續？"
            variant="danger"
            confirmLabel="清空"
            cancelLabel="取消"
            onConfirm={handleClearHistoryForChar}
            onCancel={() => setConfirmClearHistoryCharId(null)}
          />
        )}
      </div>
    </PageShell>
  );
}
