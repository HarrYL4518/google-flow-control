# 更新日志 / Changelog

## v1.0.3 — 2026-12-31

### 简体中文

**新增：面板内自动更新，以及跟随反重力语言的全语言界面**

- 胶囊面板的同步说明行最右侧新增绿色描边小胶囊更新按钮：后台自动检查 GitHub 最新 Release；检测到新版本时显示 `v1.0.3` 这类版本号，点击后自动下载、校验并覆盖更新插件与胶囊文件，完成后自动重启胶囊守护进程；下载中显示百分比，失败会短暂提示后可重试。更新不会覆盖 `mcp_config.json`、用户配置、历史记录和原图。
- 顶栏星形小按钮平时不再显示绿点；只有检测到新版本（含下载中、安装中、待重试）时才亮绿色状态点，更新完成后自动消失。
- 胶囊面板、顶栏按钮提示、插件面板、对话内生成卡片以及插件工具/资源名称全部改为跟随反重力当前界面语言（读取宿主 `documentElement.lang` / `agy.locale`），覆盖反重力全部 30 个语言包及 `en-XA` 回退，不再局限于中文或英文；语言切换时已打开的界面会即时切换。
- 界面排版随译文长度自动适应：说明文字自动换行、标题摘要自动省略、更新按钮与刷新按钮固定在右侧不挤压文字，同时补齐 RTL 文字方向的基础适配。
- 修复此前 `capsule.js` / `capsule.css` / `daemon.mjs` 在部分环境下更新异常的问题；同步更新安装包文件清单（新增 `i18n.mjs`、`version.mjs`、`updater.mjs`）并重新打包安装包。

**安装包**：下载下方 `google-flow-control-installer.zip`，解压后双击 `install.bat`。已是旧版的用户也可以直接等面板出现绿色更新按钮后点击升级；首次使用仍需在反重力内置浏览器登录 `flow.google.com` 一次。

### English

**New: in-panel auto-update and full-language UI that follows Antigravity**

- A small green-outlined update capsule now sits at the right edge of the capsule panel's sync-note row. It checks the latest GitHub Release in the background; when a newer version exists it shows a short label such as `v1.0.3`. Clicking downloads, verifies and applies the plugin/capsule files, then restarts the capsule daemon automatically. Download progress shows as a percentage; failures show a brief retry state. Updates never overwrite `mcp_config.json`, user config, history or generated images.
- The top-bar star button no longer shows a green dot by default. The green dot appears only when an update is available (or downloading / installing / retrying) and disappears once the update is installed.
- Capsule panel, top-bar tooltip, plugin panel, inline result cards and plugin tool/resource names now follow Antigravity's current UI language (`documentElement.lang` / `agy.locale`), covering all 30 Antigravity language packs plus an `en-XA` fallback. Open surfaces refresh immediately when the language changes.
- Layout adapts to translated text length: notes wrap, header summaries ellipsize, update and refresh buttons stay pinned to the right without squeezing text, and basic RTL support was added.
- Updated the installer file list (`i18n.mjs`, `version.mjs`, `updater.mjs`) and rebuilt the installer zip.

**Installer**: download `google-flow-control-installer.zip` below, extract it and run `install.bat`. Existing v1.0.2 users can also upgrade in place by clicking the green update capsule when it appears. First-time users still sign in once at `flow.google.com` inside Antigravity's built-in browser.

## v1.0.2 — 2026-12-31

### 简体中文

**改进：后台操作 Flow 默认改为模拟真人节奏（无需开关，自动生效）**

- 提示词输入由一次性粘贴改为分小段输入：每次随机写入 1–5 个字符，段间随机停顿约 38–105ms，并不时插入 160–360ms 的短暂停；整段写完后再随机等待 520–880ms，脚本超时由 20 秒放宽到 120 秒，长提示词也能稳定写完并通过完整性校验。
- 点击“生成”改为拟人鼠标操作：从输入区附近的随机起点出发，沿带随机弧度的多步轨迹移动（10–17 步，每步随机间隔，途中偶有短暂停顿），落点带轻微随机偏移；按下前随机停留 180–420ms，按下与抬起之间随机保持 65–135ms。
- 页面读取与交互等待改为随机区间：读取账号点数（打开 / 关闭账号浮层）、关闭遮罩、开关设置面板、选择比例 / 模型 / 分辨率 / 思考等级 / 数量的等待均在合理区间内随机，不再使用固定毫秒节奏。
- 隐藏标签页获取、Flow 页面就绪轮询、项目页加载 / 新建项目等待、提交结果确认、出图轮询等也改为随机间隔；提交前增加 350–780ms 的随机停顿。
- 保留 v1.0.1 的浮层清理、设置面板重试与参数校验逻辑；新增诊断日志（提交被接受的原因、等待超时时页面状态与提示文本），便于排查 Flow 侧限额或异常。
- 重新打包 `dist/google-flow-control-installer.zip` 与 Release 附件（330865 字节，包含最新 `flow-driver.mjs`）。

**安装包**：下载下方 `google-flow-control-installer.zip`，解压后双击 `install.bat`。首次使用需在反重力内置浏览器登录 `flow.google.com` 一次。

### English

**Improved: Flow background operations now use human-like pacing by default (always on, no toggle)**

- Prompt entry now types in small chunks instead of pasting all at once: 1–5 characters at a time, with random 38–105ms gaps and occasional 160–360ms pauses; after the full prompt is written it waits another 520–880ms. The script timeout was raised from 20s to 120s so long prompts still finish and pass the integrity check.
- Clicking Generate now uses a human-like mouse path: it starts from a random point near the prompt area, moves along a curved multi-step trajectory (10–17 steps with random intervals and occasional short pauses), lands with a slight random offset, hovers 180–420ms before pressing, and holds the button 65–135ms before releasing.
- Page reads and UI waits now use randomized ranges: reading account credits (open / close account overlay), dismissing backdrops, opening / closing the settings panel, and selecting ratio / model / resolution / thinking level / count no longer use fixed millisecond timing.
- Acquiring the hidden tab, Flow readiness polling, project page load / new-project waits, submit confirmation and generation polling also use random intervals; a 350–780ms pause was added before submitting.
- Keeps the v1.0.1 overlay cleanup, settings-panel retries and validation logic; adds diagnostic logs (why a submit was accepted, and page state / message text on wait timeout) to make Flow-side limits or errors easier to diagnose.
- Rebuilt `dist/google-flow-control-installer.zip` and the Release asset (330,865 bytes, containing the updated `flow-driver.mjs`).

**Installer**: download `google-flow-control-installer.zip` below, extract it and run `install.bat`. Sign in once at `flow.google.com` inside Antigravity's built-in browser.

## v1.0.1 — 2026-12-30

### 简体中文

**修复：连续出图时的浮层残留与设置面板竞态**

- `readCredits()` 读取账号点数后，现在会同时点击 `.cdk-overlay-backdrop` 并发送 `Escape` 键关闭账号浮层，等待时间由 250ms 调整为 350ms，避免残留遮罩影响下一次出图。
- `applyImageSettings()` 的 `panelOpen()` 不再只检查 DOM 中是否存在 `mat-button-toggle`，而是只认可见且文字包含“图片 / 视频”的切换控件，避免隐藏或残留节点造成误判。
- 新增 `dismissOverlay()`：统一关闭所有可见的 `.cdk-overlay-backdrop` 并发送 `Escape` 键。
- `ensurePanel()` 由单次尝试改为最多重试 3 次，失败时先清理遮罩再重新点击设置按钮，修复连续调用时偶发“找不到图片/视频切换”的问题。
- `closePanel()` 关闭时同样调用 `dismissOverlay()`，稳定面板收起流程。
- 重新打包 `dist/google-flow-control-installer.zip` 与 Release 附件（328244 字节，包含最新 `flow-driver.mjs`）。

**安装包**：下载下方 `google-flow-control-installer.zip`，解压后双击 `install.bat`。首次使用需在反重力内置浏览器登录 `flow.google.com` 一次。

### English

**Fixed: overlay residue and settings-panel race during consecutive generations**

- After reading credit balance, `readCredits()` now clicks `.cdk-overlay-backdrop` and dispatches `Escape` to dismiss the account overlay, and waits 350ms instead of 250ms so any leftover backdrop cannot block the next generation.
- `panelOpen()` in `applyImageSettings()` no longer treats any `mat-button-toggle` in the DOM as an open panel; it now only accepts visible toggles whose text contains “图片 / 视频”, avoiding false positives from hidden or stale nodes.
- Added `dismissOverlay()` to close all visible `.cdk-overlay-backdrop` elements and dispatch `Escape`.
- `ensurePanel()` retries up to 3 times instead of once, clearing overlays before reopening the settings button, fixing intermittent “找不到图片/视频切换” errors on consecutive runs.
- `closePanel()` now also uses `dismissOverlay()` for a more reliable close flow.
- Rebuilt `dist/google-flow-control-installer.zip` and the Release asset (328244 bytes) with the updated `flow-driver.mjs`.

**Installer**: download `google-flow-control-installer.zip` below, extract it and run `install.bat`. Sign in once at `flow.google.com` inside Antigravity's built-in browser.

## v1.0.0 — 2026-12-30

首个正式版本：在 Antigravity 对话里直接说“生成XXX / 出图 / 画一张”自动走 Google Flow 出图；图片内嵌显示，支持右键复制 / 下载原图；顶栏星形小按钮呼出 AGY 同款深灰悬浮胶囊；支持图片 / 视频参数设置、额度预估、剩余点数、最近生成与历史记录；提供 Windows 一键安装包。

First public release: generate with Google Flow directly from natural-language requests in Antigravity chat; inline image cards with right-click Copy Image / Download Original; AGY-style dark floating capsule from the top-bar star button; image/video settings, credit estimates, remaining credits, recent runs and history; Windows one-click installer.
