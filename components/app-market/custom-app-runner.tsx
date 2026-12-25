"use client";

import { useCallback, useMemo, useRef, useState, useEffect, useLayoutEffect } from "react";
import { CheckCircle2, Circle, FileJson, Layers, LoaderCircle, MoreHorizontal, RefreshCw, Sparkles, Trash2, X } from "lucide-react";

import type { InstalledCustomApp } from "@/lib/custom-app-types";
import {
  readCustomAppCollection,
  uninstallCustomAppAsync,
  writeCustomAppCollection,
} from "@/lib/custom-app-storage";
import { formatCustomAppRegistrationRemovalSummary, removeCustomAppRegistrationsAsync } from "@/lib/custom-app-registration";
import { CustomAppFailurePanel, type CustomAppFailureDetail } from "@/components/app-market/custom-app-failure";
import { permissionLabelWithContext } from "@/lib/custom-app-permission-labels";
import { registerCustomAppToolExecutor, type CustomAppToolExecutorPayload } from "@/lib/custom-app-tool-runtime";
import { updateInstalledCustomAppFromMarket } from "@/lib/custom-app-market-update";
import { loadCharacters, withoutSignatureImage } from "@/lib/character-storage";
import { hydrateKvDb } from "@/lib/kv-db";
import { ensureSettingsStorageHydrated } from "@/lib/settings-storage";
import { getPwaHostedSafeArea, PWA_DISPLAY_MODE_CHANGED_EVENT } from "@/lib/pwa-display-mode";
import {
  addChatContact,
  CHAT_MESSAGE_PUSHED_EVENT,
  createOrGetSession,
  hydrateChatStorage,
  loadChatContacts,
  loadChatSessions,
  type ChatMessage,
} from "@/lib/chat-storage";
import { deleteMediaRef, isMediaStoreRef, loadMediaBlob, storeMediaBase64 } from "@/lib/media-cache-storage";
import {
  addCustomAppMemory,
  addCustomAppTimelineEvent,
  activateCustomAppWorld,
  cancelCustomAppTask,
  cloneCustomAppVoice,
  createCustomAppNotification,
  deleteCustomAppTimelineEvent,
  fetchCustomAppNetwork,
  generateCustomAppGroupText,
  generateCustomAppImage,
  generateCustomAppText,
  isCustomAppGroupGenerateRecord,
  getCustomAppBadge,
  getWalletSnapshot,
  incrementCustomAppBadge,
  loadCustomAppNotifications,
  loadCustomAppTasks,
  markCustomAppNotificationsRead,
  payCustomAppWallet,
  readCustomAppBridgeState,
  readCustomAppCalendar,
  readCustomAppChatHistory,
  readCustomAppCharacterRelations,
  readCustomAppCharacterState,
  readCustomAppCoreMemory,
  readCustomAppLongTermMemory,
  readCustomAppShortTermMemory,
  readCustomAppUserPersona,
  readCustomAppUserPreferences,
  readCustomAppUserProfile,
  readCustomAppVoiceProfiles,
  readCustomAppWorld,
  recognizeCustomAppSpeech,
  recordCustomAppSpeech,
  stopCustomAppRecording,
  requestCustomAppReply,
  runCustomAppAiChat,
  runCustomAppAiClassify,
  runCustomAppAiEmbed,
  searchCustomAppMemory,
  sendCustomAppBridgeOutbox,
  sendCustomAppTextMessage,
  scheduleCustomAppTask,
  sendCustomAppCard,
  saveCustomAppMedia,
  setCustomAppBadge,
  setCustomAppChatContactState,
  suggestCustomAppMemory,
  synthesizeCustomAppSpeech,
  updateCustomAppCard,
  writeCustomAppCalendar,
  writeCustomAppHistoryMessage,
  writeCustomAppCharacterState,
  writeCustomAppWorld,
} from "@/lib/custom-app-host-api";
import { REALITY_BRIDGE_APP_EVENT_NAME, REALITY_BRIDGE_DATA_EVENT } from "@/lib/reality-bridge/types";
import { OnlineRoomConnection, onlineCloudApi } from "@/lib/online-room-client";
import { submitContentReport } from "@/lib/moderation-client";

type CustomAppRunnerProps = {
  app: InstalledCustomApp;
  onClose: () => void;
  onNotice?: (message: string) => void;
  launchContext?: Record<string, unknown> | null;
  embedded?: boolean;
  backgroundEvent?: {
    runId: string;
    eventName: string;
    payload: Record<string, unknown>;
    timeoutMs?: number;
  };
  onBackgroundEventComplete?: (runId: string, result: { ok: boolean; reason: string; errors?: string[] }) => void;
  backgroundTool?: {
    runId: string;
    payload: CustomAppToolExecutorPayload;
    timeoutMs?: number;
  };
  onBackgroundToolComplete?: (runId: string, result: { ok: boolean; reason: string; result?: unknown; error?: string }) => void;
};

type BridgeResult = unknown;

const CUSTOM_APP_BACKGROUND_RUNNER_TIMEOUT_MS = 5 * 60_000;

function normalizeAssetRef(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "");
}

function rewriteAssetRefs(html: string, app: InstalledCustomApp): string {
  let next = html;
  for (const asset of Object.values(app.assets)) {
    const escapedPath = asset.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dataUrl = asset.dataUrl.replace(/"/g, "&quot;");
    next = next.replace(new RegExp(`(src|href)=["'](?:\\./|/)?${escapedPath}["']`, "g"), `$1="${dataUrl}"`);
    next = next.replace(new RegExp(`url\\((["']?)(?:\\./|/)?${escapedPath}\\1\\)`, "g"), `url("${dataUrl}")`);
  }
  return next;
}

function createCustomAppSrcDoc(app: InstalledCustomApp, frameId: string, launchContext?: Record<string, unknown> | null, embedded = false): string {
  const body = rewriteAssetRefs(app.entryHtml.trim(), app);
  const base = /<html[\s>]/i.test(body)
    ? body
    : `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>${app.name}</title>
</head>
<body>
${body}
</body>
</html>`;

  const bridge = `<style id="ai-phone-app-host-style">
:root {
  --ai-phone-app-safe-top: ${embedded ? "0px" : "88px"};
  --ai-phone-app-safe-bottom: ${embedded ? "0px" : "24px"};
  --ai-phone-app-safe-left: ${embedded ? "0px" : "16px"};
  --ai-phone-app-safe-right: ${embedded ? "0px" : "16px"};
}
html, body { min-height: 100%; }
* { -webkit-tap-highlight-color: transparent; box-sizing: border-box; }
</style>
<script>
(function(){
  var frameId = ${JSON.stringify(frameId)};
  var appId = ${JSON.stringify(app.id)};
  var launchContext = ${JSON.stringify(launchContext ?? null)};
  var pending = {};
  var eventHandlers = {};
  var toolHandlers = {};
  var seq = 0;

  // ── 首屏失敗上報 ──
  // 沙盒裡的異常既不冒泡到宿主 React，也不顯示在介面上，出事就是一片白。
  // 這裡把未捕獲異常收集起來，並在首屏後檢查有沒有真的畫出東西，
  // 沒畫出來就連同錯誤一起報給宿主，由宿主彈失敗面板。
  var bootErrors = [];
  function reportError(text){
    if (!text) return;
    var line = String(text).slice(0, 300);
    if (bootErrors.length < 8 && bootErrors.indexOf(line) < 0) bootErrors.push(line);
  }
  // 診斷資訊是要粘給別人看的：包內資源都被改寫成了 data: URL，原樣打出來就是
  // 一長串 base64 把整段診斷淹掉；外鏈則可能把 query 裡的 token 一起帶出去。
  function briefUrl(raw){
    var url = String(raw || '');
    if (url.slice(0, 5) === 'data:') {
      var meta = url.slice(5);
      var stop = meta.search(/[;,]/);
      return 'data:' + (stop > 0 ? meta.slice(0, stop) : meta.slice(0, 24)) + '（包內資源）';
    }
    var cut = url.indexOf('?');
    if (cut > 0) url = url.slice(0, cut);
    return url.length > 120 ? url.slice(0, 120) + '…' : url;
  }
  window.addEventListener('error', function(event){
    var target = event && event.target;
    if (target && target !== window && target.tagName) {
      reportError('資源載入失敗：' + briefUrl(target.src || target.href || target.tagName));
      return;
    }
    var err = event && event.error;
    var where = event && event.lineno ? ' (' + event.lineno + ':' + event.colno + ')' : '';
    reportError(String((event && event.message) || (err && err.message) || err || 'Unknown error') + where);
  }, true);
  window.addEventListener('unhandledrejection', function(event){
    var reason = event && event.reason;
    reportError('未處理的 Promise 拒絕：' + String((reason && reason.message) || reason));
  });
  // 判「有沒有渲染出東西」不能靠 getBoundingClientRect：沙盒 iframe 在某些容器裡
  // 會被跳過佈局，元素尺寸全是 0，正常應用也會被誤判成白屏。改看 DOM 本身。
  function ownText(el){
    var text = '';
    for (var i = 0; i < el.childNodes.length; i++) {
      var node = el.childNodes[i];
      if (node.nodeType === 3) text += node.nodeValue;
    }
    return text.replace(/\s+/g, '');
  }
  var SKIP_TAGS = { SCRIPT:1, STYLE:1, LINK:1, TEMPLATE:1, META:1, TITLE:1, HEAD:1, NOSCRIPT:1 };
  var MEDIA_TAGS = { IMG:1, SVG:1, CANVAS:1, VIDEO:1, AUDIO:1, IFRAME:1, INPUT:1, BUTTON:1, TEXTAREA:1, SELECT:1, HR:1 };
  function renderedSomething(){
    if (!document.body) return false;
    var nodes = document.body.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var tag = String(el.tagName || '').toUpperCase();
      if (SKIP_TAGS[tag]) continue;
      if (MEDIA_TAGS[tag]) return true;
      if (ownText(el)) return true;
    }
    return false;
  }
  var blankChecks = 0;
  function checkBlank(){
    blankChecks += 1;
    if (renderedSomething()) return;
    // 首屏還在載入、或應用在等一次非同步請求時會短暫為空，連續幾次都空才算真白屏
    if (blankChecks < 4 || document.readyState !== 'complete') {
      if (blankChecks < 8) setTimeout(checkBlank, 1200);
      return;
    }
    parent.postMessage({ source:'ai-phone-custom-app-frame', type:'app.blank', frameId:frameId, appId:appId, errors: bootErrors.slice(0, 5) }, '*');
  }
  setTimeout(checkBlank, 4000);

  function request(action, payload){
    var requestId = frameId + '_' + (++seq);
    parent.postMessage({ source:'ai-phone-custom-app-frame', type:'request', frameId:frameId, appId:appId, requestId:requestId, action:action, payload:payload || {} }, '*');
    return new Promise(function(resolve, reject){
      pending[requestId] = { resolve: resolve, reject: reject };
    });
  }
  window.addEventListener('message', function(event){
    var data = event.data || {};
    if (data.source !== 'ai-phone-custom-app-host' || data.frameId !== frameId) return;
    if (data.type === 'layout.safe-area' && data.safeArea) {
      var safeArea = data.safeArea;
      var root = document.documentElement;
      root.style.setProperty('--ai-phone-app-safe-top', String(safeArea.top || '0px'));
      root.style.setProperty('--ai-phone-app-safe-right', String(safeArea.right || '0px'));
      root.style.setProperty('--ai-phone-app-safe-bottom', String(safeArea.bottom || '0px'));
      root.style.setProperty('--ai-phone-app-safe-left', String(safeArea.left || '0px'));
      root.style.setProperty('--ai-phone-app-bar-top', String(safeArea.barTop || '0px'));
      root.style.setProperty('--ai-phone-app-bar-height', String(safeArea.barHeight || '0px'));
      root.style.setProperty('--ai-phone-app-bar-clear-left', String(safeArea.barClearLeft || '0px'));
      root.style.setProperty('--ai-phone-app-bar-clear-right', String(safeArea.barClearRight || '0px'));
      window.dispatchEvent(new CustomEvent('aiphone:safe-area-change', { detail: safeArea }));
      return;
    }
    if (data.type === 'tool.invoke' && data.toolRequestId) {
      var handlerKey = String(data.handler || data.toolId || data.toolName || '').trim();
      var handler = toolHandlers[handlerKey] || toolHandlers[String(data.toolId || '')] || toolHandlers[String(data.toolName || '')];
      Promise.resolve()
        .then(function(){
          if (typeof handler !== 'function') throw new Error('AiPhone tool handler not found: ' + handlerKey);
          return handler(data.args || {}, data.context || {});
        })
        .then(function(result){
          parent.postMessage({ source:'ai-phone-custom-app-frame', type:'tool.result', frameId:frameId, appId:appId, toolRequestId:data.toolRequestId, ok:true, result:result }, '*');
        })
        .catch(function(err){
          parent.postMessage({ source:'ai-phone-custom-app-frame', type:'tool.result', frameId:frameId, appId:appId, toolRequestId:data.toolRequestId, ok:false, error: err && err.message ? err.message : String(err) }, '*');
        });
      return;
    }
    if (data.type === 'event' && data.event) {
      var list = eventHandlers[data.event] || [];
      var wildcard = eventHandlers['*'] || [];
      var handlers = list.concat(wildcard);
      var jobs = handlers.map(function(handler){
        return Promise.resolve().then(function(){ return handler(data.payload, data.event); });
      });
      if (data.backgroundRunId) {
        Promise.allSettled(jobs).then(function(results){
          var errors = results.filter(function(item){ return item.status === 'rejected'; }).map(function(item){
            var reason = item.reason;
            return reason && reason.message ? reason.message : String(reason);
          });
          parent.postMessage({
            source:'ai-phone-custom-app-frame',
            type:'event.complete',
            frameId:frameId,
            appId:appId,
            backgroundRunId:data.backgroundRunId,
            event:data.event,
            ok:errors.length === 0,
            errors:errors
          }, '*');
        });
      } else {
        jobs.forEach(function(job){
          job.catch(function(err){ setTimeout(function(){ throw err; }, 0); });
        });
      }
      return;
    }
    if (!data.requestId) return;
    var item = pending[data.requestId];
    if (!item) return;
    delete pending[data.requestId];
    if (data.ok) item.resolve(data.result);
    else item.reject(new Error(data.error || 'AiPhone request failed'));
  });
  function onEvent(eventName, handler){
    var key = String(eventName || '').trim();
    if (!key) throw new Error('AiPhone.on 需要 eventName');
    if (typeof handler !== 'function') throw new Error('AiPhone.on 需要 handler 函式');
    if (!eventHandlers[key]) eventHandlers[key] = [];
    eventHandlers[key].push(handler);
    request('events.subscribe', { event: key }).catch(function(err){
      if (typeof console !== 'undefined' && console.warn) console.warn(err);
    });
    return function(){ offEvent(key, handler); };
  }
  function offEvent(eventName, handler){
    var key = String(eventName || '').trim();
    if (!key || !eventHandlers[key]) return false;
    if (typeof handler === 'function') {
      eventHandlers[key] = eventHandlers[key].filter(function(item){ return item !== handler; });
    } else {
      eventHandlers[key] = [];
    }
    if (eventHandlers[key].length === 0) {
      delete eventHandlers[key];
      request('events.unsubscribe', { event: key }).catch(function(){});
    }
    return true;
  }
  var api = {
    on: onEvent,
    off: offEvent,
    app: {
      getManifest: function(){ return request('app.getManifest'); },
      getCapabilities: function(){ return request('app.getCapabilities'); },
      getLaunchContext: function(){ return Promise.resolve(launchContext); },
      getAssetUrl: function(path){ return request('app.getAssetUrl', { path: path }); },
      close: function(){ return request('app.close'); }
    },
    db: {
      create: function(collection, data){ return request('db.create', { collection: collection, data: data }); },
      update: function(collection, id, patch){ return request('db.update', { collection: collection, id: id, patch: patch }); },
      get: function(collection, id){ return request('db.get', { collection: collection, id: id }); },
      list: function(collection, query){ return request('db.list', { collection: collection, query: query || {} }); },
      delete: function(collection, id){ return request('db.delete', { collection: collection, id: id }); }
    },
    ai: {
      generate: function(payload){ return request('ai.generate', payload || {}); },
      generateImage: function(payload){ return request('ai.generateImage', payload || {}); },
      chat: function(payload){ return request('ai.chat', payload || {}); },
      embed: function(payload){ return request('ai.embed', payload || {}); },
      classify: function(payload){ return request('ai.classify', payload || {}); }
    },
    user: {
      getProfile: function(payload){ return request('user.getProfile', payload || {}); },
      getPersona: function(payload){ return request('user.getPersona', payload || {}); },
      getPreferences: function(payload){ return request('user.getPreferences', payload || {}); }
    },
    network: {
      fetch: function(payload){ return request('network.fetch', payload || {}); }
    },
    voice: {
      readProfiles: function(payload){ return request('voice.readProfiles', payload || {}); },
      tts: function(payload){ return request('voice.tts', payload || {}); },
      stt: function(payload){ return request('voice.stt', payload || {}); },
      record: function(payload){ return request('voice.record', payload || {}); },
      stopRecord: function(payload){ return request('voice.stopRecord', payload || {}); },
      clone: function(payload){ return request('voice.clone', payload || {}); },
      play: function(payload){ return request('voice.play', payload || {}); },
      stopPlayback: function(payload){ return request('voice.stopPlayback', payload || {}); },
      pausePlayback: function(payload){ return request('voice.pausePlayback', payload || {}); },
      resumePlayback: function(payload){ return request('voice.resumePlayback', payload || {}); }
    },
    calendar: {
      read: function(payload){ return request('calendar.read', payload || {}); },
      list: function(payload){ return request('calendar.read', payload || {}); },
      write: function(payload){ return request('calendar.write', payload || {}); },
      create: function(payload){ return request('calendar.write', Object.assign({}, payload || {}, { operation: 'upsert' })); },
      update: function(payload){ return request('calendar.write', Object.assign({}, payload || {}, { operation: 'upsert' })); },
      delete: function(payload){ return request('calendar.write', Object.assign({}, payload || {}, { operation: 'delete' })); },
      replaceWeek: function(payload){ return request('calendar.write', Object.assign({}, payload || {}, { operation: 'replace' })); }
    },
    world: {
      read: function(payload){ return request('world.read', payload || {}); },
      list: function(payload){ return request('world.read', payload || {}); },
      get: function(id){ return request('world.read', { id: id }); },
      write: function(payload){ return request('world.write', payload || {}); },
      create: function(payload){ return request('world.write', Object.assign({}, payload || {}, { operation: 'create' })); },
      update: function(payload){ return request('world.write', Object.assign({}, payload || {}, { operation: 'upsert' })); },
      delete: function(payload){ return request('world.write', Object.assign({}, payload || {}, { operation: 'delete' })); },
      activate: function(payload){ return request('world.activate', payload || {}); }
    },
    media: {
      pick: function(payload){ return request('media.pick', payload || {}); },
      save: function(payload){ return request('media.save', payload || {}); },
      put: function(payload){ return request('media.put', payload || {}); },
      get: function(payload){ return request('media.get', payload || {}); },
      revoke: function(payload){ return request('media.revoke', payload || {}); },
      delete: function(payload){ return request('media.delete', payload || {}); }
    },
    geo: {
      get: function(payload){ return request('geo.get', payload || {}); },
      watch: function(payload){ return request('geo.watch.start', payload || {}); },
      clearWatch: function(){ return request('geo.watch.stop', {}); }
    },
    tools: {
      handle: function(name, handler){
        var key = String(name || '').trim();
        if (!key) throw new Error('AiPhone.tools.handle 需要工具名或工具 id');
        if (typeof handler !== 'function') throw new Error('AiPhone.tools.handle 需要 handler 函式');
        toolHandlers[key] = handler;
        request('tools.registerHandler', { name: key }).catch(function(err){
          if (typeof console !== 'undefined' && console.warn) console.warn(err);
        });
        return function(){
          if (toolHandlers[key] === handler) delete toolHandlers[key];
          request('tools.unregisterHandler', { name: key }).catch(function(){});
        };
      },
      invoke: function(name, args, context){ return request('tools.invoke', { name: name, args: args || {}, context: context || {} }); },
      list: function(){ return request('tools.list'); }
    },
    events: {
      subscribe: function(eventName){ return request('events.subscribe', { event: eventName }); },
      unsubscribe: function(eventName){ return request('events.unsubscribe', { event: eventName }); }
    },
    chat: {
      getCurrentSession: function(){ return request('chat.getCurrentSession'); },
      readHistory: function(payload){ return request('chat.readHistory', payload || {}); },
      sendMessage: function(payload){ return request('chat.sendMessage', payload || {}); },
      sendCard: function(payload){ return request('chat.sendCard', payload || {}); },
      updateCard: function(payload){ return request('chat.updateCard', payload || {}); },
      writeHistory: function(payload){ return request('chat.history', payload || {}); },
      pushHistory: function(payload){ return request('chat.history', payload || {}); },
      requestReply: function(payload){ return request('chat.requestReply', payload || {}); },
      openConversation: function(payload){ return request('chat.openConversation', payload || {}); },
      setContactState: function(payload){ return request('chat.setContactState', payload || {}); },
      block: function(characterId){ return request('chat.setContactState', { characterId: characterId, isBlacklisted: true }); },
      unblock: function(characterId){ return request('chat.setContactState', { characterId: characterId, isBlacklisted: false }); },
      mute: function(characterId){ return request('chat.setContactState', { characterId: characterId, isMuted: true }); },
      unmute: function(characterId){ return request('chat.setContactState', { characterId: characterId, isMuted: false }); }
    },
    characters: {
      list: function(){ return request('characters.list'); },
      get: function(id){ return request('characters.get', { id: id }); },
      readState: function(payload){ return request('characters.state.read', payload || {}); },
      writeState: function(payload){ return request('characters.state.write', payload || {}); },
      readRelations: function(payload){ return request('characters.relations.read', payload || {}); }
    },
    ui: {
      toast: function(message){ return request('ui.toast', { message: message }); },
      showNotification: function(payload){ return request('ui.showNotification', payload || {}); },
      showSmsThread: function(payload){ return request('ui.showSmsThread', payload || {}); },
      showCallScreen: function(payload){ return request('ui.showCallScreen', payload || {}); },
      confirm: function(payload){ return request('ui.confirm', payload || {}); }
    },
    notifications: {
      create: function(payload){ return request('notifications.create', payload || {}); },
      list: function(payload){ return request('notifications.list', payload || {}); },
      markRead: function(id){ return request('notifications.markRead', { id: id }); },
      markAllRead: function(){ return request('notifications.markAllRead'); },
      getBadge: function(){ return request('notifications.getBadge'); },
      setBadge: function(count){ return request('notifications.setBadge', { count: count }); },
      incrementBadge: function(delta){ return request('notifications.incrementBadge', { delta: delta }); },
      clearBadge: function(){ return request('notifications.setBadge', { count: 0 }); }
    },
    tasks: {
      schedule: function(payload){ return request('tasks.schedule', payload || {}); },
      list: function(){ return request('tasks.list'); },
      cancel: function(id){ return request('tasks.cancel', { id: id }); }
    },
    wallet: {
      get: function(){ return request('wallet.get'); },
      pay: function(payload){ return request('wallet.pay', payload || {}); }
    },
    bridge: {
      send: function(payload){ return request('bridge.send', payload || {}); },
      readState: function(payload){ return request('bridge.readState', payload || {}); }
    },
    room: {
      create: function(payload){ return request('room.create', payload || {}); },
      join: function(payload){ return request('room.join', payload || {}); },
      current: function(){ return request('room.current'); },
      send: function(payload){ return request('room.send', { payload: payload }); },
      setState: function(state){ return request('room.setState', { state: state }); },
      getState: function(){ return request('room.getState'); },
      players: function(){ return request('room.players'); },
      kick: function(userId){ return request('room.kick', { userId: userId }); },
      close: function(){ return request('room.close'); },
      leave: function(){ return request('room.leave'); },
      report: function(reason){ return request('room.report', { reason: reason }); }
    },
    cloud: {
      put: function(payload){ return request('cloud.put', payload || {}); },
      get: function(payload){ return request('cloud.get', typeof payload === 'string' ? { id: payload } : (payload || {})); },
      list: function(payload){ return request('cloud.list', payload || {}); },
      update: function(payload){ return request('cloud.update', payload || {}); },
      delete: function(payload){ return request('cloud.delete', typeof payload === 'string' ? { id: payload } : (payload || {})); },
      takeRandom: function(payload){ return request('cloud.takeRandom', payload || {}); },
      report: function(payload){ return request('cloud.report', payload || {}); }
    },
    memory: {
      readCore: function(payload){ return request('memory.readCore', payload || {}); },
      readLongTerm: function(payload){ return request('memory.readLongTerm', payload || {}); },
      readShortTerm: function(payload){ return request('memory.readShortTerm', payload || {}); },
      search: function(payload){ return request('memory.search', payload || {}); },
      add: function(payload){ return request('memory.add', payload || {}); },
      addTimeline: function(payload){ return request('memory.addTimeline', payload || {}); },
      deleteTimeline: function(payload){ return request('memory.deleteTimeline', payload || {}); },
      removeTimeline: function(payload){ return request('memory.deleteTimeline', payload || {}); },
      suggest: function(payload){ return request('memory.suggest', payload || {}); }
    }
  };
  // ── 頂部顏色上報（#51）──
  // 宿主要給 iOS 狀態列一個跟 App 頂部一致的實色，但宿主看不到沙盒 iframe 裡面
  // 的 DOM（srcdoc、opaque origin），iframe 元素本身又只有 CSS 預設白底
  //（.custom-app-runner-frame background #ffffff），所以深色 App（天氣、信箱）
  // 的狀態列會被取樣成白色。由 App 自己讀自己文件頂部的顏色、報給宿主；宿主
  // 寫到 iframe 元素的 background-color 上（並標記 data-top-color-reported），
  // iOS 邊緣取樣（lib/ios-status-bar-edge.ts）就會讀到它。
  // 只處理實色與漸層首色標（天氣／信箱頂部都是實色）；頂部若是圖片則回 null，
  // 宿主維持上一頁的顏色，不會拉白。
  var lastTopColor = null;
  function normalizeTopColor(value){
    var v = String(value || '').trim();
    var hex = v.match(/^#([\da-f]{3,8})$/i);
    if (hex) {
      var h = hex[1];
      if (h.length === 3) h = h.split('').map(function(c){ return c + c; }).join('');
      if (h.length === 6) {
        var r = parseInt(h.slice(0,2), 16), g = parseInt(h.slice(2,4), 16), b = parseInt(h.slice(4,6), 16);
        return 'rgb(' + r + ', ' + g + ', ' + b + ')';
      }
      return null;
    }
    var m = v.match(/^rgba?\(([^)]+)\)$/);
    if (!m) return null;
    var parts = m[1].split(',').map(function(s){ return parseFloat(s); });
    if (parts.length < 3 || parts.some(function(n){ return !isFinite(n); })) return null;
    var a = parts.length >= 4 ? parts[3] : 1;
    if (a === 0) return null;
    // 半透明色：與白色底混合（iframe 元素預設白底），報混合後的實色。
    var r2 = Math.round(parts[0] * a + 255 * (1 - a));
    var g2 = Math.round(parts[1] * a + 255 * (1 - a));
    var b2 = Math.round(parts[2] * a + 255 * (1 - a));
    return 'rgb(' + r2 + ', ' + g2 + ', ' + b2 + ')';
  }
  function readOwnTopColor(){
    if (!document.body) return null;
    var els = [];
    try { els = document.elementsFromPoint(Math.round(window.innerWidth / 2), 1) || []; } catch (e) { els = []; }
    var list = els.length ? els : [document.body, document.documentElement];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (!el || typeof getComputedStyle !== 'function') continue;
      var cs;
      try { cs = getComputedStyle(el); } catch (e) { continue; }
      if (!cs || cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
      var bg = String(cs.backgroundColor || '');
      var m = bg.match(/rgba?\(([^)]+)\)/);
      if (m) {
        var parts = m[1].split(',').map(function(s){ return parseFloat(s); });
        var alpha = parts.length >= 4 ? parts[3] : 1;
        if (alpha !== 0) return normalizeTopColor(bg);
        // 透明底：若有漸層，取首色標；若是圖片，取不到，繼續往下一層。
        var img = String(cs.backgroundImage || '');
        if (img && img.indexOf('gradient(') >= 0) {
          var stop = img.match(/rgba?\([^)]+\)|#[\da-f]{3,8}/i);
          if (stop) return normalizeTopColor(stop[0]);
        }
        continue;
      }
      var img2 = String(cs.backgroundImage || '');
      if (img2 && img2.indexOf('gradient(') >= 0) {
        var stop2 = img2.match(/rgba?\([^)]+\)|#[\da-f]{3,8}/i);
        if (stop2) return normalizeTopColor(stop2[0]);
      }
    }
    return null;
  }
  function reportTopColor(){
    var color = null;
    try { color = readOwnTopColor(); } catch (e) { color = null; }
    if (color && color !== lastTopColor) {
      lastTopColor = color;
      try { parent.postMessage({ source:'ai-phone-custom-app-frame', type:'app.top-color', frameId:frameId, appId:appId, color:color }, '*'); } catch (e) {}
    }
  }
  var topColorTimer = null;
  function scheduleTopColorReport(){
    if (topColorTimer !== null) return;
    topColorTimer = setTimeout(function(){ topColorTimer = null; reportTopColor(); }, 300);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function(){ reportTopColor(); });
  } else {
    reportTopColor();
  }
  window.addEventListener('load', function(){ reportTopColor(); });
  document.addEventListener('visibilitychange', function(){ if (document.visibilityState === 'visible') reportTopColor(); });
  // App 內換主題／換頁可能改變頂色；頂部附近有變動時重報（節流 300ms、只在變色時才發）。
  try {
    var topObserver = new MutationObserver(function(records){
      for (var i = 0; i < records.length; i++) {
        var t = records[i].target;
        if (t === document.documentElement || t === document.body || (t instanceof Element && t.getBoundingClientRect && t.getBoundingClientRect().top <= 1)) {
          scheduleTopColorReport();
          return;
        }
      }
    });
    topObserver.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
  } catch (e) {}
  window.AiPhone = Object.assign({}, window.AiPhone || {}, api);
  window.AiPhoneApp = window.AiPhone;
})();
</script>`;

  const safeBridge = bridge;
  if (/<head[\s>]/i.test(base)) {
    return base.replace(/<head([^>]*)>/i, `<head$1>${safeBridge}`);
  }
  if (/<body[\s>]/i.test(base)) {
    return base.replace(/<body([^>]*)>/i, `<body$1>${safeBridge}`);
  }
  return `${safeBridge}${base}`;
}

function hasPermission(app: InstalledCustomApp, permission: string): boolean {
  return app.permissions.includes(permission as never);
}

function collectionName(value: unknown): string {
  const text = String(value ?? "").trim().replace(/[^\w.-]+/g, "_").slice(0, 80);
  if (!text) throw new Error("collection 不能為空。");
  return text;
}

function recordId(value?: unknown): string {
  const text = String(value ?? "").trim().slice(0, 120);
  return text || `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// ── 媒體庫(media.*)──
// APP 的音訊/圖片以 Blob 存 IndexedDB(複用聊天媒體庫),db 記錄裡只存
// media-store:// 引用。Blob 是磁碟背書的控制代碼,不佔 JS 堆,也不進 kv 的
// 全量記憶體快取——這是大配音庫不再壓崩頁面的根本解法。舊的 dataURL 資料
// 原地不動,繼續按字串使用。
const CUSTOM_APP_MEDIA_REFS_COLLECTION = "__media_refs";
// 單件媒體上限(按 base64 長度計約 25MB),防止單次寫入把宿主程序壓崩
const CUSTOM_APP_MEDIA_MAX_BASE64_LENGTH = 34_000_000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("媒體讀取失敗"));
    reader.readAsDataURL(blob);
  });
}

// ── 宿主代播(voice.play)──
// APP 沙盒 iframe 裡的 <audio> 會讓 iOS 鎖屏媒體卡片綁到 about:srcdoc(點了
// 就把 PWA 導航到空白頁);而 Web Audio 又會被 iOS 靜音撥鍵掐掉輸出。所以
// 播放必須由宿主頁面持有的 <audio> 元素來做:卡片綁到站點本身,點選無害,
// 靜音撥鍵也不影響媒體元素。
type FrameAudioChannel = { el: HTMLAudioElement; settle: (() => void) | null; objectUrl: string | null };

const FRAME_AUDIO_UNLOCK_WAV = "data:audio/wav;base64,UklGRjQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YRAAAACAgICAgICAgICAgICAgICA";

function normalizeFrameAudioChannelName(value: unknown): string {
  return String(value ?? "voice") === "ambience" ? "ambience" : "voice";
}

function cleanupFrameAudioChannel(entry: FrameAudioChannel): void {
  const el = entry.el;
  el.onended = null;
  el.onerror = null;
  el.loop = false;
  // 清掉 src 讓 iOS 撤下鎖屏媒體卡片
  try { el.pause(); el.removeAttribute("src"); el.load(); } catch { /* ignore */ }
  if (entry.objectUrl) {
    try { URL.revokeObjectURL(entry.objectUrl); } catch { /* ignore */ }
    entry.objectUrl = null;
  }
}

// iOS 的播放解鎖按元素記賬:在使用者手勢窗口裡讓元素靜音播一次,之後
// 程式化 play() 才不會被自動播放策略攔截。
function unlockFrameAudioEl(el: HTMLAudioElement): void {
  if (el.dataset.unlocked === "1") return;
  try {
    el.muted = true;
    el.src = FRAME_AUDIO_UNLOCK_WAV;
    const p = el.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        try { el.pause(); el.removeAttribute("src"); el.load(); } catch { /* ignore */ }
        el.muted = false;
        el.dataset.unlocked = "1";
      }).catch(() => { el.muted = false; });
    } else {
      el.muted = false;
      el.dataset.unlocked = "1";
    }
  } catch { /* 解鎖失敗不阻斷,播放時 APP 側還有回落 */ }
}

function ensureCharacterSession(characterId: string) {
  const contacts = loadChatContacts();
  if (!contacts.some(contact => contact.characterId === characterId)) {
    addChatContact(characterId);
  }
  return createOrGetSession(characterId);
}

function bridgeActionNeedsChatStorage(action: string): boolean {
  return action === "characters.state.read"
    || action === "characters.state.write"
    || action === "ai.generate"
    || action === "memory.readShortTerm"
    || action === "chat.readHistory"
    || action === "chat.sendMessage"
    || action === "chat.history"
    || action === "chat.writeHistory"
    || action === "chat.pushHistory"
    || action === "chat.sendCard"
    || action === "chat.updateCard"
    || action === "chat.openConversation"
    || action === "chat.requestReply"
    || action === "chat.setContactState";
}

function bridgeActionNeedsSettingsStorage(action: string): boolean {
  return action === "ai.generate"
    || action.startsWith("world.");
}

function bridgeActionNeedsKvStorage(action: string): boolean {
  return action.startsWith("db.")
    || action.startsWith("bridge.")
    || action.startsWith("notifications.")
    || action.startsWith("tasks.")
    || action.startsWith("wallet.")
    || action.startsWith("memory.")
    || action.startsWith("calendar.")
    || action.startsWith("world.")
    || action.startsWith("voice.")
    || action.startsWith("ai.")
    || action === "user.getProfile"
    || action === "user.getPersona"
    || action === "user.getPreferences"
    || action === "chat.sendMessage"
    || action === "chat.history"
    || action === "chat.writeHistory"
    || action === "chat.pushHistory"
    || action === "chat.sendCard"
    || action === "chat.updateCard"
    || action === "chat.requestReply"
    || action === "chat.setContactState";
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}

async function pickCustomAppMedia(record: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    // iOS「檔案」App 對寬泛的 audio/* / video/* 常把具體檔案灰掉,補上常見副檔名兜底
    let accept = typeof record.accept === "string" ? record.accept : "";
    if (accept === "audio/*") accept = "audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac,.opus";
    else if (accept === "video/*") accept = "video/*,.mp4,.mov,.m4v,.webm";
    input.accept = accept;
    input.multiple = record.multiple === true;
    input.style.position = "fixed";
    input.style.left = "-9999px";
    input.style.top = "-9999px";
    document.body.appendChild(input);
    const cleanup = () => {
      input.remove();
      window.removeEventListener("focus", handleFocus);
    };
    const handleFocus = () => {
      window.setTimeout(() => {
        if (!input.files || input.files.length === 0) {
          cleanup();
          resolve({ canceled: true, files: [] });
        }
      }, 600);
    };
    input.onchange = async () => {
      try {
        const files = Array.from(input.files ?? []);
        const limit = Math.max(1, Math.min(20, Number(record.limit ?? files.length) || files.length || 1));
        const picked = await Promise.all(files.slice(0, limit).map(async file => ({
          name: file.name,
          type: file.type,
          size: file.size,
          dataUrl: await fileToDataUrl(file),
        })));
        cleanup();
        resolve({ canceled: false, files: picked, file: picked[0] ?? null });
      } catch (error) {
        cleanup();
        reject(error);
      }
    };
    window.addEventListener("focus", handleFocus);
    input.click();
  });
}

function serializeBridgeChatMessage(message: ChatMessage): Record<string, unknown> {
  return {
    id: message.id,
    sessionId: message.sessionId,
    role: message.role,
    content: String(message.content ?? "").slice(0, 4000),
    createdAt: message.createdAt,
    status: message.status,
    senderName: message.senderName,
    mediaType: message.mediaType,
    mediaData: message.mediaData && typeof message.mediaData === "object" ? message.mediaData : undefined,
    isRetracted: message.isRetracted === true,
  };
}

function getCustomAppDeclaredEventNames(app: InstalledCustomApp): Set<string> {
  const canonical = app.manifest.extensions?.events ?? [];
  const legacy = app.manifest.events ?? [];
  const events = canonical.length > 0 ? canonical : legacy;
  return new Set(events.map(item => String(item.event ?? "").trim()).filter(Boolean));
}

function getCustomAppDeclaredToolKeys(app: InstalledCustomApp): Set<string> {
  const canonical = app.manifest.extensions?.tools ?? [];
  const legacy = app.manifest.extensions?.chat?.tools ?? app.manifest.chatExtensions?.tools ?? [];
  const tools = canonical.length > 0 ? canonical : legacy;
  const keys = new Set<string>();
  for (const tool of tools) {
    for (const value of [tool.id, tool.name, tool.handler, tool.entry]) {
      const key = String(value ?? "").trim();
      if (key) keys.add(key);
    }
  }
  return keys;
}

function buildLaunchEventPayload(app: InstalledCustomApp, launchContext?: Record<string, unknown> | null): Record<string, unknown> {
  return {
    appId: app.id,
    appName: app.name,
    launchContext: launchContext ?? null,
    launchedAt: new Date().toISOString(),
  };
}

function toolInvocationKeys(payload: CustomAppToolExecutorPayload): string[] {
  return Array.from(new Set([
    payload.tool.handler,
    payload.tool.entry,
    payload.tool.id,
    payload.tool.name,
  ].map(value => String(value ?? "").trim()).filter(Boolean)));
}

function serializeToolContext(context: CustomAppToolExecutorPayload["context"]): Record<string, unknown> {
  if (!context) return {};
  return {
    appId: context.appId,
    sessionId: context.sessionId,
    characterId: context.characterId,
    sourceEngine: context.sourceEngine,
  };
}

export function CustomAppRunner({
  app,
  onClose,
  onNotice,
  launchContext,
  embedded = false,
  backgroundEvent,
  onBackgroundEventComplete,
  backgroundTool,
  onBackgroundToolComplete,
}: CustomAppRunnerProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const subscribedEventsRef = useRef<Set<string>>(new Set());
  const geoWatchIdRef = useRef<number | null>(null);
  const backgroundEventSentRef = useRef(false);
  const backgroundEventCompletedRef = useRef(false);
  const backgroundToolSentRef = useRef(false);
  const backgroundToolCompletedRef = useRef(false);
  const pendingToolInvocationsRef = useRef<Map<string, {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
  }>>(new Map());
  const registeredToolHandlersRef = useRef<Set<string>>(new Set());
  const frameAudioChannelsRef = useRef<Map<string, FrameAudioChannel>>(new Map());
  const frameObjectUrlsRef = useRef<Set<string>>(new Set());
  const onlineRoomRef = useRef<OnlineRoomConnection | null>(null);

  // 聯機房間隨 APP 生命週期走：關 APP 即退房（房主退房 = 關房）
  useEffect(() => () => {
    onlineRoomRef.current?.leave();
    onlineRoomRef.current = null;
  }, []);
  const [frameId] = useState(() => `custom_app_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const [bridgeReady, setBridgeReady] = useState(false);
  // 應用首屏什麼都沒畫出來時由 iframe 上報（見注入腳本里的 app.blank）
  const [frameFailure, setFrameFailure] = useState<CustomAppFailureDetail | null>(null);
  const isBackgroundRunner = Boolean(backgroundEvent || backgroundTool);
  const effectiveEmbedded = embedded || isBackgroundRunner;
  const srcDoc = useMemo(() => createCustomAppSrcDoc(app, frameId, launchContext, effectiveEmbedded), [app, frameId, launchContext, effectiveEmbedded]);
  const syncHostedSafeArea = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame) return;
    // 實測膠囊按鈕（選單/關閉）幾何：top 取其下沿（整體讓位的保守值），
    // bar* 取整行位置和右側水平佔位（供想與膠囊同排擺按鈕的應用貼行對齊）。
    // 元素不在（如嵌入模式）時退回 getPwaHostedSafeArea 的估算值。
    // 下沿之後只留 4px：這段間隙與膠囊自身的 top 偏移是同一處留白的兩半，
    // 各留 8px 會疊成一整條，存量 APP（都吃 safe-top）的頂欄被整體推下去。
    let measured;
    const capsule = frame.parentElement?.querySelector(".custom-app-runner-capsule");
    if (capsule) {
      const capsuleRect = capsule.getBoundingClientRect();
      const frameRect = frame.getBoundingClientRect();
      if (capsuleRect.height > 0) {
        measured = {
          topPx: capsuleRect.bottom - frameRect.top + 4,
          barTopPx: capsuleRect.top - frameRect.top,
          barHeightPx: capsuleRect.height,
          barClearRightPx: frameRect.right - capsuleRect.left + 8,
        };
      }
    }
    frame.contentWindow?.postMessage({
      source: "ai-phone-custom-app-host",
      type: "layout.safe-area",
      frameId,
      safeArea: getPwaHostedSafeArea("custom-app", effectiveEmbedded, measured),
    }, "*");
  }, [effectiveEmbedded, frameId]);
  const declaredEvents = useMemo(() => getCustomAppDeclaredEventNames(app), [app]);
  const declaredToolKeys = useMemo(() => getCustomAppDeclaredToolKeys(app), [app]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [menuActionError, setMenuActionError] = useState("");
  const launchSource = launchContext && typeof launchContext === "object" ? String(launchContext.source ?? "") : "";
  const closeLabel = launchSource === "chat_plus_action" || launchSource === "chat_card" || launchSource === "chat_directive"
    ? "返回聊天室"
    : "返回桌面";

  useEffect(() => {
    window.addEventListener(PWA_DISPLAY_MODE_CHANGED_EVENT, syncHostedSafeArea);
    document.addEventListener("fullscreenchange", syncHostedSafeArea);
    window.addEventListener("pageshow", syncHostedSafeArea);
    return () => {
      window.removeEventListener(PWA_DISPLAY_MODE_CHANGED_EVENT, syncHostedSafeArea);
      document.removeEventListener("fullscreenchange", syncHostedSafeArea);
      window.removeEventListener("pageshow", syncHostedSafeArea);
    };
  }, [syncHostedSafeArea]);

  const getFrameAudioChannel = useCallback((name: string): FrameAudioChannel => {
    let entry = frameAudioChannelsRef.current.get(name);
    if (!entry) {
      const el = new Audio();
      el.setAttribute("playsinline", "");
      entry = { el, settle: null, objectUrl: null };
      frameAudioChannelsRef.current.set(name, entry);
    }
    return entry;
  }, []);

  // 掛載發生在"開啟 APP"那次點選的任務內(useLayoutEffect 同步執行),趁手勢
  // 視窗把代播元素解鎖;之後宿主層的任何觸控(如返回膠囊)也會補解鎖。
  useLayoutEffect(() => {
    const unlockAll = () => {
      unlockFrameAudioEl(getFrameAudioChannel("voice").el);
      unlockFrameAudioEl(getFrameAudioChannel("ambience").el);
    };
    unlockAll();
    window.addEventListener("pointerdown", unlockAll, { passive: true });
    window.addEventListener("touchend", unlockAll, { passive: true });
    const channels = frameAudioChannelsRef.current;
    const objectUrls = frameObjectUrlsRef.current;
    return () => {
      window.removeEventListener("pointerdown", unlockAll);
      window.removeEventListener("touchend", unlockAll);
      for (const entry of channels.values()) {
        const settle = entry.settle;
        entry.settle = null;
        cleanupFrameAudioChannel(entry);
        settle?.();
      }
      channels.clear();
      for (const url of objectUrls) {
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
      }
      objectUrls.clear();
    };
  }, [getFrameAudioChannel]);

  const handleUninstall = useCallback(async (deleteData: boolean) => {
    const removal = await removeCustomAppRegistrationsAsync(app.id, { deleteResources: deleteData });
    const removalText = formatCustomAppRegistrationRemovalSummary(removal);
    await uninstallCustomAppAsync(app.id, { deleteData });
    const base = deleteData ? `已解除安裝「${app.name}」並刪除資料` : `已解除安裝「${app.name}」`;
    onNotice?.(removalText ? `${base}，${removalText}` : base);
    onClose();
  }, [app, onNotice, onClose]);

  const updateCurrentApp = useCallback(async () => {
    if (updating) return;
    setUpdating(true);
    setMenuActionError("");
    try {
      const result = await updateInstalledCustomAppFromMarket(app);
      setMenuOpen(false);
      onNotice?.(result.previousVersion === result.installed.version
        ? `已同步「${result.installed.name}」`
        : `已更新「${result.installed.name}」到 v${result.installed.version}`);
    } catch (err) {
      setMenuActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpdating(false);
    }
  }, [app, onNotice, updating]);

  const postResponse = useCallback((requestId: string, ok: boolean, result?: BridgeResult, error?: string) => {
    iframeRef.current?.contentWindow?.postMessage({
      source: "ai-phone-custom-app-host",
      type: "response",
      frameId,
      requestId,
      ok,
      result,
      error,
    }, "*");
  }, [frameId]);

  const completeBackgroundEvent = useCallback((result: { ok: boolean; reason: string; errors?: string[] }) => {
    if (!backgroundEvent || backgroundEventCompletedRef.current) return;
    backgroundEventCompletedRef.current = true;
    onBackgroundEventComplete?.(backgroundEvent.runId, result);
  }, [backgroundEvent, onBackgroundEventComplete]);

  const completeBackgroundTool = useCallback((result: { ok: boolean; reason: string; result?: unknown; error?: string }) => {
    if (!backgroundTool || backgroundToolCompletedRef.current) return;
    backgroundToolCompletedRef.current = true;
    onBackgroundToolComplete?.(backgroundTool.runId, result);
  }, [backgroundTool, onBackgroundToolComplete]);

  const postBackgroundEventIfReady = useCallback(() => {
    if (!backgroundEvent || backgroundEventSentRef.current) return;
    if (!subscribedEventsRef.current.has(backgroundEvent.eventName) && !subscribedEventsRef.current.has("*")) return;
    backgroundEventSentRef.current = true;
    iframeRef.current?.contentWindow?.postMessage({
      source: "ai-phone-custom-app-host",
      type: "event",
      frameId,
      event: backgroundEvent.eventName,
      payload: backgroundEvent.payload,
      backgroundRunId: backgroundEvent.runId,
    }, "*");
  }, [backgroundEvent, frameId]);

  // APP 關閉/解除安裝執行器時停掉定位監聽，避免後臺白耗電
  useEffect(() => () => {
    if (geoWatchIdRef.current != null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
    }
    geoWatchIdRef.current = null;
  }, []);

  const postHostEvent = useCallback((eventName: string, payload: Record<string, unknown>) => {
    if (!subscribedEventsRef.current.has(eventName) && !subscribedEventsRef.current.has("*")) return;
    iframeRef.current?.contentWindow?.postMessage({
      source: "ai-phone-custom-app-host",
      type: "event",
      frameId,
      event: eventName,
      payload,
    }, "*");
  }, [frameId]);

  const invokeOpenAppTool = useCallback((payload: CustomAppToolExecutorPayload) => (
    new Promise<unknown>((resolve, reject) => {
      const toolRequestId = `${frameId}_tool_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      pendingToolInvocationsRef.current.set(toolRequestId, { resolve, reject });
      iframeRef.current?.contentWindow?.postMessage({
        source: "ai-phone-custom-app-host",
        type: "tool.invoke",
        frameId,
        toolRequestId,
        toolId: payload.tool.id,
        toolName: payload.tool.name,
        handler: payload.tool.handler || payload.tool.entry || payload.tool.id,
        args: payload.args,
        context: serializeToolContext(payload.context),
      }, "*");
    })
  ), [frameId]);

  const postBackgroundToolIfReady = useCallback(() => {
    if (!backgroundTool || backgroundToolSentRef.current) return;
    const keys = toolInvocationKeys(backgroundTool.payload);
    if (!keys.some(key => registeredToolHandlersRef.current.has(key))) return;
    backgroundToolSentRef.current = true;
    void invokeOpenAppTool(backgroundTool.payload)
      .then(result => completeBackgroundTool({ ok: true, reason: "completed", result }))
      .catch(err => completeBackgroundTool({
        ok: false,
        reason: "failed",
        error: err instanceof Error ? err.message : String(err),
      }));
  }, [backgroundTool, completeBackgroundTool, invokeOpenAppTool]);

  const requirePermission = useCallback((permission: string) => {
    if (!hasPermission(app, permission)) {
      throw new Error(`應用未宣告權限：${permission}`);
    }
  }, [app]);

  const requireAnyPermission = useCallback((permissions: string[]) => {
    if (permissions.some(permission => hasPermission(app, permission))) return;
    throw new Error(`應用未宣告權限：${permissions.join(" 或 ")}`);
  }, [app]);

  const handleBridgeRequest = useCallback(async (action: string, payload: unknown): Promise<BridgeResult> => {
    const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const launchRecord = launchContext && typeof launchContext === "object" ? launchContext : {};
    const backgroundRecord = launchRecord.origin === "custom_app_background" && !record.origin
      ? { ...record, origin: "custom_app_background" }
      : record;
    if (bridgeActionNeedsKvStorage(action)) {
      await hydrateKvDb();
    }
    if (bridgeActionNeedsSettingsStorage(action)) {
      await ensureSettingsStorageHydrated();
    }
    if (bridgeActionNeedsChatStorage(action)) {
      await hydrateChatStorage();
    }

    if (action === "app.getManifest") return app.manifest;
    if (action === "app.getCapabilities") {
      return {
        sdkVersion: app.manifest.sdkVersion || "1.0",
        permissions: app.permissions,
        resources: app.manifest.resources ?? {},
        extensions: app.manifest.extensions ?? {},
        promptProfiles: app.manifest.extensions?.prompt?.profiles ?? app.manifest.promptProfiles ?? [],
        events: app.manifest.extensions?.events ?? app.manifest.events ?? [],
        network: app.manifest.network ?? {},
        sdk: {
          app: ["getManifest", "getCapabilities", "getLaunchContext", "getAssetUrl", "close"],
          ai: ["generate", "chat", "embed", "classify"],
          user: ["getProfile", "getPersona", "getPreferences"],
          network: ["fetch"],
          voice: ["readProfiles", "tts", "stt", "record", "stopRecord", "clone", "play", "stopPlayback", "pausePlayback", "resumePlayback"],
          calendar: ["read", "list", "write", "create", "update", "delete", "replaceWeek"],
          world: ["read", "list", "get", "write", "create", "update", "delete", "activate"],
          media: ["pick", "save", "put", "get", "revoke", "delete"],
          characters: ["list", "get", "readState", "writeState", "readRelations"],
          chat: ["getCurrentSession", "readHistory", "sendMessage", "sendCard", "updateCard", "writeHistory", "requestReply", "openConversation", "setContactState"],
          memory: ["readCore", "readLongTerm", "readShortTerm", "search", "add", "addTimeline", "deleteTimeline", "removeTimeline", "suggest"],
          notifications: ["create", "list", "markRead", "markAllRead", "getBadge", "setBadge", "incrementBadge", "clearBadge"],
          tasks: ["schedule", "list", "cancel"],
          wallet: ["get", "pay"],
          bridge: ["send", "readState"],
          geo: ["get", "watch", "clearWatch"],
        },
      };
    }
    if (action === "app.close") {
      onClose();
      return true;
    }
    if (action === "app.getAssetUrl") {
      const path = normalizeAssetRef(String(record.path ?? ""));
      return app.assets[path]?.dataUrl ?? "";
    }

    if (action === "events.subscribe") {
      const eventName = String(record.event ?? record.name ?? "").trim();
      if (!eventName) throw new Error("events.subscribe 缺少 event。");
      if (!declaredEvents.has(eventName) && !declaredEvents.has("*")) {
        throw new Error(`manifest.extensions.events 未宣告事件：${eventName}`);
      }
      if (eventName === "chat.message.created") requireAnyPermission(["chat.read", "chat.read.background"]);
      subscribedEventsRef.current.add(eventName);
      if (eventName === "app.launched") {
        window.setTimeout(() => postHostEvent("app.launched", buildLaunchEventPayload(app, launchContext)), 0);
      }
      if (backgroundEvent && (eventName === backgroundEvent.eventName || eventName === "*")) {
        window.setTimeout(postBackgroundEventIfReady, 0);
      }
      return { ok: true, event: eventName };
    }

    if (action === "events.unsubscribe") {
      const eventName = String(record.event ?? record.name ?? "").trim();
      if (!eventName) return true;
      subscribedEventsRef.current.delete(eventName);
      return true;
    }

    if (action === "tools.registerHandler") {
      requirePermission("chat.tools");
      const toolKey = String(record.name ?? record.id ?? record.tool ?? "").trim();
      if (!toolKey) throw new Error("tools.registerHandler 缺少工具名。");
      if (declaredToolKeys.size > 0 && !declaredToolKeys.has(toolKey)) {
        throw new Error(`manifest.extensions.tools 未宣告工具 handler：${toolKey}`);
      }
      registeredToolHandlersRef.current.add(toolKey);
      if (backgroundTool) window.setTimeout(postBackgroundToolIfReady, 0);
      return { ok: true, name: toolKey };
    }

    if (action === "tools.unregisterHandler") {
      const toolKey = String(record.name ?? record.id ?? record.tool ?? "").trim();
      if (toolKey) registeredToolHandlersRef.current.delete(toolKey);
      return true;
    }

    if (action === "tools.list") {
      requirePermission("chat.tools");
      const { getEnabledTools } = await import("@/lib/tool-storage");
      return getEnabledTools(`custom_app:${app.id}`).map(tool => ({
        name: tool.name,
        description: tool.description,
        source: tool.source,
        sourceId: tool.sourceId,
        parameterSchema: tool.parameterSchema,
      }));
    }

    if (action === "tools.invoke") {
      requirePermission("chat.tools");
      const name = String(record.name ?? record.tool ?? "").trim();
      if (!name) throw new Error("tools.invoke 缺少工具名。");
      const args = record.args && typeof record.args === "object" && !Array.isArray(record.args)
        ? record.args as Record<string, unknown>
        : {};
      const rawContext = record.context && typeof record.context === "object" && !Array.isArray(record.context)
        ? record.context as Record<string, unknown>
        : {};
      const launch = launchContext && typeof launchContext === "object" ? launchContext : {};
      const characterId = String(rawContext.characterId ?? record.characterId ?? launch.characterId ?? "").trim() || undefined;
      const sessionId = String(rawContext.sessionId ?? record.sessionId ?? launch.sessionId ?? "").trim() || undefined;
      const { executeToolCalls } = await import("@/lib/tool-executor");
      const [result] = await executeToolCalls([{ name, args }], {
        appId: `custom_app:${app.id}`,
        sessionId,
        characterId,
        sourceEngine: "custom_app",
      });
      return result ?? { name, success: false, error: "工具沒有返回結果。" };
    }

    if (action.startsWith("room.") || action.startsWith("cloud.")) {
      requirePermission("online.play");
      const namespace = `custom_app:${app.id}`;

      if (action.startsWith("cloud.")) {
        const cloudAction = action.slice("cloud.".length);
        if (cloudAction === "report") {
          const reportId = String(record.id ?? "").trim();
          if (!reportId) throw new Error("cloud.report 缺少 id。");
          await submitContentReport({
            contentType: "online_doc",
            contentId: reportId,
            reason: String(record.reason ?? "").slice(0, 500),
          });
          return true;
        }
        if (!["put", "get", "list", "update", "delete", "takeRandom"].includes(cloudAction)) {
          throw new Error(`未知雲端動作：${action}`);
        }
        const response = await onlineCloudApi({
          action: cloudAction,
          namespace,
          collection: record.collection,
          id: record.id,
          data: record.data,
          sortKey: record.sortKey,
          limit: record.limit,
          mine: record.mine,
          orderBy: record.orderBy,
        });
        if (cloudAction === "list") return response.docs;
        if (cloudAction === "delete") return { deleted: response.deleted === true };
        return response.doc ?? null;
      }

      const publicRoomInfo = (connection: OnlineRoomConnection) => ({
        id: connection.info.id,
        code: connection.info.code,
        title: connection.info.title,
        maxPlayers: connection.info.maxPlayers,
        meta: connection.info.meta,
        hostUserId: connection.info.hostUserId,
        hostName: connection.info.hostName,
        isHost: connection.info.isHost,
        selfUserId: connection.selfUserId,
        selfName: connection.selfName,
        players: connection.players(),
      });
      const current = onlineRoomRef.current && !onlineRoomRef.current.isClosed ? onlineRoomRef.current : null;

      if (action === "room.create" || action === "room.join") {
        if (current) {
          current.leave();
          onlineRoomRef.current = null;
        }
        const events = {
          onMessage: (message: { from: { userId: string; name: string }; payload: unknown; sentAt: number }) => {
            postHostEvent("room.message", { from: message.from, payload: message.payload, sentAt: message.sentAt });
          },
          onPlayers: (players: unknown[]) => postHostEvent("room.players", { players }),
          onState: (state: Record<string, unknown>) => postHostEvent("room.state", { state }),
          onClosed: (reason: string) => {
            onlineRoomRef.current = null;
            postHostEvent("room.closed", { reason });
          },
        };
        const connection = action === "room.create"
          ? await OnlineRoomConnection.create({
            namespace,
            title: typeof record.title === "string" ? record.title : "",
            maxPlayers: Number(record.maxPlayers ?? 8) || 8,
            meta: record.meta && typeof record.meta === "object" && !Array.isArray(record.meta)
              ? record.meta as Record<string, unknown>
              : {},
          }, events)
          : await OnlineRoomConnection.join({ namespace, code: String(record.code ?? "") }, events);
        onlineRoomRef.current = connection;
        return publicRoomInfo(connection);
      }

      if (action === "room.current") {
        return current ? { ...publicRoomInfo(current), state: current.state() } : null;
      }
      if (action === "room.leave") {
        if (current) {
          current.leave();
          onlineRoomRef.current = null;
        }
        return true;
      }
      if (!current) throw new Error("目前沒有已連線的聯機房間，請先 room.create 或 room.join。");
      if (action === "room.report") {
        await submitContentReport({
          contentType: "online_room",
          contentId: current.info.id,
          reason: String(record.reason ?? "").slice(0, 500),
        });
        return true;
      }
      if (action === "room.send") {
        await current.send(record.payload ?? record.data ?? record.message ?? null);
        return true;
      }
      if (action === "room.setState") {
        const state = record.state ?? record.data;
        if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error("room.setState 需要物件 state。");
        await current.setState(state as Record<string, unknown>);
        return true;
      }
      if (action === "room.getState") return current.state();
      if (action === "room.players") return current.players();
      if (action === "room.kick") {
        await current.kick(String(record.userId ?? ""));
        return true;
      }
      if (action === "room.close") {
        await current.close();
        onlineRoomRef.current = null;
        return true;
      }
      throw new Error(`未知聯機動作：${action}`);
    }

    if (action.startsWith("db.")) {
      if (action === "db.list" || action === "db.get") requirePermission("app.data.read");
      else requirePermission("app.data.write");
      const collection = collectionName(record.collection);
      const rows = readCustomAppCollection(app.id, collection);
      if (action === "db.create") {
        const row = {
          ...(record.data && typeof record.data === "object" ? record.data as Record<string, unknown> : {}),
          id: recordId((record.data as Record<string, unknown> | undefined)?.id),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        writeCustomAppCollection(app.id, collection, [row, ...rows]);
        return row;
      }
      if (action === "db.update") {
        const id = recordId(record.id);
        const patch = record.patch && typeof record.patch === "object" ? record.patch as Record<string, unknown> : {};
        let updated: Record<string, unknown> | null = null;
        writeCustomAppCollection(app.id, collection, rows.map(row => {
          if (String(row.id) !== id) return row;
          updated = { ...row, ...patch, id, updatedAt: new Date().toISOString() };
          return updated;
        }));
        return updated;
      }
      if (action === "db.get") {
        const id = recordId(record.id);
        return rows.find(row => String(row.id) === id) ?? null;
      }
      if (action === "db.list") {
        const limit = Math.max(1, Math.min(500, Number((record.query as Record<string, unknown> | undefined)?.limit ?? 100) || 100));
        return rows.slice(0, limit);
      }
      if (action === "db.delete") {
        const id = recordId(record.id);
        writeCustomAppCollection(app.id, collection, rows.filter(row => String(row.id) !== id));
        return true;
      }
    }

    if (action === "user.getProfile") {
      requirePermission("user.profile.read");
      return readCustomAppUserProfile(app, record);
    }
    if (action === "user.getPersona") {
      requirePermission("user.persona.read");
      return readCustomAppUserPersona(app, record);
    }
    if (action === "user.getPreferences") {
      requirePermission("user.preferences.read");
      return readCustomAppUserPreferences(app, record);
    }
    if (action === "network.fetch") {
      requirePermission("network.fetch");
      return fetchCustomAppNetwork(app, record);
    }

    if (action === "voice.play") {
      requirePermission("voice.tts");
      const channel = normalizeFrameAudioChannelName(record.channel);
      const rawSrc = String(record.dataUrl ?? record.src ?? record.ref ?? "");
      let src = rawSrc;
      let mediaObjectUrl: string | null = null;
      if (isMediaStoreRef(rawSrc)) {
        // 媒體庫引用:宿主直接讀 Blob 轉 objectURL,音訊資料不過橋
        const media = await loadMediaBlob(rawSrc);
        if (!media) throw new Error("voice.play 找不到對應媒體,可能已被刪除。");
        mediaObjectUrl = URL.createObjectURL(media.blob);
        src = mediaObjectUrl;
      } else if (!src.startsWith("data:audio/") && !src.startsWith("blob:")) {
        throw new Error("voice.play 需要音訊 dataUrl 或 media-store:// 引用。");
      }
      const entry = getFrameAudioChannel(channel);
      const prevSettle = entry.settle;
      entry.settle = null;
      cleanupFrameAudioChannel(entry);
      prevSettle?.();
      const el = entry.el;
      entry.objectUrl = mediaObjectUrl;
      el.loop = record.loop === true;
      const volume = Number(record.volume);
      el.volume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
      el.src = src;
      if (el.loop) {
        try { await el.play(); } catch (err) {
          cleanupFrameAudioChannel(entry);
          throw new Error(`宿主音訊播放被攔截:${err instanceof Error ? err.message : String(err)}`);
        }
        return { ok: true, loop: true };
      }
      return await new Promise((resolve, reject) => {
        let settled = false;
        const settle = () => {
          if (settled) return;
          settled = true;
          if (entry.settle === settle) entry.settle = null;
          cleanupFrameAudioChannel(entry);
          resolve({ ok: true });
        };
        const fail = (message: string) => {
          if (settled) return;
          settled = true;
          if (entry.settle === settle) entry.settle = null;
          cleanupFrameAudioChannel(entry);
          reject(new Error(message));
        };
        entry.settle = settle;
        el.onended = settle;
        el.onerror = () => fail("宿主音訊解碼或播放失敗");
        const p = el.play();
        if (p && typeof p.catch === "function") {
          p.catch(err => fail(`宿主音訊播放被攔截:${err instanceof Error ? err.message : String(err)}`));
        }
      });
    }
    if (action === "media.put") {
      requirePermission("app.data.write");
      const dataUrl = String(record.dataUrl ?? "");
      let base64 = String(record.base64 ?? "");
      let declaredMime = String(record.mime ?? "").trim() || undefined;
      if (dataUrl.startsWith("data:")) {
        const comma = dataUrl.indexOf(",");
        if (comma < 0) throw new Error("media.put 的 dataUrl 格式不合法。");
        declaredMime = declaredMime || dataUrl.slice(5, comma).split(";")[0] || undefined;
        base64 = dataUrl.slice(comma + 1);
      }
      if (!base64) throw new Error("media.put 需要 dataUrl 或 base64。");
      if (base64.length > CUSTOM_APP_MEDIA_MAX_BASE64_LENGTH) {
        throw new Error("media.put 單個媒體不能超過 25MB。");
      }
      const stored = await storeMediaBase64(base64, declaredMime);
      const refRows = readCustomAppCollection(app.id, CUSTOM_APP_MEDIA_REFS_COLLECTION);
      writeCustomAppCollection(app.id, CUSTOM_APP_MEDIA_REFS_COLLECTION, [
        { id: stored.ref, mime: stored.mime, category: stored.category, createdAt: new Date().toISOString() },
        ...refRows,
      ]);
      return { ref: stored.ref, mime: stored.mime, category: stored.category };
    }
    if (action === "media.get") {
      requirePermission("app.data.read");
      const ref = String(record.ref ?? record.id ?? "");
      if (!isMediaStoreRef(ref)) throw new Error("media.get 需要 media-store:// 引用。");
      const refRows = readCustomAppCollection(app.id, CUSTOM_APP_MEDIA_REFS_COLLECTION);
      if (!refRows.some(row => String(row.id) === ref)) {
        throw new Error("media.get 只能讀取本 APP 存入的媒體。");
      }
      const media = await loadMediaBlob(ref);
      if (!media) return null;
      // 一律返回 dataURL:宿主建立的 blob objectURL 在沙盒 iframe(空源)裡
      // 會被同源規則拒載,APP 根本用不了。音訊播放走 voice.play(宿主自播)
      // 不經過這裡,所以大檔案駐留記憶體的問題只剩"正在顯示的圖片",可接受。
      return { ref, mime: media.mimeType, dataUrl: await blobToDataUrl(media.blob) };
    }
    if (action === "media.revoke") {
      requirePermission("app.data.read");
      const url = String(record.url ?? record.objectUrl ?? "");
      if (frameObjectUrlsRef.current.has(url)) {
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        frameObjectUrlsRef.current.delete(url);
      }
      return { ok: true };
    }
    if (action === "media.delete") {
      requirePermission("app.data.write");
      const ref = String(record.ref ?? record.id ?? "");
      if (!isMediaStoreRef(ref)) return { ok: true };
      const refRows = readCustomAppCollection(app.id, CUSTOM_APP_MEDIA_REFS_COLLECTION);
      if (refRows.some(row => String(row.id) === ref)) {
        writeCustomAppCollection(app.id, CUSTOM_APP_MEDIA_REFS_COLLECTION, refRows.filter(row => String(row.id) !== ref));
        await deleteMediaRef(ref);
      }
      return { ok: true };
    }
    if (action === "voice.stopPlayback") {
      requirePermission("voice.tts");
      const entry = frameAudioChannelsRef.current.get(normalizeFrameAudioChannelName(record.channel));
      if (entry) {
        const settle = entry.settle;
        entry.settle = null;
        cleanupFrameAudioChannel(entry);
        settle?.();
      }
      return { ok: true };
    }
    if (action === "voice.pausePlayback") {
      requirePermission("voice.tts");
      const entry = frameAudioChannelsRef.current.get(normalizeFrameAudioChannelName(record.channel));
      if (entry) { try { entry.el.pause(); } catch { /* ignore */ } }
      return { ok: true };
    }
    if (action === "voice.resumePlayback") {
      requirePermission("voice.tts");
      const entry = frameAudioChannelsRef.current.get(normalizeFrameAudioChannelName(record.channel));
      if (entry && entry.el.src) { void entry.el.play().catch(() => { /* ignore */ }); }
      return { ok: true };
    }

    if (action === "voice.readProfiles") {
      requirePermission("voice.readProfiles");
      return readCustomAppVoiceProfiles(app, record);
    }
    if (action === "voice.tts") {
      requirePermission("voice.tts");
      return synthesizeCustomAppSpeech(app, record);
    }
    if (action === "voice.stt") {
      requirePermission("voice.stt");
      return recognizeCustomAppSpeech(app, record);
    }
    // 錄一段麥克風音訊回傳給 APP。沿用 voice.stt 許可權:兩者都是「聽麥克風」,
    // 裝應用時那一條授權說明已經覆蓋了麥克風採集。
    if (action === "voice.record") {
      requirePermission("voice.stt");
      return recordCustomAppSpeech(record);
    }
    if (action === "voice.stopRecord") {
      requirePermission("voice.stt");
      return stopCustomAppRecording();
    }
    if (action === "voice.clone") {
      requirePermission("voice.clone");
      return cloneCustomAppVoice(app, record);
    }

    if (action === "calendar.read") {
      requirePermission("calendar.read");
      return readCustomAppCalendar(record);
    }
    if (action === "calendar.write") {
      requirePermission("calendar.write");
      return writeCustomAppCalendar(record);
    }

    if (action === "world.read") {
      requirePermission("world.read");
      return readCustomAppWorld(record);
    }
    if (action === "world.write") {
      requirePermission("world.write");
      return writeCustomAppWorld(app, record);
    }
    if (action === "world.activate") {
      requirePermission("world.activate");
      return activateCustomAppWorld(app, record);
    }

    if (action === "media.pick") {
      requirePermission("media.pick");
      return pickCustomAppMedia(record);
    }
    if (action === "media.save") {
      requirePermission("media.save");
      return saveCustomAppMedia(record);
    }

    // 定位：沙盒 iframe 是不透明源拿不到 navigator.geolocation 許可權，由宿主頁面代理
    if (action === "geo.get") {
      requirePermission("geo.read");
      return new Promise((resolve, reject) => {
        if (typeof navigator === "undefined" || !navigator.geolocation) {
          reject(new Error("目前裝置或環境不支援定位。"));
          return;
        }
        navigator.geolocation.getCurrentPosition(
          pos => resolve({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            timestamp: pos.timestamp,
          }),
          err => reject(new Error(err?.message ? `定位失敗：${err.message}` : "定位失敗或未授權。")),
          {
            enableHighAccuracy: record.highAccuracy !== false,
            timeout: Math.min(30000, Math.max(1000, Number(record.timeoutMs) || 10000)),
            maximumAge: Math.max(0, Number(record.maximumAgeMs) || 30000),
          },
        );
      });
    }
    if (action === "geo.watch.start") {
      requirePermission("geo.watch");
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        throw new Error("目前裝置或環境不支援定位。");
      }
      if (geoWatchIdRef.current != null) navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = navigator.geolocation.watchPosition(
        pos => postHostEvent("geo.position", {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          timestamp: pos.timestamp,
        }),
        err => postHostEvent("geo.error", { message: err?.message ?? "定位失敗" }),
        { enableHighAccuracy: record.highAccuracy !== false, maximumAge: Math.max(0, Number(record.maximumAgeMs) || 5000) },
      );
      return { ok: true };
    }
    if (action === "geo.watch.stop") {
      if (geoWatchIdRef.current != null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
      }
      geoWatchIdRef.current = null;
      return true;
    }

    if (action === "characters.list") {
      requirePermission("characters.read");
      return loadCharacters().map(character => ({
        id: character.id,
        name: character.name,
        avatar: character.avatar,
        persona: character.persona,
        personality: character.personality,
      }));
    }
    if (action === "characters.get") {
      requirePermission("characters.read");
      return loadCharacters().map(withoutSignatureImage).find(character => character.id === String(record.id ?? "")) ?? null;
    }
    if (action === "characters.state.read") {
      requirePermission("characters.state.read");
      return readCustomAppCharacterState(record);
    }
    if (action === "characters.state.write") {
      requirePermission("characters.state.write");
      return writeCustomAppCharacterState(app, record);
    }
    if (action === "characters.relations.read") {
      requirePermission("characters.relations.read");
      return readCustomAppCharacterRelations(record);
    }

    if (action === "chat.getCurrentSession") {
      requireAnyPermission(["chat.read", "chat.read.background"]);
      return launchContext && typeof launchContext === "object" ? launchContext : null;
    }

    if (action === "chat.readHistory") {
      requireAnyPermission(["chat.read", "chat.read.background"]);
      const mergedRecord = {
        ...launchRecord,
        ...record,
      };
      return readCustomAppChatHistory(mergedRecord);
    }

    if (action === "chat.sendMessage") {
      requireAnyPermission(["chat.write", "chat.sendMessage"]);
      const result = sendCustomAppTextMessage(app, { ...launchRecord, ...backgroundRecord });
      return { ok: true, ...result };
    }

    if (action === "chat.history" || action === "chat.writeHistory" || action === "chat.pushHistory") {
      requireAnyPermission(["chat.write", "chat.sendMessage"]);
      const result = writeCustomAppHistoryMessage(app, { ...launchRecord, ...backgroundRecord });
      return { ok: true, ...result };
    }

    if (action === "chat.sendCard") {
      requirePermission("chat.sendCard");
      const result = sendCustomAppCard(app, { ...launchRecord, ...backgroundRecord });
      return { ok: true, sessionId: result.sessionId, messageId: result.messageId };
    }

    if (action === "chat.updateCard") {
      requireAnyPermission(["chat.write", "chat.sendCard"]);
      const result = updateCustomAppCard(app, { ...launchRecord, ...backgroundRecord });
      return { ok: true, ...result };
    }

    if (action === "chat.openConversation") {
      const characterId = String(record.characterId ?? "").trim();
      if (!characterId) throw new Error("chat.openConversation 缺少 characterId。");
      const session = ensureCharacterSession(characterId);
      window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "chat", sessionId: session.id } }));
      return { sessionId: session.id };
    }

    if (action === "chat.requestReply") {
      requirePermission("chat.requestReply");
      const result = await requestCustomAppReply(app, { ...launchRecord, ...backgroundRecord });
      return { ok: true, ...result };
    }

    if (action === "chat.setContactState") {
      requirePermission("chat.contacts.write");
      return setCustomAppChatContactState(record);
    }

    if (action === "ai.generate") {
      requirePermission("ai.generate");
      // 分流只看 APP 顯式傳參，避免 launchContext 裡的 sessionId 誤觸發群聊模式
      return isCustomAppGroupGenerateRecord(record)
        ? generateCustomAppGroupText(app, { ...launchRecord, ...record })
        : generateCustomAppText(app, { ...launchRecord, ...record });
    }
    if (action === "ai.generateImage") {
      requirePermission("ai.generateImage");
      return generateCustomAppImage(app, { ...launchRecord, ...record });
    }
    if (action === "ai.chat") {
      requirePermission("ai.chat");
      return runCustomAppAiChat(app, { ...launchRecord, ...record });
    }
    if (action === "ai.embed") {
      requirePermission("ai.embed");
      return runCustomAppAiEmbed(app, { ...launchRecord, ...record });
    }
    if (action === "ai.classify") {
      requirePermission("ai.classify");
      return runCustomAppAiClassify(app, { ...launchRecord, ...record });
    }

    if (action === "ui.toast") {
      requirePermission("ui.toast");
      onNotice?.(String(record.message ?? "已完成"));
      return true;
    }

    if (action === "ui.showNotification") {
      requirePermission("ui.notification");
      return createCustomAppNotification(app, record, onNotice);
    }

    if (action === "ui.showSmsThread") {
      requirePermission("ui.sms");
      onNotice?.("已觸發簡訊介面（MVP 先以通知形式展示）。");
      return true;
    }

    if (action === "ui.showCallScreen") {
      requirePermission("ui.call");
      onNotice?.("已觸發通話介面（MVP 先以通知形式展示）。");
      return true;
    }

    if (action === "ui.confirm") {
      const message = String(record.message ?? record.title ?? "確認操作？");
      return window.confirm(message);
    }

    if (action === "memory.readCore") {
      requirePermission("memory.readCore");
      return readCustomAppCoreMemory(record);
    }
    if (action === "memory.readLongTerm") {
      requirePermission("memory.readLongTerm");
      return readCustomAppLongTermMemory(record);
    }
    if (action === "memory.readShortTerm") {
      requirePermission("memory.readShortTerm");
      const mergedRecord = {
        ...(launchContext && typeof launchContext === "object" ? launchContext : {}),
        ...record,
      };
      return readCustomAppShortTermMemory(app, mergedRecord);
    }
    if (action === "memory.search") {
      requirePermission("memory.search");
      return searchCustomAppMemory(record);
    }

    if (action === "memory.add") {
      requirePermission("memory.write");
      return addCustomAppMemory(app, record);
    }
    if (action === "memory.addTimeline") {
      requirePermission("memory.write");
      return addCustomAppTimelineEvent(app, record);
    }
    if (action === "memory.deleteTimeline" || action === "memory.removeTimeline") {
      requirePermission("memory.write");
      return deleteCustomAppTimelineEvent(app, record);
    }
    if (action === "memory.suggest") {
      requirePermission("memory.suggest");
      return suggestCustomAppMemory(app, record);
    }

    if (action === "notifications.create") {
      requirePermission("notifications.write");
      return createCustomAppNotification(app, record, onNotice);
    }
    if (action === "notifications.list") {
      requirePermission("notifications.read");
      const unreadOnly = record.unreadOnly === true;
      const limit = Math.max(1, Math.min(200, Number(record.limit ?? 100) || 100));
      return loadCustomAppNotifications(app.id).filter(item => !unreadOnly || !item.readAt).slice(0, limit);
    }
    if (action === "notifications.markRead") {
      requirePermission("notifications.write");
      return markCustomAppNotificationsRead(app.id, String(record.id ?? ""));
    }
    if (action === "notifications.markAllRead") {
      requirePermission("notifications.write");
      return markCustomAppNotificationsRead(app.id);
    }
    if (action === "notifications.getBadge") {
      requirePermission("notifications.read");
      return getCustomAppBadge(app.id);
    }
    if (action === "notifications.setBadge") {
      requirePermission("notifications.write");
      return setCustomAppBadge(app.id, Number(record.count ?? 0) || 0);
    }
    if (action === "notifications.incrementBadge") {
      requirePermission("notifications.write");
      return incrementCustomAppBadge(app.id, Number(record.delta ?? 1) || 1);
    }

    if (action === "tasks.schedule") {
      requirePermission("tasks.schedule");
      return scheduleCustomAppTask(app, record);
    }
    if (action === "tasks.list") {
      requirePermission("tasks.schedule");
      return loadCustomAppTasks(app.id);
    }
    if (action === "tasks.cancel") {
      requirePermission("tasks.schedule");
      return cancelCustomAppTask(app.id, String(record.id ?? ""));
    }

    if (action === "bridge.send") {
      requirePermission("bridge.send");
      return sendCustomAppBridgeOutbox(record);
    }
    if (action === "bridge.readState") {
      requirePermission("bridge.read");
      return readCustomAppBridgeState(record);
    }

    if (action === "wallet.get") {
      requirePermission("wallet.read");
      return getWalletSnapshot();
    }
    if (action === "wallet.pay") {
      requirePermission("wallet.pay");
      return payCustomAppWallet(app, record);
    }

    throw new Error(`未知 AiPhone 動作：${action}`);
  }, [app, backgroundEvent, backgroundTool, declaredEvents, declaredToolKeys, getFrameAudioChannel, launchContext, onClose, onNotice, postBackgroundEventIfReady, postBackgroundToolIfReady, postHostEvent, requireAnyPermission, requirePermission]);

  useEffect(() => {
    if (isBackgroundRunner) return undefined;
    const handleChatMessagePushed = (event: Event) => {
      if (!hasPermission(app, "chat.read") && !hasPermission(app, "chat.read.background")) return;
      if (!subscribedEventsRef.current.has("chat.message.created") && !subscribedEventsRef.current.has("*")) return;
      const message = (event as CustomEvent<{ message?: ChatMessage }>).detail?.message;
      if (!message) return;
      const session = loadChatSessions().find(item => item.id === message.sessionId);
      postHostEvent("chat.message.created", {
        sessionId: message.sessionId,
        characterId: session?.contactId ?? "",
        isGroup: session?.isGroup === true,
        message: serializeBridgeChatMessage(message),
      });
    };
    window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, handleChatMessagePushed);
    return () => window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, handleChatMessagePushed);
  }, [app, isBackgroundRunner, postHostEvent]);

  // 現實橋 bridge.data 事件·前臺通道：APP 正開啟時直接投遞給 iframe
  //（後臺拉起由 desktop-shell 的廣播監聽負責，那邊會跳過正在前臺的 APP）
  useEffect(() => {
    if (isBackgroundRunner) return undefined;
    const handleBridgeData = (event: Event) => {
      if (!subscribedEventsRef.current.has(REALITY_BRIDGE_APP_EVENT_NAME) && !subscribedEventsRef.current.has("*")) return;
      const detail = (event as CustomEvent<Record<string, unknown>>).detail;
      if (!detail || typeof detail !== "object") return;
      postHostEvent(REALITY_BRIDGE_APP_EVENT_NAME, {
        type: String(detail.type ?? ""),
        payload: String(detail.payload ?? ""),
        processed: String(detail.processed ?? ""),
        receivedAt: String(detail.receivedAt ?? new Date().toISOString()),
      });
    };
    window.addEventListener(REALITY_BRIDGE_DATA_EVENT, handleBridgeData);
    return () => window.removeEventListener(REALITY_BRIDGE_DATA_EVENT, handleBridgeData);
  }, [app, isBackgroundRunner, postHostEvent]);

  useEffect(() => {
    if (isBackgroundRunner || !hasPermission(app, "chat.tools")) return undefined;
    return registerCustomAppToolExecutor(app.id, invokeOpenAppTool);
  }, [app, invokeOpenAppTool, isBackgroundRunner]);

  useEffect(() => {
    if (!backgroundEvent) return undefined;
    const timeout = window.setTimeout(() => {
      completeBackgroundEvent({
        ok: false,
        reason: backgroundEventSentRef.current ? "timeout" : "not_subscribed",
      });
    }, Math.max(1000, backgroundEvent.timeoutMs ?? CUSTOM_APP_BACKGROUND_RUNNER_TIMEOUT_MS));
    return () => window.clearTimeout(timeout);
  }, [backgroundEvent, completeBackgroundEvent]);

  useEffect(() => {
    if (!backgroundTool) return undefined;
    const timeout = window.setTimeout(() => {
      completeBackgroundTool({
        ok: false,
        reason: backgroundToolSentRef.current ? "timeout" : "handler_not_registered",
        error: backgroundToolSentRef.current
          ? `AiPhone tool timeout: ${backgroundTool.payload.tool.name}`
          : `APP 未註冊工具 handler：${toolInvocationKeys(backgroundTool.payload).join(" / ")}`,
      });
    }, Math.max(1000, backgroundTool.timeoutMs ?? CUSTOM_APP_BACKGROUND_RUNNER_TIMEOUT_MS));
    return () => window.clearTimeout(timeout);
  }, [backgroundTool, completeBackgroundTool]);

  useEffect(() => (
    () => {
      for (const [requestId, pending] of pendingToolInvocationsRef.current.entries()) {
        pending.reject(new Error(`AiPhone tool canceled: ${requestId}`));
      }
      pendingToolInvocationsRef.current.clear();
    }
  ), []);

  useLayoutEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      const record = data as Record<string, unknown>;
      if (record.source !== "ai-phone-custom-app-frame" || record.frameId !== frameId) return;
      if (record.type === "event.complete") {
        if (!backgroundEvent || record.backgroundRunId !== backgroundEvent.runId) return;
        const rawErrors = Array.isArray(record.errors) ? record.errors.map(item => String(item)).filter(Boolean) : [];
        completeBackgroundEvent({
          ok: record.ok !== false && rawErrors.length === 0,
          reason: "completed",
          errors: rawErrors.length > 0 ? rawErrors : undefined,
        });
        return;
      }
      if (record.type === "app.blank") {
        // 後臺跑批的 runner 本來就不出介面，不彈面板
        if (isBackgroundRunner) return;
        const errors = Array.isArray(record.errors) ? record.errors.map(item => String(item)).filter(Boolean) : [];
        setFrameFailure({
          source: "app",
          appName: app.name,
          appId: app.id,
          appVersion: app.version,
          manifestId: app.manifest?.id,
          errors,
        });
        return;
      }
      if (record.type === "tool.result") {
        const toolRequestId = String(record.toolRequestId ?? "");
        const pending = pendingToolInvocationsRef.current.get(toolRequestId);
        if (!pending) return;
        pendingToolInvocationsRef.current.delete(toolRequestId);
        if (record.ok) pending.resolve(record.result);
        else pending.reject(new Error(String(record.error ?? "AiPhone tool failed")));
        return;
      }
      if (record.type === "app.top-color") {
        // #51：沙盒 iframe 內的 App 上報自己的頂部實色（見注入腳本里的 reporter）。
        // 寫到 iframe 元素的 background-color 上，讓 iOS 邊緣取樣（
        // lib/ios-status-bar-edge.ts）讀到它；同時標記 data-top-color-reported，
        // 取樣器才會採用這個 iframe（未上報的 iframe 只有 CSS 預設白底，會被跳過）。
        const color = String(record.color ?? "");
        if (/^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(color) || /^#[0-9a-f]{6}$/i.test(color)) {
          const frame = iframeRef.current;
          if (frame) {
            frame.style.setProperty("background-color", color);
            frame.setAttribute("data-top-color-reported", "true");
          }
        }
        return;
      }
      if (record.type !== "request") return;
      const requestId = String(record.requestId ?? "");
      const action = String(record.action ?? "");
      if (!requestId || !action) return;
      void Promise.resolve(handleBridgeRequest(action, record.payload))
        .then(result => postResponse(requestId, true, result))
        .catch(err => postResponse(requestId, false, undefined, err instanceof Error ? err.message : String(err)));
    };
    window.addEventListener("message", handleMessage);
    setBridgeReady(true);
    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [app, backgroundEvent, completeBackgroundEvent, frameId, handleBridgeRequest, isBackgroundRunner, postResponse]);

  // 換應用/重開 iframe 時清掉上一次的失敗態與頂色（#51）：新 App 尚未上報前，
  // 狀態列維持上一頁的顏色（取樣器會跳過未上報的 iframe），不要殘留舊 App 的色。
  useEffect(() => {
    setFrameFailure(null);
    const frame = iframeRef.current;
    if (frame) {
      frame.style.removeProperty("background-color");
      frame.removeAttribute("data-top-color-reported");
    }
  }, [srcDoc]);

  return (
    <div className={`custom-app-runner${embedded ? " custom-app-runner-embedded" : ""}`}>
      {!embedded ? (
        <div className="custom-app-runner-capsule">
          <button type="button" className="cap-btn" onClick={() => { setMenuActionError(""); setMenuOpen(true); }} aria-label="應用選單">
            <MoreHorizontal size={15} strokeWidth={2.4} />
          </button>
          <span className="cap-divider" />
          <button type="button" className="cap-btn" onClick={onClose} aria-label={closeLabel}>
            <Circle size={13} strokeWidth={2.4} />
          </button>
        </div>
      ) : null}
      {bridgeReady ? (
        // Chromium can leave a sandboxed about:srcdoc document with a 0x0 layout tree
        // when the same iframe first loads an empty srcDoc and is immediately navigated
        // to the real app. Mount it only after the host listener is ready so the final
        // document is the iframe's first and only srcDoc navigation.
        <iframe
          ref={iframeRef}
          title={app.name}
          className="custom-app-runner-frame"
          sandbox="allow-scripts allow-downloads"
          allow="autoplay"
          onLoad={syncHostedSafeArea}
          srcDoc={srcDoc}
        />
      ) : null}

      {frameFailure ? (
        <CustomAppFailurePanel
          detail={frameFailure}
          closeLabel={closeLabel}
          onClose={onClose}
          onDismiss={() => setFrameFailure(null)}
        />
      ) : null}

      {menuOpen ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={() => setMenuOpen(false)}>
          <div className="app-market-sheet app-market-detail-sheet" role="dialog" aria-modal="true" aria-label="應用詳情" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>應用詳情</strong>
              <button type="button" onClick={() => setMenuOpen(false)} aria-label="關閉">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <div className="app-market-preview-row">
                <span className="app-market-app-icon large">
                  {app.iconDataUrl ? <img src={app.iconDataUrl} alt="" /> : <Layers size={28} />}
                </span>
                <div>
                  <strong>{app.name}</strong>
                  <p>{app.description || "本地自定義 APP"}</p>
                  <span>{app.author || "本地作者"} · v{app.version}</span>
                </div>
              </div>
              <div className="app-market-declaration-strip">
                {[
                  { file: "presets.json", label: "預設", Icon: Layers },
                  { file: "regex.json", label: "正則", Icon: Sparkles },
                  { file: "worldbooks.json", label: "世界書", Icon: FileJson },
                  { file: "bindings.json", label: "預設綁定", Icon: CheckCircle2 },
                ].map(item => {
                  const Icon = item.Icon;
                  const active = Object.values(app.assets).some(asset => asset.path.toLowerCase() === item.file);
                  return (
                    <span key={item.file} data-active={active}>
                      <Icon size={15} />
                      {item.label}
                    </span>
                  );
                })}
              </div>
              <div className="app-market-permissions">
                <span>已授權能力</span>
                {app.permissions.length === 0 ? (
                  <p>未宣告特殊權限。</p>
                ) : (
                  <ul>
                    {app.permissions.map(permission => (
                      <li key={permission}>{permissionLabelWithContext(permission, app.manifest)}</li>
                    ))}
                  </ul>
                )}
              </div>
              {menuActionError ? <div className="app-market-error" role="alert">{menuActionError}</div> : null}
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={() => void updateCurrentApp()} disabled={updating}>
                  {updating ? <LoaderCircle className="am-spin" size={18} /> : <RefreshCw size={18} />}
                  <span>{updating ? "更新中" : "更新"}</span>
                </button>
                <button type="button" className="app-market-danger" onClick={() => { setMenuOpen(false); setConfirmDelete(true); }} disabled={updating}>
                  <Trash2 size={18} />
                  <span>解除安裝</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {confirmDelete ? (
        <div className="app-market-overlay" role="presentation" onClick={() => setConfirmDelete(false)}>
          <div className="app-market-sheet" role="dialog" aria-modal="true" aria-label="解除安裝 APP" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>解除安裝「{app.name}」？</strong>
              <button type="button" onClick={() => setConfirmDelete(false)} aria-label="關閉">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-delete-copy">
                將移除桌面圖示、權限授權和執行檔案。聊天記錄裡的 APP 卡片會保留。
              </p>
              <div className="app-market-sheet-actions stacked">
                <button type="button" className="app-market-secondary" onClick={() => void handleUninstall(false)}>
                  解除安裝並保留資料
                </button>
                <button type="button" className="app-market-danger" onClick={() => void handleUninstall(true)}>
                  解除安裝並刪除資料
                </button>
                <button type="button" className="app-market-secondary" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
