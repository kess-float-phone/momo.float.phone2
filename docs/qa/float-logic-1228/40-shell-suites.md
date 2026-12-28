# 重跑清單

[總表](README.md) · [逐檔閱讀紀錄](40-shell-coverage.md)

本次共 181 個測試檔。各組只跑下表列出的檔案。分支也保留了早期測試，直接跑整個目錄會把歷史版本、已更換的模擬依賴及相同情境算進來。

## 準備

在已有倉庫的獨立工作目錄使用 Node 24。只將 QA 測試複製到固定版的 main。原始碼從受測版本讀取，不使用 QA 分支的產品程式碼。使用專案鎖檔安裝相依套件。可用 CHROMIUM_PATH 指向已安裝的 Chromium。

```sh
git fetch origin refs/heads/main:refs/remotes/origin/main refs/heads/qa/float-logic-1228:refs/remotes/origin/qa/float-logic-1228
git worktree add --detach ../float-logic-421 8e1ea491e5f859907fabcd2d275e0f628eeffd28
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-logic-421
cd ../float-logic-421
npm ci
npm install --no-save --package-lock=false --ignore-scripts tsx@4.23.16 playwright@1.62.1 fake-indexeddb@6.2.4
npx playwright install chromium
TZ=Asia/Taipei node --import tsx tests/logic-1228/01-private-versions.test.ts
```

每個測試檔分開跑。案例以期望行為為斷言，受測版本中重現時會報失敗。一份檔案含任何失敗會回傳非零。若起不來、找不到相依、對照不過或是瀏覽器逾時，先核對環境。表內「失敗」包含懷疑及 LE45 較舊的預期，判斷產品問題請點 App 名看各區。測例數以每次獨立測試輸出的 tests／pass／fail 核對，未納入過時套件。

## 逐 App 執行

可把以下整段交給 Bash。用第一行指定 App，包括 01-private、01-group 或 02-memory 等。設成 all 會按照清單逐一執行。

```bash
app=01-private
result=0
while read -r group name
do
  if [[ "$app" == all || "$group" == "$app" ]]
  then
    printf '\n%s\n' "$name"
    TZ=Asia/Taipei node --import tsx "tests/logic-1228/$name.test.ts" || result=1
  fi
done <<'QA_TESTS'
01-private 01-private-actions-new
01-private 01-private-alive
01-private 01-private-audio-new
01-private 01-private-background
01-private 01-private-bubble-new
01-private 01-private-calls
01-private 01-private-cards
01-private 01-private-context
01-private 01-private-daily-new
01-private 01-private-engine
01-private 01-private-entry
01-private 01-private-friends
01-private 01-private-invites-new
01-private 01-private-more-new
01-private 01-private-offset
01-private 01-private-panel-new
01-private 01-private-plugins
01-private 01-private-profile-new
01-private 01-private-prompt
01-private 01-private-retry
01-private 01-private-room-new
01-private 01-private-shared-new
01-private 01-private-signal-new
01-private 01-private-stickers
01-private 01-private-storage
01-private 01-private-versions
01-private 01-chat-update
01-group 01-group-boundary
01-group 01-group-calls
01-group 01-group-logic
01-group 01-group-room-new
02-memory 02-memory-api
02-memory 02-memory-bank
02-memory 02-memory-boxes
02-memory 02-memory-core
02-memory 02-memory-correction
02-memory 02-memory-dates
02-memory 02-memory-import
02-memory 02-memory-proof
02-memory 02-memory-recall
02-memory 02-memory-storage
02-memory 02-memory-summary
03-ledger 03-ledger-recheck
04-wallet 04-wallet-multiline
04-wallet 04-wallet-recheck
05-calendar 05-calendar-recheck
06-diary 06-diary-recheck
07-letters 07-letters-recheck
08-moments 08-moments-recheck
09-strategy 09-strategy-recheck
10-story 10-story-recheck
10-story 10-story-view-recheck
11-settings 11-settings-backup-recheck
11-settings 11-settings-bindings-recheck
11-settings 11-settings-bridges-recheck
11-settings 11-settings-extras-recheck
11-settings 11-settings-manual-recheck
11-settings 11-settings-panels-recheck
11-settings 11-settings-presets-recheck
11-settings 11-settings-services
11-settings 11-settings-storage-recheck
11-settings 11-settings-toolbox-recheck
11-settings 11-settings-weixin
12-character 12-character-board-recheck
12-character 12-character-manual
12-character 12-character-npc-recheck
12-character 12-character-profile
12-character 12-character-world
13-focus 13-focus-recheck
14-vocab 14-vocab-recheck
15-package 15-package-recheck
16-shopping 16-shopping-market-recheck
16-shopping 16-shopping-recheck
17-music 17-music-manual
17-music 17-music-picker
18-checkphone 18-checkphone-chat
18-checkphone 18-checkphone-desktop-recheck
18-checkphone 18-checkphone-engine
18-checkphone 18-checkphone-fields
18-checkphone 18-checkphone-links
18-checkphone 18-checkphone-manual
18-checkphone 18-checkphone-media
18-checkphone 18-checkphone-pages
18-checkphone 18-checkphone-revision
18-checkphone 18-checkphone-social-recheck
19-dreams 19-dreams-manual
19-dreams 19-dreams-turn
19-dreams 19-dreams-ui-recheck
20-dwelling 20-dwelling-recheck
20-dwelling 20-dwelling-ui-recheck
21-interview 21-interview-recheck
21-interview 21-interview-ui-recheck
22-reading 22-reading-engine-recheck
22-reading 22-reading-manual
22-reading 22-reading-pdf
22-reading 22-reading-shelf-recheck
22-reading 22-reading-storage-recheck
22-reading 22-reading-together
22-reading 22-reading-viewer-recheck
23-vn 23-vn-deletion
23-vn 23-vn-engine
23-vn 23-vn-manual
23-vn 23-vn-panels-recheck
23-vn 23-vn-player-recheck
23-vn 23-vn-screen-recheck
23-vn 23-vn-storage-recheck
24-map 24-map-engine
24-map 24-map-lobby
24-map 24-map-round
24-map 24-map-screen
24-map 24-map-storage
24-map 24-map-view
25-cocreate 25-cocreate-engine
25-cocreate 25-cocreate-keep
25-cocreate 25-cocreate-screen-recheck
25-cocreate 25-cocreate-storage
25-cocreate 25-cocreate-tools
26-game 26-game-engine
26-game 26-game-hub
26-game 26-game-room
26-game 26-game-routes
26-game 26-game-screen
26-game 26-game-storage
27-mixology 27-mixology-engine
27-mixology 27-mixology-extra
27-mixology 27-mixology-hall
27-mixology 27-mixology-manual
27-mixology 27-mixology-routes
27-mixology 27-mixology-screen
27-mixology 27-mixology-ui
28-xiaohongshu 28-xiaohongshu-engine
28-xiaohongshu 28-xiaohongshu-manual
28-xiaohongshu 28-xiaohongshu-screen
28-xiaohongshu 28-xiaohongshu-ui
29-threads 29-threads-engine
29-threads 29-threads-linked
29-threads 29-threads-recheck
29-threads 29-threads-screen
30-hotnews 30-hotnews-manual
30-hotnews 30-hotnews-route
30-hotnews 30-hotnews-screen
31-realworld 31-realworld-location
31-realworld 31-realworld-manual
31-realworld 31-realworld-screen
31-realworld 31-realworld-ui
31-realworld 31-realworld-weather
32-bridge 32-bridge-actions
32-bridge 32-bridge-commands
32-bridge 32-bridge-manual
32-bridge 32-bridge-screen
32-bridge 32-bridge-sync
33-world 33-world-edges
33-world 33-world-engine
33-world 33-world-manual
33-world 33-world-screen
33-world 33-world-ui
34-market 34-market-engine
34-market 34-market-host
34-market 34-market-manual
34-market 34-market-routes
34-market 34-market-screen
34-market 34-market-tools
35-hub 35-hub-manual
35-hub 35-hub-network
35-hub 35-hub-screen
36-resources 36-resources-manual
36-resources 36-resources-screen
37-qa 37-qa-content
37-qa 37-qa-engine
37-qa 37-qa-manual
37-qa 37-qa-network
37-qa 37-qa-screen
38-mascot 38-mascot-engine
38-mascot 38-mascot-screen
38-mascot 38-mascot-tools
39-theme 39-theme-extra
39-theme 39-theme-manual
39-theme 39-theme-screen
40-shell 40-shell-manual
40-shell 40-shell-screen
40-shell 40-shell-widgets
QA_TESTS
test "$result" = 0
```

## 執行結果

|App|測試檔|測例|通過|失敗|
|---|---|---:|---:|---:|
|[私聊](01-private-open.md)|[01-private-actions-new](../../../tests/logic-1228/01-private-actions-new.test.ts)|19|15|4|
|[私聊](01-private-open.md)|[01-private-alive](../../../tests/logic-1228/01-private-alive.test.ts)|24|22|2|
|[私聊](01-private-open.md)|[01-private-audio-new](../../../tests/logic-1228/01-private-audio-new.test.ts)|18|18|0|
|[私聊](01-private-open.md)|[01-private-background](../../../tests/logic-1228/01-private-background.test.ts)|17|16|1|
|[私聊](01-private-open.md)|[01-private-bubble-new](../../../tests/logic-1228/01-private-bubble-new.test.ts)|22|22|0|
|[私聊](01-private-open.md)|[01-private-calls](../../../tests/logic-1228/01-private-calls.test.ts)|18|18|0|
|[私聊](01-private-open.md)|[01-private-cards](../../../tests/logic-1228/01-private-cards.test.ts)|19|19|0|
|[私聊](01-private-open.md)|[01-private-context](../../../tests/logic-1228/01-private-context.test.ts)|13|12|1|
|[私聊](01-private-open.md)|[01-private-daily-new](../../../tests/logic-1228/01-private-daily-new.test.ts)|20|19|1|
|[私聊](01-private-open.md)|[01-private-engine](../../../tests/logic-1228/01-private-engine.test.ts)|18|15|3|
|[私聊](01-private-open.md)|[01-private-entry](../../../tests/logic-1228/01-private-entry.test.ts)|16|16|0|
|[私聊](01-private-open.md)|[01-private-friends](../../../tests/logic-1228/01-private-friends.test.ts)|18|18|0|
|[私聊](01-private-open.md)|[01-private-invites-new](../../../tests/logic-1228/01-private-invites-new.test.ts)|32|29|3|
|[私聊](01-private-open.md)|[01-private-more-new](../../../tests/logic-1228/01-private-more-new.test.ts)|33|30|3|
|[私聊](01-private-open.md)|[01-private-offset](../../../tests/logic-1228/01-private-offset.test.ts)|4|2|2|
|[私聊](01-private-open.md)|[01-private-panel-new](../../../tests/logic-1228/01-private-panel-new.test.ts)|14|13|1|
|[私聊](01-private-open.md)|[01-private-plugins](../../../tests/logic-1228/01-private-plugins.test.ts)|15|15|0|
|[私聊](01-private-open.md)|[01-private-profile-new](../../../tests/logic-1228/01-private-profile-new.test.ts)|20|20|0|
|[私聊](01-private-open.md)|[01-private-prompt](../../../tests/logic-1228/01-private-prompt.test.ts)|12|10|2|
|[私聊](01-private-open.md)|[01-private-retry](../../../tests/logic-1228/01-private-retry.test.ts)|8|8|0|
|[私聊](01-private-open.md)|[01-private-room-new](../../../tests/logic-1228/01-private-room-new.test.ts)|25|20|5|
|[私聊](01-private-open.md)|[01-private-shared-new](../../../tests/logic-1228/01-private-shared-new.test.ts)|17|17|0|
|[私聊](01-private-open.md)|[01-private-signal-new](../../../tests/logic-1228/01-private-signal-new.test.ts)|18|14|4|
|[私聊](01-private-open.md)|[01-private-stickers](../../../tests/logic-1228/01-private-stickers.test.ts)|17|15|2|
|[私聊](01-private-open.md)|[01-private-storage](../../../tests/logic-1228/01-private-storage.test.ts)|16|15|1|
|[私聊](01-private-open.md)|[01-private-versions](../../../tests/logic-1228/01-private-versions.test.ts)|14|4|10|
|[私聊](01-private-open.md)|[01-chat-update](../../../tests/logic-1228/01-chat-update.test.ts)|12|12|0|
|[群聊](01-group-open.md)|[01-group-boundary](../../../tests/logic-1228/01-group-boundary.test.ts)|10|4|6|
|[群聊](01-group-open.md)|[01-group-calls](../../../tests/logic-1228/01-group-calls.test.ts)|7|7|0|
|[群聊](01-group-open.md)|[01-group-logic](../../../tests/logic-1228/01-group-logic.test.ts)|50|48|2|
|[群聊](01-group-open.md)|[01-group-room-new](../../../tests/logic-1228/01-group-room-new.test.ts)|8|8|0|
|[記憶](02-memory-open.md)|[02-memory-api](../../../tests/logic-1228/02-memory-api.test.ts)|19|19|0|
|[記憶](02-memory-open.md)|[02-memory-bank](../../../tests/logic-1228/02-memory-bank.test.ts)|25|24|1|
|[記憶](02-memory-open.md)|[02-memory-boxes](../../../tests/logic-1228/02-memory-boxes.test.ts)|15|14|1|
|[記憶](02-memory-open.md)|[02-memory-core](../../../tests/logic-1228/02-memory-core.test.ts)|18|15|3|
|[記憶](02-memory-open.md)|[02-memory-correction](../../../tests/logic-1228/02-memory-correction.test.ts)|22|7|15|
|[記憶](02-memory-open.md)|[02-memory-dates](../../../tests/logic-1228/02-memory-dates.test.ts)|18|16|2|
|[記憶](02-memory-open.md)|[02-memory-import](../../../tests/logic-1228/02-memory-import.test.ts)|22|22|0|
|[記憶](02-memory-open.md)|[02-memory-proof](../../../tests/logic-1228/02-memory-proof.test.ts)|23|23|0|
|[記憶](02-memory-open.md)|[02-memory-recall](../../../tests/logic-1228/02-memory-recall.test.ts)|21|20|1|
|[記憶](02-memory-open.md)|[02-memory-storage](../../../tests/logic-1228/02-memory-storage.test.ts)|17|17|0|
|[記憶](02-memory-open.md)|[02-memory-summary](../../../tests/logic-1228/02-memory-summary.test.ts)|15|12|3|
|[記帳](03-ledger-open.md)|[03-ledger-recheck](../../../tests/logic-1228/03-ledger-recheck.test.ts)|48|43|5|
|[錢包](04-wallet-open.md)|[04-wallet-multiline](../../../tests/logic-1228/04-wallet-multiline.test.ts)|1|0|1|
|[錢包](04-wallet-open.md)|[04-wallet-recheck](../../../tests/logic-1228/04-wallet-recheck.test.ts)|67|53|14|
|[日曆與行程](05-calendar-open.md)|[05-calendar-recheck](../../../tests/logic-1228/05-calendar-recheck.test.ts)|108|77|31|
|[日記](06-diary-open.md)|[06-diary-recheck](../../../tests/logic-1228/06-diary-recheck.test.ts)|83|50|33|
|[時光信](07-letters-open.md)|[07-letters-recheck](../../../tests/logic-1228/07-letters-recheck.test.ts)|89|51|38|
|[朋友圈](08-moments-open.md)|[08-moments-recheck](../../../tests/logic-1228/08-moments-recheck.test.ts)|86|65|21|
|[攻略本](09-strategy-open.md)|[09-strategy-recheck](../../../tests/logic-1228/09-strategy-recheck.test.ts)|76|54|22|
|[劇情](10-story-open.md)|[10-story-recheck](../../../tests/logic-1228/10-story-recheck.test.ts)|84|50|34|
|[劇情](10-story-open.md)|[10-story-view-recheck](../../../tests/logic-1228/10-story-view-recheck.test.ts)|57|41|16|
|[設定](11-settings-open.md)|[11-settings-backup-recheck](../../../tests/logic-1228/11-settings-backup-recheck.test.ts)|43|39|4|
|[設定](11-settings-open.md)|[11-settings-bindings-recheck](../../../tests/logic-1228/11-settings-bindings-recheck.test.ts)|27|23|4|
|[設定](11-settings-open.md)|[11-settings-bridges-recheck](../../../tests/logic-1228/11-settings-bridges-recheck.test.ts)|20|18|2|
|[設定](11-settings-open.md)|[11-settings-extras-recheck](../../../tests/logic-1228/11-settings-extras-recheck.test.ts)|33|30|3|
|[設定](11-settings-open.md)|[11-settings-manual-recheck](../../../tests/logic-1228/11-settings-manual-recheck.test.ts)|55|47|8|
|[設定](11-settings-open.md)|[11-settings-panels-recheck](../../../tests/logic-1228/11-settings-panels-recheck.test.ts)|17|17|0|
|[設定](11-settings-open.md)|[11-settings-presets-recheck](../../../tests/logic-1228/11-settings-presets-recheck.test.ts)|29|18|11|
|[設定](11-settings-open.md)|[11-settings-services](../../../tests/logic-1228/11-settings-services.test.ts)|21|21|0|
|[設定](11-settings-open.md)|[11-settings-storage-recheck](../../../tests/logic-1228/11-settings-storage-recheck.test.ts)|21|21|0|
|[設定](11-settings-open.md)|[11-settings-toolbox-recheck](../../../tests/logic-1228/11-settings-toolbox-recheck.test.ts)|48|45|3|
|[設定](11-settings-open.md)|[11-settings-weixin](../../../tests/logic-1228/11-settings-weixin.test.ts)|24|19|5|
|[角色與世界書](12-character-open.md)|[12-character-board-recheck](../../../tests/logic-1228/12-character-board-recheck.test.ts)|25|19|6|
|[角色與世界書](12-character-open.md)|[12-character-manual](../../../tests/logic-1228/12-character-manual.test.ts)|16|14|2|
|[角色與世界書](12-character-open.md)|[12-character-npc-recheck](../../../tests/logic-1228/12-character-npc-recheck.test.ts)|19|16|3|
|[角色與世界書](12-character-open.md)|[12-character-profile](../../../tests/logic-1228/12-character-profile.test.ts)|17|17|0|
|[角色與世界書](12-character-open.md)|[12-character-world](../../../tests/logic-1228/12-character-world.test.ts)|23|21|2|
|[專注](13-focus-open.md)|[13-focus-recheck](../../../tests/logic-1228/13-focus-recheck.test.ts)|41|21|20|
|[背單字](14-vocab-open.md)|[14-vocab-recheck](../../../tests/logic-1228/14-vocab-recheck.test.ts)|47|28|19|
|[包裹](15-package-open.md)|[15-package-recheck](../../../tests/logic-1228/15-package-recheck.test.ts)|60|37|23|
|[購物](16-shopping-open.md)|[16-shopping-market-recheck](../../../tests/logic-1228/16-shopping-market-recheck.test.ts)|76|26|50|
|[購物](16-shopping-open.md)|[16-shopping-recheck](../../../tests/logic-1228/16-shopping-recheck.test.ts)|69|17|52|
|[音樂](17-music-open.md)|[17-music-manual](../../../tests/logic-1228/17-music-manual.test.ts)|101|20|81|
|[音樂](17-music-open.md)|[17-music-picker](../../../tests/logic-1228/17-music-picker.test.ts)|5|1|4|
|[查手機](18-checkphone-open.md)|[18-checkphone-chat](../../../tests/logic-1228/18-checkphone-chat.test.ts)|17|17|0|
|[查手機](18-checkphone-open.md)|[18-checkphone-desktop-recheck](../../../tests/logic-1228/18-checkphone-desktop-recheck.test.ts)|20|19|1|
|[查手機](18-checkphone-open.md)|[18-checkphone-engine](../../../tests/logic-1228/18-checkphone-engine.test.ts)|38|38|0|
|[查手機](18-checkphone-open.md)|[18-checkphone-fields](../../../tests/logic-1228/18-checkphone-fields.test.ts)|35|29|6|
|[查手機](18-checkphone-open.md)|[18-checkphone-links](../../../tests/logic-1228/18-checkphone-links.test.ts)|35|33|2|
|[查手機](18-checkphone-open.md)|[18-checkphone-manual](../../../tests/logic-1228/18-checkphone-manual.test.ts)|41|37|4|
|[查手機](18-checkphone-open.md)|[18-checkphone-media](../../../tests/logic-1228/18-checkphone-media.test.ts)|34|30|4|
|[查手機](18-checkphone-open.md)|[18-checkphone-pages](../../../tests/logic-1228/18-checkphone-pages.test.ts)|28|26|2|
|[查手機](18-checkphone-open.md)|[18-checkphone-revision](../../../tests/logic-1228/18-checkphone-revision.test.ts)|24|5|19|
|[查手機](18-checkphone-open.md)|[18-checkphone-social-recheck](../../../tests/logic-1228/18-checkphone-social-recheck.test.ts)|61|58|3|
|[夢境劇場](19-dreams-open.md)|[19-dreams-manual](../../../tests/logic-1228/19-dreams-manual.test.ts)|43|14|29|
|[夢境劇場](19-dreams-open.md)|[19-dreams-turn](../../../tests/logic-1228/19-dreams-turn.test.ts)|8|1|7|
|[夢境劇場](19-dreams-open.md)|[19-dreams-ui-recheck](../../../tests/logic-1228/19-dreams-ui-recheck.test.ts)|25|9|16|
|[棲所](20-dwelling-open.md)|[20-dwelling-recheck](../../../tests/logic-1228/20-dwelling-recheck.test.ts)|54|14|40|
|[棲所](20-dwelling-open.md)|[20-dwelling-ui-recheck](../../../tests/logic-1228/20-dwelling-ui-recheck.test.ts)|39|13|26|
|[在場](21-interview-open.md)|[21-interview-recheck](../../../tests/logic-1228/21-interview-recheck.test.ts)|80|66|14|
|[在場](21-interview-open.md)|[21-interview-ui-recheck](../../../tests/logic-1228/21-interview-ui-recheck.test.ts)|35|28|7|
|[閱讀](22-reading-open.md)|[22-reading-engine-recheck](../../../tests/logic-1228/22-reading-engine-recheck.test.ts)|38|23|15|
|[閱讀](22-reading-open.md)|[22-reading-manual](../../../tests/logic-1228/22-reading-manual.test.ts)|35|20|15|
|[閱讀](22-reading-open.md)|[22-reading-pdf](../../../tests/logic-1228/22-reading-pdf.test.ts)|13|4|9|
|[閱讀](22-reading-open.md)|[22-reading-shelf-recheck](../../../tests/logic-1228/22-reading-shelf-recheck.test.ts)|24|11|13|
|[閱讀](22-reading-open.md)|[22-reading-storage-recheck](../../../tests/logic-1228/22-reading-storage-recheck.test.ts)|18|14|4|
|[閱讀](22-reading-open.md)|[22-reading-together](../../../tests/logic-1228/22-reading-together.test.ts)|10|2|8|
|[閱讀](22-reading-open.md)|[22-reading-viewer-recheck](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts)|78|40|38|
|[漫卷](23-vn-open.md)|[23-vn-deletion](../../../tests/logic-1228/23-vn-deletion.test.ts)|15|2|13|
|[漫卷](23-vn-open.md)|[23-vn-engine](../../../tests/logic-1228/23-vn-engine.test.ts)|37|11|26|
|[漫卷](23-vn-open.md)|[23-vn-manual](../../../tests/logic-1228/23-vn-manual.test.ts)|41|4|37|
|[漫卷](23-vn-open.md)|[23-vn-panels-recheck](../../../tests/logic-1228/23-vn-panels-recheck.test.ts)|28|3|25|
|[漫卷](23-vn-open.md)|[23-vn-player-recheck](../../../tests/logic-1228/23-vn-player-recheck.test.ts)|45|3|42|
|[漫卷](23-vn-open.md)|[23-vn-screen-recheck](../../../tests/logic-1228/23-vn-screen-recheck.test.ts)|8|4|4|
|[漫卷](23-vn-open.md)|[23-vn-storage-recheck](../../../tests/logic-1228/23-vn-storage-recheck.test.ts)|30|1|29|
|[冒險](24-map-open.md)|[24-map-engine](../../../tests/logic-1228/24-map-engine.test.ts)|34|4|30|
|[冒險](24-map-open.md)|[24-map-lobby](../../../tests/logic-1228/24-map-lobby.test.ts)|18|1|17|
|[冒險](24-map-open.md)|[24-map-round](../../../tests/logic-1228/24-map-round.test.ts)|24|3|21|
|[冒險](24-map-open.md)|[24-map-screen](../../../tests/logic-1228/24-map-screen.test.ts)|16|4|12|
|[冒險](24-map-open.md)|[24-map-storage](../../../tests/logic-1228/24-map-storage.test.ts)|13|2|11|
|[冒險](24-map-open.md)|[24-map-view](../../../tests/logic-1228/24-map-view.test.ts)|54|3|51|
|[共創](25-cocreate-open.md)|[25-cocreate-engine](../../../tests/logic-1228/25-cocreate-engine.test.ts)|40|7|33|
|[共創](25-cocreate-open.md)|[25-cocreate-keep](../../../tests/logic-1228/25-cocreate-keep.test.ts)|18|4|14|
|[共創](25-cocreate-open.md)|[25-cocreate-screen-recheck](../../../tests/logic-1228/25-cocreate-screen-recheck.test.ts)|46|7|39|
|[共創](25-cocreate-open.md)|[25-cocreate-storage](../../../tests/logic-1228/25-cocreate-storage.test.ts)|24|5|19|
|[共創](25-cocreate-open.md)|[25-cocreate-tools](../../../tests/logic-1228/25-cocreate-tools.test.ts)|56|4|52|
|[遊戲](26-game-open.md)|[26-game-engine](../../../tests/logic-1228/26-game-engine.test.ts)|21|5|16|
|[遊戲](26-game-open.md)|[26-game-hub](../../../tests/logic-1228/26-game-hub.test.ts)|49|3|46|
|[遊戲](26-game-open.md)|[26-game-room](../../../tests/logic-1228/26-game-room.test.ts)|37|4|33|
|[遊戲](26-game-open.md)|[26-game-routes](../../../tests/logic-1228/26-game-routes.test.ts)|17|1|16|
|[遊戲](26-game-open.md)|[26-game-screen](../../../tests/logic-1228/26-game-screen.test.ts)|62|6|56|
|[遊戲](26-game-open.md)|[26-game-storage](../../../tests/logic-1228/26-game-storage.test.ts)|40|3|37|
|[獨家特調](27-mixology-open.md)|[27-mixology-engine](../../../tests/logic-1228/27-mixology-engine.test.ts)|39|5|34|
|[獨家特調](27-mixology-open.md)|[27-mixology-extra](../../../tests/logic-1228/27-mixology-extra.test.ts)|46|4|42|
|[獨家特調](27-mixology-open.md)|[27-mixology-hall](../../../tests/logic-1228/27-mixology-hall.test.ts)|21|2|19|
|[獨家特調](27-mixology-open.md)|[27-mixology-manual](../../../tests/logic-1228/27-mixology-manual.test.ts)|50|4|46|
|[獨家特調](27-mixology-open.md)|[27-mixology-routes](../../../tests/logic-1228/27-mixology-routes.test.ts)|18|1|17|
|[獨家特調](27-mixology-open.md)|[27-mixology-screen](../../../tests/logic-1228/27-mixology-screen.test.ts)|18|2|16|
|[獨家特調](27-mixology-open.md)|[27-mixology-ui](../../../tests/logic-1228/27-mixology-ui.test.ts)|37|2|35|
|[小紅書](28-xiaohongshu-open.md)|[28-xiaohongshu-engine](../../../tests/logic-1228/28-xiaohongshu-engine.test.ts)|15|5|10|
|[小紅書](28-xiaohongshu-open.md)|[28-xiaohongshu-manual](../../../tests/logic-1228/28-xiaohongshu-manual.test.ts)|69|7|62|
|[小紅書](28-xiaohongshu-open.md)|[28-xiaohongshu-screen](../../../tests/logic-1228/28-xiaohongshu-screen.test.ts)|10|4|6|
|[小紅書](28-xiaohongshu-open.md)|[28-xiaohongshu-ui](../../../tests/logic-1228/28-xiaohongshu-ui.test.ts)|36|4|32|
|[脆](29-threads-open.md)|[29-threads-engine](../../../tests/logic-1228/29-threads-engine.test.ts)|25|5|20|
|[脆](29-threads-open.md)|[29-threads-linked](../../../tests/logic-1228/29-threads-linked.test.ts)|8|2|6|
|[脆](29-threads-open.md)|[29-threads-recheck](../../../tests/logic-1228/29-threads-recheck.test.ts)|60|15|45|
|[脆](29-threads-open.md)|[29-threads-screen](../../../tests/logic-1228/29-threads-screen.test.ts)|20|6|14|
|[熱點](30-hotnews-open.md)|[30-hotnews-manual](../../../tests/logic-1228/30-hotnews-manual.test.ts)|39|9|30|
|[熱點](30-hotnews-open.md)|[30-hotnews-route](../../../tests/logic-1228/30-hotnews-route.test.ts)|25|4|21|
|[熱點](30-hotnews-open.md)|[30-hotnews-screen](../../../tests/logic-1228/30-hotnews-screen.test.ts)|12|4|8|
|[現實世界](31-realworld-open.md)|[31-realworld-location](../../../tests/logic-1228/31-realworld-location.test.ts)|25|5|20|
|[現實世界](31-realworld-open.md)|[31-realworld-manual](../../../tests/logic-1228/31-realworld-manual.test.ts)|26|4|22|
|[現實世界](31-realworld-open.md)|[31-realworld-screen](../../../tests/logic-1228/31-realworld-screen.test.ts)|24|2|22|
|[現實世界](31-realworld-open.md)|[31-realworld-ui](../../../tests/logic-1228/31-realworld-ui.test.ts)|8|1|7|
|[現實世界](31-realworld-open.md)|[31-realworld-weather](../../../tests/logic-1228/31-realworld-weather.test.ts)|27|4|23|
|[現實橋](32-bridge-open.md)|[32-bridge-actions](../../../tests/logic-1228/32-bridge-actions.test.ts)|22|2|20|
|[現實橋](32-bridge-open.md)|[32-bridge-commands](../../../tests/logic-1228/32-bridge-commands.test.ts)|12|2|10|
|[現實橋](32-bridge-open.md)|[32-bridge-manual](../../../tests/logic-1228/32-bridge-manual.test.ts)|33|3|30|
|[現實橋](32-bridge-open.md)|[32-bridge-screen](../../../tests/logic-1228/32-bridge-screen.test.ts)|26|2|24|
|[現實橋](32-bridge-open.md)|[32-bridge-sync](../../../tests/logic-1228/32-bridge-sync.test.ts)|16|2|14|
|[築境](33-world-open.md)|[33-world-edges](../../../tests/logic-1228/33-world-edges.test.ts)|17|2|15|
|[築境](33-world-open.md)|[33-world-engine](../../../tests/logic-1228/33-world-engine.test.ts)|20|2|18|
|[築境](33-world-open.md)|[33-world-manual](../../../tests/logic-1228/33-world-manual.test.ts)|13|5|8|
|[築境](33-world-open.md)|[33-world-screen](../../../tests/logic-1228/33-world-screen.test.ts)|16|2|14|
|[築境](33-world-open.md)|[33-world-ui](../../../tests/logic-1228/33-world-ui.test.ts)|21|2|19|
|[應用市場與匯入應用](34-market-open.md)|[34-market-engine](../../../tests/logic-1228/34-market-engine.test.ts)|43|13|30|
|[應用市場與匯入應用](34-market-open.md)|[34-market-host](../../../tests/logic-1228/34-market-host.test.ts)|34|4|30|
|[應用市場與匯入應用](34-market-open.md)|[34-market-manual](../../../tests/logic-1228/34-market-manual.test.ts)|33|3|30|
|[應用市場與匯入應用](34-market-open.md)|[34-market-routes](../../../tests/logic-1228/34-market-routes.test.ts)|16|2|14|
|[應用市場與匯入應用](34-market-open.md)|[34-market-screen](../../../tests/logic-1228/34-market-screen.test.ts)|30|3|27|
|[應用市場與匯入應用](34-market-open.md)|[34-market-tools](../../../tests/logic-1228/34-market-tools.test.ts)|23|4|19|
|[資源集市](35-hub-open.md)|[35-hub-manual](../../../tests/logic-1228/35-hub-manual.test.ts)|27|3|24|
|[資源集市](35-hub-open.md)|[35-hub-network](../../../tests/logic-1228/35-hub-network.test.ts)|37|6|31|
|[資源集市](35-hub-open.md)|[35-hub-screen](../../../tests/logic-1228/35-hub-screen.test.ts)|18|2|16|
|[資源庫](36-resources-open.md)|[36-resources-manual](../../../tests/logic-1228/36-resources-manual.test.ts)|10|3|7|
|[資源庫](36-resources-open.md)|[36-resources-screen](../../../tests/logic-1228/36-resources-screen.test.ts)|30|6|24|
|[工坊](37-qa-open.md)|[37-qa-content](../../../tests/logic-1228/37-qa-content.test.ts)|35|2|33|
|[工坊](37-qa-open.md)|[37-qa-engine](../../../tests/logic-1228/37-qa-engine.test.ts)|23|5|18|
|[工坊](37-qa-open.md)|[37-qa-manual](../../../tests/logic-1228/37-qa-manual.test.ts)|25|3|22|
|[工坊](37-qa-open.md)|[37-qa-network](../../../tests/logic-1228/37-qa-network.test.ts)|12|1|11|
|[工坊](37-qa-open.md)|[37-qa-screen](../../../tests/logic-1228/37-qa-screen.test.ts)|34|4|30|
|[桌面小助手](38-mascot-open.md)|[38-mascot-engine](../../../tests/logic-1228/38-mascot-engine.test.ts)|32|5|27|
|[桌面小助手](38-mascot-open.md)|[38-mascot-screen](../../../tests/logic-1228/38-mascot-screen.test.ts)|36|6|30|
|[桌面小助手](38-mascot-open.md)|[38-mascot-tools](../../../tests/logic-1228/38-mascot-tools.test.ts)|92|6|86|
|[主題](39-theme-open.md)|[39-theme-extra](../../../tests/logic-1228/39-theme-extra.test.ts)|46|3|43|
|[主題](39-theme-open.md)|[39-theme-manual](../../../tests/logic-1228/39-theme-manual.test.ts)|32|4|28|
|[主題](39-theme-open.md)|[39-theme-screen](../../../tests/logic-1228/39-theme-screen.test.ts)|34|5|29|
|[桌面與共用模組](40-shell-open.md)|[40-shell-manual](../../../tests/logic-1228/40-shell-manual.test.ts)|34|10|24|
|[桌面與共用模組](40-shell-open.md)|[40-shell-screen](../../../tests/logic-1228/40-shell-screen.test.ts)|46|6|40|
|[桌面與共用模組](40-shell-open.md)|[40-shell-widgets](../../../tests/logic-1228/40-shell-widgets.test.ts)|18|2|16|
