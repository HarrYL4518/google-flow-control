# 更新日志 / Changelog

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
