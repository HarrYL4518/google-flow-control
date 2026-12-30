# Google Flow Control

[简体中文](README.md) · **English**

<img src="assets/logo.png" width="96" alt="Google Flow Control logo" align="right" />

Generate images through **Google Flow** from a plain sentence in **Antigravity**: results appear directly inside the chat with right-click **Copy Image / Download Original**, while a top-bar button opens a compact AGY-style dark floating capsule for image/video settings, cost estimates, credits, recent runs and history.

> One-click Windows installer · fully background generation · no foreground takeover · local data only

![Capsule panel](assets/capsule-panel.png)

---

## Changelog

### v1.0.3 — 2026-12-31 (latest)

- Added a green-outlined update capsule at the right of the sync-note row: it checks GitHub Releases in the background, downloads and verifies a new installer on click, updates plugin/capsule files and restarts the capsule daemon while preserving user data and `mcp_config.json`.
- The top-bar star button no longer shows a green dot by default; the green dot lights up only when an update is available and disappears after installation.
- All plugin UI text (capsule panel, tooltips, plugin panel, inline result cards, tool/resource names) now follows Antigravity's current language across all 30 language packs plus an `en-XA` fallback, updating open surfaces immediately.
- Layout adapts to translated text length with wrapping, ellipsis and pinned right-side buttons, plus basic RTL support.
- Rebuilt the installer with the latest files.

> Download the latest installer: [v1.0.3 Release](https://github.com/HarrYL4518/google-flow-control/releases/tag/v1.0.3) · Full history: [CHANGELOG.md](CHANGELOG.md)

### v1.0.2 — 2026-12-31

- Background Flow operations now use human-like pacing by default, always on with no toggle.
- Prompts are typed in small chunks (1–5 characters at a time, random gaps between chunks, occasional short pauses) with a randomized settle delay after entry; long prompts still pass the integrity check reliably.
- Clicking Generate now follows a human-like mouse trajectory with a random start point, curved multi-step movement, slight target offset, randomized hover-before-press and press duration.
- Credit reads, backdrop dismissal, settings-panel open/close and ratio / model / resolution / thinking level / count selection, plus page waits, submit confirmation and generation polling, all use randomized intervals.
- Keeps the v1.0.1 overlay cleanup and settings-panel retry fixes, adds diagnostic logs for submit confirmation and timeout state; the installer was rebuilt with the updated `flow-driver.mjs`.

### v1.0.1 — 2026-12-30

---

## Features

- **Chat-native generation**
  Just say “generate an orange cat”, “paint a poster”, or “make an image” in the chat. No extra command such as “use Flow” is required. The plugin reads your saved image settings, applies them on a hidden Flow tab, fills the prompt and clicks Generate. The reply states that **Google Flow** was used and reports credits consumed, remaining credits and elapsed time.

- **Inline image cards + right-click Copy / Download**
  Finished images render directly inside the conversation (not as a file path). Each card shows model, aspect ratio, resolution, thinking level, count, credits used, remaining credits, submit time, wait time and prompt. Right-click an image to **copy it to the system clipboard**, **download the original** to Downloads, or **view full size**. Cards and images are restored after reopening the conversation.

- **Top-bar button + AGY-style floating capsule**
  A star button in the title-bar toolbar opens or closes the panel. It shows a green dot only when an update is available, and the dot disappears after installation. The panel floats on the right edge without splitting the sidebar or squeezing the chat area; drag the header to move it temporarily. Visual style matches Antigravity's native dark UI: flat deep-gray surface, subtle gray border, neutral typography and a dark circular active button state.
- **Follows Antigravity's language + in-panel auto-update**
  The capsule panel, plugin panel and inline result cards follow Antigravity's current UI language across all 30 language packs, with layout that adapts to translated text length. When a newer GitHub Release is found, a small green-outlined capsule appears at the right of the sync-note row; clicking it downloads, verifies and installs the update, then restarts the capsule daemon while preserving user data and the MCP config.

- **Collapsible settings with inline cost estimates**
  The “Image” and “Video” rows are collapsed by default and show an estimated credit cost right after each title (e.g. `0 pts` / `40 pts`). Expand a row to get dropdowns covering the current Flow models and options; changes are saved immediately and used by the next generation.

- **One-click ↻ refresh**
  The refresh button in the panel header opens Flow in a hidden background tab, reads the latest available models, option lists and remaining credits, then updates the panel — without stealing the cursor or bringing any window to the foreground.

- **Lightweight recent / history**
  “Recent” is a single small line. “History” is collapsed by default and shows two-line micro entries with type, model, time, duration, credits used, remaining credits and prompt summary.

- **Ready on a new PC**
  The installer finds/downloads portable Node 22 if needed, writes the MCP config with an absolute node path, installs the skill and global rule, and enables the capsule daemon at login. After installation, a normal “generate / draw / make an image” request automatically uses Flow.

- **Local & private**
  Config, history and original images live in `%USERPROFILE%\.gemini\antigravity\plugin_data\google-flow-control\`. Chat cards are served by a local read-only HTTP server (`127.0.0.1`, random port and token) and nothing is uploaded to third parties.

---

## Quick install (Windows)

1. Prerequisites: **Antigravity 2.43.x on Windows** (launched at least once), network access to `https://flow.google.com`, and a Google account with Flow credits.
2. Download [`dist/google-flow-control-installer.zip`](dist/google-flow-control-installer.zip) and **extract the whole folder** anywhere.
3. Double-click **`install.bat`** in the root folder and wait for the installer to finish and restart Antigravity.
4. First use: open `https://flow.google.com` in Antigravity's built-in browser and sign in to your Google account once (the session is kept).
5. Return to Antigravity chat and say: **“generate an orange cat in watercolor style”**.

Manual install from PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

> Do not copy `install.bat` alone; do not pipe `install.ps1` directly.

See [`安装方法与功能介绍.md`](安装方法与功能介绍.md) for the full Chinese guide.

---

## Using the capsule panel

| Area | Function |
| --- | --- |
| Star button in title bar | Open / close the capsule; green dot appears only when an update is available |
| Header | Green dot + `Flow` + current summary + remaining credits + `↻`; drag header to move temporarily |
| Sync-note row | Sync status on the left; when a new version is found, a green update capsule appears on the right and upgrades on click |
| Image row | Settings summary + estimated cost; expand for 7 dropdowns (model / aspect ratio / resolution / thinking / count, etc.) |
| Video row | Settings summary + estimated cost; expand for model / mode / ratio / resolution / duration / count |
| Recent | One small line with the latest run's type, model, duration, cost and remaining credits |
| History | Collapsed list of recent runs |

---

## Defaults

| Item | Default |
| --- | --- |
| Image model | Nano Banana 3 |
| Image aspect ratio | 8:1 wide banner |
| Image resolution | 2K |
| Thinking level | High |
| Image count | x2 |
| Video model | Omni 1.2 Flash |
| Video mode | Frames |
| Video ratio | 9:16 |
| Video resolution | 360p |
| Video duration | 15 s |
| Video count | x2 |

> Everything can be changed in the capsule panel and is saved immediately. Chat-native one-sentence generation currently targets images; video settings and cost estimates are configurable in the panel, while one-click video generation still uses the older browser flow.

---

## Repository layout

```text
google-flow-control/
├─ install.bat                  # double-click installer entry
├─ install.ps1                  # installer script
├─ plugin/                      # MCP plugin (generation, inline cards, local server, logo)
├─ capsule/                     # top-bar button + floating capsule (JS/CSS/daemon)
├─ skill/SKILL.md               # skill that routes normal image requests to Flow
├─ rules/google-flow-rule.md    # global rule
├─ assets/                      # logo and UI screenshot
├─ dist/                        # packaged Windows one-click installer zip
├─ README.md                    # Chinese introduction
├─ README_EN.md                 # English introduction (this file)
├─ CHANGELOG.md                 # Changelog
└─ 安装方法与功能介绍.md          # full Chinese install & usage guide
```

---

## FAQ

- **“Not signed in to Flow”**: sign in once at `https://flow.google.com` inside Antigravity's built-in browser, then retry.
- **“Antigravity debugging port not found”**: make sure Antigravity is running and launched normally via the installer or a shortcut with `--remote-debugging-port=0`.
- **“Previous image is still generating”**: only one task runs at a time; wait for it to finish before sending the next request.
- **Settings changes not applied**: dropdown changes save immediately; each generation reads the latest config.
- **Top-bar button missing**: restart Antigravity after installation; if needed run `install.mjs start` with Node inside `%USERPROFILE%\.gemini\antigravity\flow-capsule`.
- **Credits**: the estimate shown in the panel is computed from the selected model and credit table; actual deductions are shown on your Google Flow account page.

---

## Uninstall

1. In `%USERPROFILE%\.gemini\antigravity\flow-capsule`, run `install.mjs uninstall` with Node to stop the daemon and disable auto-start.
2. Delete these folders:
   - `%USERPROFILE%\.gemini\config\plugins\google-flow-control`
   - `%USERPROFILE%\.gemini\antigravity\skills\google-flow-auto`
   - `%USERPROFILE%\.gemini\antigravity\flow-capsule`
   - `%USERPROFILE%\.gemini\antigravity\plugin_data\google-flow-control`

---

## Disclaimer

This is a personal, unofficial third-party plugin for Antigravity and is not affiliated with Google. “Google Flow” and related marks belong to Google LLC. You need your own valid Google account with Flow credits and must comply with Google Flow's terms of service. Generation consumes real credits from your account.
