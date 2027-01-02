import type { DataModuleDefinition, DataModuleId } from "./types";
import { RESTORE_PENDING_LS_KEY } from "./restore-pending";

// localStorage keys owned by other modules. The catch-all "cache" module
// (includeAll) excludes these so it never double-counts them in stats/backups
// and — critically — never deletes the migration flags. Those flags live in
// volatile localStorage while the real data lives in IndexedDB; deleting a flag
// while the DB still has data would shadow real data with empty caches on reload.
const RESERVED_LOCAL_STORAGE_KEYS = [
  // 記憶測驗測到一半的記號和臨時資料庫的名字：清快取不能清掉，不然臨時資料沒人收
  "float_memory_exam_open", "float_memory_exam_dbs",
  "ai_phone_idb_migrated_v1",
  "ai_phone_settings_idb_migrated_v1", "float_settings_idb_rechecked_v1",
  // 「匯入到一半」的記號，只對這台裝置有意義
  RESTORE_PENDING_LS_KEY,
  // 深淺色：這台裝置的偏好，清快取時也不刪
  "float_color_scheme_v1",
  // 省電模式：同上
  "float_power_save_v1",
];

// Never put the credential used to reach the cloud inside that same cloud
// backup. The run state is device-local bookkeeping and would also make every
// backup change itself. Everything else in AiPhoneKvDB is caught by the
// fallback source below, even when a feature forgot to register its key here.
//
// 本地匯出的備份檔案是另一回事：它就在使用者自己手裡，恢復時最需要的恰恰是這份
// 連線資訊（專案地址 + 金鑰 + 專用專案標記）——沒有它，匯入備份後雲服務顯示
// "未部署"，再粘 Access Token 又會走新建專案而連不回原來的桶。所以本地檔案
// 單獨帶上它（見 backup.ts 的 includeCloudCredentials），雲端備份照舊不帶。
export const CLOUD_CREDENTIAL_KV_KEYS = ["ai_phone_cloud_backup_config_v1"];
/**
 * 只留在她手上的東西：雲端備份不帶，本地匯出的檔案照樣帶。
 * 包裹畫面寫明金鑰只存在這支手機上；單號、名稱也不上傳。特調聯結器裡有金鑰，整份照做。還原時照備份檔裡有的寫回，雲端沒有的不會去動手機上的。
 */
export const CLOUD_EXCLUDED_KV_KEYS = ["ai_phone_package_parcels_v1", "ai_phone_package_keys_v1", "ai_phone_package_unreadable_v1", "mixology_connectors_v1"];
const MEMORY_DEVICE_KEYS = ["float_memory_summary_backoff_v1", "float_memory_core_backoff_v1"];
const KV_BACKUP_EXCLUDED_KEYS = [
  // 暫停時雲端撤掉了沒：只是這台當下的狀態
  "float_auto_api_cloud_pending_v1",
  // 這台在雲端掛了哪些排程、最近二十次主動訊息放進去了沒：只跟這台有關
  "float_cloud_jobs_v1",
  "float_proactive_log_v1",
  ...MEMORY_DEVICE_KEYS,
  ...CLOUD_CREDENTIAL_KV_KEYS,
  "ai_phone_cloud_backup_state_v1",
  // 公告看過了沒：清快取不能清掉，不然看過的人又跳一次；新手機第一次打開會自己記
  "offline_push_revamp_notice_2026_08_v1",
  // 更新內容看過到哪一版：同上
  "float_whats_new_seen_v1",
  // 脆（Threads）權杖屬於裝置憑證，不進備份
  "float_threads_auth_v1",
  // 更新 Float 的 GitHub 鑰匙，和這台查到哪一版：只留在這支手機
  "float_update_key_v1",
  "float_update_state_v1",
  // 壞掉的 API 設定原文，裡面可能有金鑰：只留在這台，不進備份
  "ai_phone_api_configs_unreadable_v1",
  // 向量 API 連續失敗的暫停紀錄：只對這台裝置有意義
  "float_embedding_cooldown_v1",
  "float_embedding_dimension_v1",
  // 最近二十次回覆，沒帶上的記憶停在哪一步：診斷用，只留在這台
  "float_memory_recall_trace_v1",
  // 記憶庫首頁「設向量 API」提示收起了：這台裝置的偏好
  "float_embedding_hint_dismissed_v1",
  // 「復原刪除」那一列收起的是哪一次：這台裝置的偏好
  "float_undo_dismissed_v1",
  // 記憶測驗上次的結果：測的是假資料，只留在這台
  "float_memory_exam_last_v1",
];

// ⚠️ CONTRACT: this list is the single source of truth for BOTH the data
// backup/import/clear system (data-management/backup.ts, idb.ts) AND the
// character "local data library" tool (local-data-fs.ts). Any change to WHERE
// data is stored (a new kv key, a moved key, a new IndexedDB store) MUST be
// mirrored here in the same change — otherwise that data silently disappears
// from backups and from the tool even though it is still physically in storage.
const PRIMARY_DATA_MODULES: DataModuleDefinition[] = [
  {
    id: "chat",
    label: "聊天資料",
    description: "會話、訊息、聯絡人、聊天設定和待回覆狀態",
    variant: "action",
    critical: true,
    sources: [
      { type: "indexeddb", dbName: "AiPhoneChatDB", label: "聊天記錄" },
      { type: "indexeddb", dbName: "AiPhoneMediaCacheDB", label: "聊天與工具媒體快取" },
      { type: "indexeddb", dbName: "AiPhoneQaDB", label: "答疑助手對話" },
      {
        type: "kv",
        label: "聊天設定與待處理狀態",
        keys: [
          "ai_phone_chat_settings_v1",
          "float_ball_style_v1",
          "ai_phone_followup_schedules_v1",
          "float_future_letters_v1",
          "float_his_letters_v1",
          "float_invites_v1",
          "float_invite_prefs_v1",
          "float_auto_schedule_prefs_v1",
          "float_auto_api_paused_v1",
          "float_group_aftertalk_v1",
          "float_said_wake_v1",
          "float_char_calls_v1",
          "float_voice_sometimes_v1",
          "float_companion_say_v1",
          "float_random_visits_v1",
          "float_char_routine_v1",
          "float_char_goals_v1",
          "float_char_wallet_v1",
          "float_char_language_v1",
          "float_schedule_threads_v1",
          "float_schedule_changes_v1",
          "float_peek_prefs_v1",
          "float_peek_history_v1",
          "float_focus_session_v1",
          "float_focus_history_v1",
          "float_ledger_v1",
          "float_ledger_recaps_v1",
          "float_vocab_v1",
          "ai_phone_timed_wake_schedules_v1",
          "float_timed_wake_sending_v1",
          "ai_phone_removed_contacts_v1",
          "ai_phone_chat_status_region_v1",
          "chat-screen-effect-rules",
          "chat-screen-effect-builtins",
          "chat_plugins_v3",
          "chat_plugin_vars_v2",
          "chat_plugin_fragments_v2",
          "chat_plugin_errors_v1",
          "chat_plugins_safe_mode",
          "float_reply_hold_v1",
          "float_rested_topics_v1",
          "float_feeling_aftermath_v1",
          "float_plan_cooldown_v1",
          "float_reply_wake_v1",
          "float_invite_state_v1",
          "float_auto_schedule_state_v1",
          "float_schedule_refined_v1",
          "ai_phone_session_merge_dismissed_v1",
          "ai_phone_qa_app_staging_v1",
          "ai_phone_qa_commit_staging_v1",
        ],
        prefixes: [
          "chat-generating:",
          "float_reply_versions_v1:",
          "float_reply_replaced_v1:",
          "float_reply_actions_v1:",
          "pending_reply_",
          "ai_phone_chat_offline_turns:",
          "chat-offline-mode:",
          "chat-theater-mode:",
          "chat_plugin_data_v1:",
        ],
      },
      {
        type: "localStorage",
        label: "聊天遷移標記",
        keys: ["ai_phone_idb_migrated_v1"],
      },
    ],
  },
  {
    id: "settings",
    label: "設定與規則",
    description: "API、語音、綁定、預設、世界書、正則和工具配置",
    variant: "teal",
    critical: true,
    sources: [
      { type: "indexeddb", dbName: "AiPhoneSettingsDB", label: "設定資料庫" },
      {
        type: "kv",
        label: "設定與規則鍵值",
        keys: [
          "ai_phone_api_configs_v1",
          "ai_phone_voice_configs_v1",
          "ai_phone_image_generation_settings_v1",
          "ai_phone_bindings_v1",
          "ai_phone_follow_up_config_v1",
          "ai_phone_chat_send_config_v1",
          "ai_phone_user_identities_v1",
          "ai_phone_char_settings_v1",
          "ai_phone_rest_tools_v1",
          "ai_phone_rest_tool_packages_v1",
          "ai_phone_composite_tools_v1",
          "ai_phone_composite_tool_packages_v1",
          "ai_phone_mcp_servers_v1",
          "ai_phone_internal_capabilities_v1",
          "weixin_bots_v1",
          "weixin_keepalive_v1",
          "weixin_cloud_sync_config_v1",
          "ai_phone_agent_computer_cfg_v1",
          "ai_phone_idle_reconnect_rules_v1",
          "ai_phone_qa_feedback_v1",
          "ai_phone_qa_github_v1",
          "float_real_world_v1",
          "float_ai_self_models_v1",
          "float_ai_self_profile_v1",
          "float_tone_samples_v1",
          "float_length_limits_v1",
          "float_character_view_v1",
          "float_onboarding_dismissed_v1",
          "float_onboarding_vector_skipped_v1",
          "float_star_hint_done_v1",
          "ai_phone_media_maintenance_config_v1",
          "float_dynamic_image_range_v1",
          // 以下原本落在「快取與未分類」：輕量匯出帶不到、「清理快取」會刪掉。
          // 搬到這裡後舊備份照樣能還原（還原依備份檔內的鍵寫回，不看目前歸屬）。
          "line_bots_v1",
          "line_server_config_v1",
          "ai_phone_package_parcels_v1",
          "ai_phone_package_keys_v1",
          "ai_phone_package_unreadable_v1",
          "ai_phone_reality_bridge_rules_v1",
          "ai_phone_reality_bridge_feed_v1",
          "float_bridge_waiting_v1",
          "ai_phone_reality_bridge_settings_v1",
          "ai_phone_reality_bridge_data_items_v1",
          "ai_phone_reality_bridge_shortcut_actions_v1",
          "ai_phone_reality_bridge_rule_runs_v1",
          "ai_phone_reality_bridge_screen_chat_v1",
          "ai_phone_reality_bridge_email_ready_v1",
          // 世界書外層分組與整組開關（書本身與整本開關在設定資料庫裡）
          "ai_phone_worldbook_groups_v1",
          "ai_phone_worldbook_ungrouped_closed_v1",
          // 世界書多選刪除的復原備份
          "float_worldbook_delete_v1",
          "push_quiet_hours_v1",
          // 內建工具只搬一次的記號：弄丟會再搬一次，蓋掉改過的工具設定
          "migrate_builtin_tools_proxy_v1",
          "migrate_builtin_search_weather_direct_v1",
        ],
      },
      {
        type: "localStorage",
        label: "設定遷移標記",
        keys: ["ai_phone_settings_idb_migrated_v1", "float_settings_idb_rechecked_v1"],
      },
      {
        type: "localStorage",
        label: "零散偏好",
        keys: [
          "float_keyboard_auto_send_v1",
          "float_brave_search_api_key",
          "ai_phone_tts_volume_v1",
          "ai_phone_call_stt_warning_hidden_v1",
          "ai_phone_contrib_fork_v1",
          "ai_phone_qa_context_budget_chars",
          "ai_phone_qa_max_output_tokens",
          "ai_phone_qa_max_rounds",
          "ai_phone_qa_page_chars",
        ],
      },
    ],
  },
  {
    id: "characters",
    label: "角色卡與素材",
    description: "角色卡，以及角色卡編輯器裡使用的身份/背景素材",
    variant: "success",
    critical: true,
    sources: [
      {
        type: "kv",
        label: "角色卡與角色素材",
        keys: [
          "ai_phone_characters_v1",
          "ai_phone_bg_items_v1",
          "ai_phone_character_versions_v1",
          "float_former_names_v1",
        ],
      },
    ],
  },
  {
    id: "desktop",
    label: "桌面與主題",
    description: "桌面佈局、小元件、主題、圖示、自定義 CSS 和社交展示資料",
    variant: "success",
    critical: true,
    sources: [
      { type: "indexeddb", dbName: "AiPhoneMascotDB", label: "桌寵聊天" },
      { type: "indexeddb", dbName: "ai_phone_theme_db_v1", label: "主題素材庫" },
      {
        type: "kv",
        label: "桌面與主題設定",
        keys: [
          "ai_phone_icon_layout_v1",
          "ai_phone_icon_layout_v2",
          "ai_phone_desktop_folders_v1",
          "ai_phone_dock_layout_v1",
          "ai_phone_canvas_pan_v2",
          "ai_phone_widgets_v1",
          "ai_phone_diy_templates_v1",
          "ai_phone_theme_profile_v1",
          "css-schemes-v1",
          "chat-app-custom-css",
          "music-custom-css",
          "calendar-custom-css",
          "moments_cover_asset_v1",
          "moments_cover_asset_id",
          "moments_signature",
          "ai_phone_sticker_packs_v1",
          "ai_phone_sticker_assign_v1",
          "ai_phone_mascot_settings_v1",
          "ai_phone_css_assets_v1",
          "music-custom-bg-v1",
          "ai_phone_theme_presets_v1",
          "float_hand_fonts_v1",
        ],
      },
      {
        type: "localStorage",
        label: "桌面小偏好",
        keys: ["mascot_expanded_packages_v1", "phone_floating_dock_anchor", "phone_primary_floating_tool"],
      },
    ],
  },
  {
    id: "memory",
    label: "記憶",
    description: "長期記憶、核心記憶、事件計數與摘要時間戳",
    variant: "warning",
    critical: true,
    sources: [
      { type: "indexeddb", dbName: "ai_phone_memory_db_v1", label: "記憶資料庫" },
      {
        type: "kv",
        label: "記憶設定與計數",
        keys: ["ai_phone_memory_config_v1", "ai_phone_memory_config_v1_pre_v2", "float_memory_sources_start_v1", "float_memory_recall_stats_v1", "float_memory_talk_v1", "float_memory_digest_backup_v1", "float_memory_links_v1", "float_memory_style_v1", "float_memory_temperament_v1", "float_group_topics_v1", "float_listen_together_v1", "float_dreams_v1", "float_dream_stories_v1", "float_char_mood_v1", "float_memory_usage_log_v1", "float_late_messages_v1", "float_changed_messages_v1", "float_core_retracted_v1", "float_memory_maintenance_v1", "float_memory_stuck_v1", "float_memory_milestones_v1", "float_memory_skipped_v1", "float_memory_unproven_v1", "float_hotnews_reads_v1", "float_music_recent_v1"],
        // 整理失敗的次數和下次重試時間：換了手機就不算數
        deviceKeys: MEMORY_DEVICE_KEYS,
        prefixes: [
          "ai_phone_mem_evt_count_",
          "ai_phone_mem_last_sum_",
          "ai_phone_mem_sum_done_",
          "ai_phone_mem_core_done_",
          "ai_phone_mem_core_count_",
          "ai_phone_mem_last_core_sum_",
          "note_wall_events_",
          "ai_phone_notewall_events_",
          "ai_phone_checkphone_events_",
          "ai_phone_mem_cog_behind_",
          "float_cognition_pending_v1_",
          "ai_phone_interview_magazine_events_",
          "ai_phone_cocreate_events_",
          "float_memory_unbox_v1_",
          "float_memory_text_merge_v1_",
          "float_memory_not_same_v1_",
          "float_memory_revise_v1_",
          "float_memory_delete_v1_",
          "float_memory_rescore_v1_",
          "float_memory_links_v1_",
        ],
      },
      {
        type: "localStorage",
        label: "便籤牆本機設定",
        keys: [
          "ai_phone_note_wall_timer_settings_v1",
          "ai_phone_note_wall_local_user_v1",
        ],
      },
      {
        type: "localStorage",
        label: "夢境閱讀偏好",
        keys: ["float_dream_read_positions_v1", "float_dreams_style", "float_dreams_last_char"],
      },
    ],
  },
  {
    id: "social",
    label: "社交內容",
    description: "朋友圈、小紅書、好友申請和社互動動狀態",
    variant: "action",
    sources: [
      // Moments posts & comments live in their own DB (per-record rows).
      { type: "indexeddb", dbName: "AiPhoneMomentsDB", label: "朋友圈記錄" },
      {
        type: "kv",
        label: "社交狀態與小紅書",
        keys: [
          "float_threads_posts_v1",
          "float_threads_posts_owner_v1",
          "float_threads_replies_v1",
          "ai_phone_moments_ai_schedule_v1",
          "ai_phone_moments_pending_reactions_v1",
          "ai_phone_moments_config_v1",
          "ai_phone_moments_last_seen_v1",
          "ai_phone_character_worlds_v1",
          "ai_phone_character_world_layout_v1",
          "ai_phone_xiaohongshu_state_v1",
          "ai_phone_xiaohongshu_unreadable_v1",
          "ai_phone_friend_requests_v1",
          "ai_phone_character_app_world_v1",
        ],
        prefixes: ["pending_friend_reply_", "ai_phone_canvas_pan_v2_", "checkphone:xiaohongshu:readThreads", "xiaohongshu_events_", "ai_phone_xiaohongshu_events_"],
      },
    ],
  },
  {
    id: "apps",
    label: "內容應用",
    description: "日曆、日記、購物、餘額、閱讀、音樂、經期記錄與應用偏好",
    variant: "teal",
    large: true,
    sources: [
      { type: "indexeddb", dbName: "reading-db", label: "閱讀書架與章節" },
      { type: "indexeddb", dbName: "reading-raw-files", label: "閱讀原始檔案" },
      { type: "indexeddb", dbName: "reading-appearance-assets", label: "閱讀外觀素材" },
      { type: "indexeddb", dbName: "ai_phone_music_db_v1", label: "本機音樂" },
      {
        type: "kv",
        label: "內容應用設定與快取",
        keys: [
          "ai_phone_calendar_plans_v1",
          "float_strategy_games_v1",
          "ai_phone_calendar_config_v1",
          "ai_phone_diary_entries_v1",
          "ai_phone_diary_entry_timer_settings_v1",
          "ai_phone_diary_entry_font_asset_v1",
          "ai_phone_diary_entry_font_scale_v1",
          "float_my_notes_v1",
          "float_my_note_peek_settings_v1",
          "ai_phone_shopping_state_v1",
          "ai_phone_wallet_state_v1",
          "float_unreadable_saves_v1",
          "ai_phone_reading_interaction_config_v1",
          "ai_phone_reading_appearance_v1",
          "float_reading_together_v1",
          "float_reading_picked_v1",
          "ai_phone_menstrual_config_v1",
          "ai_phone_menstrual_records_v1",
          "ai_phone_menstrual_period_care_triggers_v1",
          "ai_phone_music_api_v1",
          "ai_phone_netease_cookie_v1",
          "ai_phone_music_queue_v1",
          "ai_phone_track_playlist_map_v1",
          "music_api_config_v1",
          "netease_cookie_v1",
          "music_queue_v1",
          "music_track_playlist_map_v1",
          "music-playlists-cache",
          "music-recommend-daily",
          "music-recommend-fm",
          "music-recommend-playlists",
          "music-recommend-hot-search",
          "music-recommend-toplists",
          "music-user-recent",
          "float_watch_history_v1",
          "float_watch_session_v1",
          "music-player-style",
          "reading-import-diagnostic-v1",
          "reading_import_diag_v1",
          "ai_phone_music_sync_v1",
          "ai_phone_custom_apps_v1",
          "ai_phone_custom_app_icon_styles_v1",
          "ai_phone_custom_app_notifications_v1",
          "ai_phone_custom_app_badges_v1",
          "ai_phone_custom_app_tasks_v1",
          "ai_phone_custom_app_world_activations_v1",
          "ai_phone_custom_app_suggestions_v1",
        ],
        prefixes: [
          // 日記最早的那幾段跟日記放一起；舊備份放在「創作與玩法」，匯入時兩邊都認（見 backup.ts）
          "ai_phone_diary_entries_old_",
          "float_my_note_peek_v1_",
          "music-search-cache:",
          "music-playlist-tracks-",
          "music-playlist-detail-",
          "ai_phone_custom_app_data_v1:",
          "ai_phone_custom_app_timeline_v1:",
        ],
      },
      { type: "localStorage", label: "閱讀聊天窗位置", keys: ["reading-chat-float-pos-v1"] },
    ],
  },
  {
    id: "resource_hub",
    label: "資源集市",
    description: "攤主鑰匙（自己發布資源的所有權憑證）、暱稱頭像與集市設定",
    variant: "teal",
    sources: [
      {
        type: "kv",
        label: "攤主身份與集市設定",
        keys: [
          // 鑰匙丟了就再也管不了自己發過的資源，必須跟著備份走
          "ai_phone_resource_hub_identity_v1",
          "ai_phone_resource_hub_my_uploads_v1",
          "ai_phone_resource_hub_profile_v1",
          "ai_phone_resource_hub_upload_cfg_v1",
          "ai_phone_resource_hub_source_v1",
          "ai_phone_resource_hub_flowers_sent_v1",
          "ai_phone_resource_hub_flowers_seen_v1",
          "ai_phone_resource_hub_flowers_seen_v2",
          "ai_phone_resource_hub_notice_v2",
          "ai_phone_resource_hub_key_backup_v1",
        ],
      },
    ],
  },
  {
    id: "creative",
    label: "創作與玩法",
    description: "故事、漫卷、地圖、住宅、黑市、查手機快照與世界構建素材",
    variant: "success",
    large: true,
    sources: [
      { type: "indexeddb", dbName: "AiPhoneStoryDB", label: "故事" },
      { type: "indexeddb", dbName: "AiPhoneVnDB", label: "漫卷" },
      { type: "indexeddb", dbName: "AiPhoneMapDB", label: "地圖冒險" },
      { type: "indexeddb", dbName: "AiPhoneDwellingDB", label: "住宅" },
      { type: "indexeddb", dbName: "AiPhoneCheckPhoneDB", label: "查手機快照" },
      { type: "indexeddb", dbName: "world-builder-scenes", label: "世界構建場景" },
      { type: "indexeddb", dbName: "world-builder-models", label: "世界構建模型" },
      {
        type: "kv",
        label: "創作玩法設定",
        keys: [
          "ai_phone_vn_scenes_v1",
          "ai_phone_vn_sprites_v1",
          // 劇情公用方案倉庫（文風/狀態列/小劇場/快捷輸入方案），隨創作模組備份
          "ai_phone_story_scheme_repo_v1",
          "ai_phone_story_groups_v1",
          "ai_phone_story_novel_schemes_added_v1",
          "float_story_daily_scheme_added_v1",
          "float_story_plain_scheme_added_v1",
          // 各 App 每位角色選的寫法（攻略本、漫卷、日記、在場）
          "float_app_styles_v1",
          "story-active-page-map-v1",
          "story-hide-spoilers-v1",
          "story-last-active-character-id",
          "story-last-active-target-v1",
          "map_adventure_interaction_config_v1",
          "map_dm_prompts",
          "map_dm_token_config",
          "map_adventure_summary_config",
          "ai_phone_interview_magazine_issues_v1",
          "ai_phone_interview_magazine_drafts_v1",
          "ai_phone_interview_magazine_host_prompt_v1",
          "ai_phone_interview_magazine_memory_prompt_v1",
          "ai_phone_cocreate_session_v1",
          "ai_phone_cocreate_library_v1",
          "ai_phone_cocreate_unreadable_v1",
          "wb-settings",
          "wb-tripo-api-key",
          "checkphone-settings",
          "ai_phone_game_state_v1",
          "ai_phone_game_hall_drafts_v1",
          "ai_phone_black_market_state_v1",
          "ai_phone_black_market_user_id_v1",
          "ai_phone_black_market_scene_sessions_v1",
          "ai_phone_black_market_studio_drafts_v1",
          "mixology_cabinet_v1",
          "mixology_recipes_v1",
          "mixology_sessions_v1",
          "mixology_builtin_version_v1",
          "mixology_profile_v1",
          "mixology_connectors_v1",
        ],
        prefixes: ["ai_phone_checkphone_unread_", "map_world_theme_", "map_adventure_summary_", "ai_phone_black_market_theater_events_"],
      },
      { type: "localStorage", label: "棲所生圖開關", keys: ["dwelling_image_gen_enabled"] },
    ],
  },
];

const ownedKvKeys = PRIMARY_DATA_MODULES.flatMap((module) => module.sources.flatMap((source) =>
  source.type === "kv" ? (source.keys ?? []) : []));
const ownedKvPrefixes = PRIMARY_DATA_MODULES.flatMap((module) => module.sources.flatMap((source) =>
  source.type === "kv" ? (source.prefixes ?? []) : []));
const ownedLocalStorageKeys = PRIMARY_DATA_MODULES.flatMap((module) => module.sources.flatMap((source) =>
  source.type === "localStorage" ? (source.keys ?? []) : []));

/**
 * 刻意留在「快取與未分類」的鍵：能重算的快取，或只跟這台裝置有關的狀態。
 * 完整匯出與雲端備份照樣帶著，輕量匯出不帶，「清理快取」會刪。
 * 新增的鍵請先想能不能歸到上面的模組；真的是快取才寫進這裡（tests/memory/backup-registry.test.ts 會檢查）。
 */
export const UNCLASSIFIED_CACHE_KEYS: Record<string, string> = {
  ai_phone_active_account_id_v1: "目前登入的帳號，重新登入就有",
  ai_phone_api_logs_v1: "API 呼叫紀錄",
  ai_phone_qa_api_logs_v1: "答疑助手的 API 呼叫紀錄",
  float_usage_log_v1: "用量統計",
  float_llm_no_stream_v1: "哪些中轉站不收串流，清掉會重新試",
  float_llm_no_end_v1: "哪些中轉站的串流不給結束記號，清掉會再提醒一兩次",
  float_prompt_split_v1: "提示詞長度統計",
  ai_phone_bg_retry_v1: "背景重試佇列",
  float_calendar_auto_attempt_v1: "今天自動排過哪幾週",
  float_random_visits_used_v1: "兩個分頁同時開時，隨機找你哪幾次來過了（設定本身在 float_random_visits_v1，有備份）",
  float_group_aftertalk_used_v1: "兩個分頁同時開時，哪個群今天傳過了（設定本身在 float_group_aftertalk_v1，有備份）",
  float_letter_claims_v1: "兩個分頁同時開時，哪封信剛送過、誰剛主動寫過信（過幾天就失效）",
  "float_generation_journal_v1:": "生成到一半的底稿，收完就刪",
  "float_last_stop_v1": "這次在哪個 App、剛做了什麼，當掉時查原因用，只屬於這台",
  "float_last_crashes_v1": "最近幾次當掉前停在哪，只屬於這台",
  ai_phone_hot_news_digest_v1: "熱點摘要快取",
  float_now_cache_v2: "在場畫面快取",
  float_real_world_geocode_cache_v2: "地名查詢快取",
  float_real_world_weather_cache_v1: "天氣快取",
  "float-location-presence-v1": "這台裝置最近一次的位置",
  ai_phone_media_maintenance_state_v1: "媒體清理上次結果",
  ai_phone_orphan_db_cleaned_v1: "舊資料庫清過的記號",
  ai_phone_push_cloud_cap_reached_v1: "推播額度狀態",
  ai_phone_push_cloud_daily_cap_v1: "推播額度狀態",
  ai_phone_push_cloud_scheduled_v1: "推播排程部署狀態",
  ai_phone_weixin_cloud_deployed_v1: "微信雲端部署狀態",
  ai_phone_weixin_cloud_scheduled_v1: "微信雲端部署狀態",
  personal_push_cloud_state_v1: "推播雲端狀態",
  personal_push_version_check_v1: "推播雲端版本檢查",
  push_account_subscribed_v1: "這台裝置的推播訂閱",
  bridge_daily_cap_lifted_v1: "推播橋接同步狀態",
  push_bridge_site_email_relay_v1: "推播橋接同步狀態",
  push_bridge_sync_hash_v1: "推播橋接同步狀態",
  "screen_chat_ack_v1:": "螢幕聊天已收到的記號",
  offline_push_revamp_notice_2026_08_v1: "公告看過的記號",
  chat_plugins_boot_guard: "外掛啟動保護，每次啟動重寫",
  ai_phone_call_invite_armed_v1: "來電邀請的暫時狀態",
  "mix-thumb-redone": "調酒縮圖重畫過的記號",
  ai_phone_mcp_oauth_pending_v1: "授權進行中的暫存",
  float_viewport_log_v1: "畫面診斷紀錄",
  float_chat_draft_v1: "退到背景時輸入框裡打到一半的字，放回去就刪",
  float_page_drafts_v1: "退到背景時各頁打到一半的字，回到畫面就刪",
  float_verify_query_code: "驗證頁查詢碼",
  float_app_market_admin_key: "管理頁暫存",
  float_verify_admin_key: "管理頁暫存",
};

/** 完全不進備份的鍵與資料庫（原因見 KV_BACKUP_EXCLUDED_KEYS 旁的說明） */
export const BACKUP_EXCLUDED_KV_KEYS: readonly string[] = KV_BACKUP_EXCLUDED_KEYS;
export const BACKUP_EXCLUDED_LOCAL_STORAGE_KEYS: readonly string[] = RESERVED_LOCAL_STORAGE_KEYS;
export const BACKUP_EXCLUDED_DATABASES: Record<string, string> = {
  AiPhoneKvDB: "由各模組的 kv 來源逐鍵備份",
  AiPhoneMascotKnowledgeDB: "內建功能說明，每次由程式重寫",
};

export const DATA_MODULES: DataModuleDefinition[] = [
  ...PRIMARY_DATA_MODULES,
  {
    id: "cache",
    label: "快取與未分類資料",
    description: "瀏覽器遺留鍵、臨時狀態，以及尚未顯式歸類的鍵值資料",
    variant: "warning",
    large: true,
    sources: [
      {
        type: "kv",
        label: "未分類鍵值資料",
        includeAll: true,
        excludeKeys: [...ownedKvKeys, ...KV_BACKUP_EXCLUDED_KEYS],
        excludePrefixes: ownedKvPrefixes,
      },
      // 還沒存進資料庫的暫存（lib/durable-table.ts）：不進備份，清快取也不能刪
      { type: "localStorage", label: "瀏覽器遺留快取", includeAll: true, excludePrefixes: ["float_rescue_v1:"], excludeKeys: [...RESERVED_LOCAL_STORAGE_KEYS, ...ownedLocalStorageKeys, ...KV_BACKUP_EXCLUDED_KEYS] },
    ],
  },
];

export function getDataModule(id: DataModuleId): DataModuleDefinition | undefined {
  return DATA_MODULES.find((module) => module.id === id);
}

export function getLightModuleIds(): DataModuleId[] {
  return DATA_MODULES.filter((module) => !module.large).map((module) => module.id);
}
