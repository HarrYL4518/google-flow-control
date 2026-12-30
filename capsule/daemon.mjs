#!/usr/bin/env node
/**
 * Flow Capsule · CDP Daemon
 *
 * 把一枚可拖动的 Google Flow 控制胶囊，注入正在运行的 Antigravity 渲染进程。
 * - 零第三方依赖（Node >= 22：内置 WebSocket / fetch）
 * - 通过 %APPDATA%\Antigravity\DevToolsActivePort 找到调试端口，不写死 9222
 * - 与 google-flow-control 插件共用同一份 config.json / history.json
 * - 支持从已打开的 Flow 页面同步点数、重置时间与模型识别结果
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  normalizeConfig,
  sanitizePatch,
  estimateVideoCost,
  buildSchema,
  parseFlowGather,
  FLOW_GATHER_EXPR,
  FLOW_GATHER_AUTO_EXPR,
} from './spec.mjs';
import { APP_VERSION } from './version.mjs';
import { CATALOG, normalizeLocale } from './i18n.mjs';
import { checkLatestRelease, downloadAndInstall, cleanupTempDir, compareVersions } from './updater.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.dirname(__filename);

const VERSION_BASE = 'flow-capsule-' + APP_VERSION;
const ROOT_ID = 'flow-capsule-root';

// ---------- CLI ----------
const args = process.argv.slice(2);
const hasFlag = (f) => args.some((a) => a === f || a.startsWith(f + '='));
function getArg(flag, fallback = null) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && i + 1 < args.length) return args[i + 1];
    if (args[i].startsWith(flag + '=')) return args[i].slice(flag.length + 1);
  }
  return fallback;
}
const RUN_ONCE = hasFlag('--once');
const CLI_PORT = parseInt(getArg('--port', process.env.FLOW_CAPSULE_CDP_PORT || '0'), 10) || 0;

// ---------- Paths ----------
const HOME = os.homedir();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STATE_PATH = path.join(ROOT, 'state.json');
const LIVE_PATH = path.join(ROOT, 'live.json');
const LOG_PATH = path.join(ROOT, 'daemon.log');
const UPDATE_STATE_PATH = path.join(ROOT, 'update-state.json');
const PID_PATH = path.join(os.tmpdir(), 'flow-capsule-daemon.pid');

const DEFAULT_DATA_DIR = path.join(HOME, '.gemini', 'antigravity', 'plugin_data', 'google-flow-control');
const DATA_DIR = getArg('--data-dir', process.env.FLOW_CONTROL_DATA || DEFAULT_DATA_DIR);
const PLUGIN_CONFIG = path.join(DATA_DIR, 'config.json');
const PLUGIN_HISTORY = path.join(DATA_DIR, 'history.json');
const UI_LOCALE_PATH = path.join(DATA_DIR, 'ui_locale.json');

const DEFAULT_STATE = { left: null, top: null, collapsed: true, dockWidth: 300 };
const DEFAULT_LIVE = {
  ok: false,
  updatedAt: null,
  source: null,
  pageTitle: null,
  pageUrl: null,
  credits: null,
  creditsReset: null,
  costNow: null,
  models: [],
  ratios: [],
  optionsSample: [],
  message: '尚未从 Flow 页面同步',
  messageKey: 'noteRetry',
};

// ---------- Log ----------
function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`;
  try {
    if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > 512 * 1024) fs.writeFileSync(LOG_PATH, '', 'utf8');
    fs.appendFileSync(LOG_PATH, line + '\n', 'utf8');
  } catch {}
  if (RUN_ONCE) console.log(line);
}

// ---------- File helpers ----------
function readJsonSafe(filePath, fallback) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
}
function writeFileAtomic(filePath, text) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    try { fs.renameSync(tmp, filePath); } catch {
      fs.writeFileSync(filePath, text, 'utf8');
      try { fs.unlinkSync(tmp); } catch {}
    }
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    return false;
  }
}
function getPortFile() {
  if (process.platform === 'darwin') return path.join(HOME, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'Antigravity', 'DevToolsActivePort');
}
function readCdpPort() {
  if (CLI_PORT) return CLI_PORT;
  const portFile = hasFlag('--port-file') ? getArg('--port-file') : getPortFile();
  try {
    const first = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
    const port = parseInt(first, 10);
    return Number.isFinite(port) && port > 0 ? port : 0;
  } catch { return 0; }
}

// ---------- Data layer ----------
function readPluginConfig() {
  return normalizeConfig(readJsonSafe(PLUGIN_CONFIG, {}));
}
function readPluginHistory() {
  const h = readJsonSafe(PLUGIN_HISTORY, []);
  return Array.isArray(h) ? h : [];
}
function readCapsuleState() {
  const s = readJsonSafe(STATE_PATH, null);
  const out = { ...DEFAULT_STATE };
  if (s && typeof s === 'object') {
    if (typeof s.left === 'number' && Number.isFinite(s.left)) out.left = Math.round(s.left);
    if (typeof s.top === 'number' && Number.isFinite(s.top)) out.top = Math.round(s.top);
    if (typeof s.collapsed === 'boolean') out.collapsed = s.collapsed;
    if (typeof s.dockWidth === 'number' && Number.isFinite(s.dockWidth)) out.dockWidth = Math.min(640, Math.max(240, Math.round(s.dockWidth)));
  }
  return out;
}
function writeCapsuleState(patch) {
  const cur = readCapsuleState();
  const next = { ...cur };
  if (patch && typeof patch === 'object') {
    if (typeof patch.left === 'number' && Number.isFinite(patch.left)) next.left = Math.round(patch.left);
    if (typeof patch.top === 'number' && Number.isFinite(patch.top)) next.top = Math.round(patch.top);
    if (typeof patch.collapsed === 'boolean') next.collapsed = patch.collapsed;
    if (typeof patch.dockWidth === 'number' && Number.isFinite(patch.dockWidth)) next.dockWidth = Math.min(640, Math.max(240, Math.round(patch.dockWidth)));
  }
  writeFileAtomic(STATE_PATH, JSON.stringify(next, null, 2));
  return next;
}
function updatePluginConfig(patch) {
  const sanitized = sanitizePatch(patch);
  if (Object.keys(sanitized).length === 0) return normalizeConfig(readJsonSafe(PLUGIN_CONFIG, {}));
  const cur = normalizeConfig(readJsonSafe(PLUGIN_CONFIG, {}));
  const next = normalizeConfig({ ...cur, ...sanitized });
  next.updatedAt = new Date().toISOString();
  writeFileAtomic(PLUGIN_CONFIG, JSON.stringify(next, null, 2));
  return next;
}
function readLive() {
  const l = readJsonSafe(LIVE_PATH, null);
  return { ...DEFAULT_LIVE, ...(l && typeof l === 'object' ? l : {}) };
}
function writeLive(live) {
  writeFileAtomic(LIVE_PATH, JSON.stringify({ ...DEFAULT_LIVE, ...live }, null, 2));
}

let cachedVersion = '';
let cachedInjectScript = '';
let cachedBundleSig = '';

// ---------- UI locale + auto update state ----------
let hostLocale = 'en';
try {
  const savedLocale = readJsonSafe(UI_LOCALE_PATH, null);
  if (savedLocale && savedLocale.locale) hostLocale = normalizeLocale(savedLocale.locale);
} catch {}

const UPDATE_INTERVAL_OK = 6 * 60 * 60 * 1000;
const UPDATE_RETRY_FAILED = 10 * 60 * 1000;
let updateState = { status: 'idle', latestVersion: null, progress: 0, error: null, installedAt: null, checkedAt: null, assetUrl: null };
let updateBusy = false;
let updateRestarting = false;
let updateCheckAttempt = 0;
let updateCheckOk = 0;
try {
  const saved = readJsonSafe(UPDATE_STATE_PATH, null);
  if (saved && typeof saved === 'object') {
    updateState.latestVersion = saved.latestVersion || null;
    updateState.installedAt = saved.installedAt || null;
    updateState.checkedAt = saved.checkedAt || null;
    updateState.assetUrl = saved.assetUrl || null;
    if (saved.installedAt && Date.now() - Date.parse(saved.installedAt) < 60000) {
      updateState.status = 'installed';
      updateState.progress = 100;
      updateState.latestVersion = saved.latestVersion || null;
    } else if (saved.latestVersion && compareVersions(saved.latestVersion, APP_VERSION) > 0 && saved.assetUrl) {
      updateState.status = 'available';
      updateState.latestVersion = saved.latestVersion;
      updateState.assetUrl = saved.assetUrl;
    }
  }
} catch {}

function saveUpdateState() {
  try {
    writeFileAtomic(UPDATE_STATE_PATH, JSON.stringify({
      status: updateState.status,
      latestVersion: updateState.latestVersion,
      progress: updateState.progress,
      error: updateState.error,
      installedAt: updateState.installedAt,
      checkedAt: updateState.checkedAt,
      assetUrl: updateState.assetUrl,
    }, null, 2));
  } catch {}
}

function setHostLocale(raw) {
  if (!raw) return;
  const next = normalizeLocale(raw);
  if (!next) return;
  let fileExists = false;
  try { fileExists = fs.existsSync(UI_LOCALE_PATH); } catch {}
  if (next === hostLocale && fileExists) return;
  hostLocale = next;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    writeFileAtomic(UI_LOCALE_PATH, JSON.stringify({ locale: next, updatedAt: new Date().toISOString() }, null, 2));
  } catch (e) { log('write ui locale failed', String(e)); }
}

function rebuildBundleIfNeeded() {
  const files = ['capsule.js', 'capsule.css', 'spec.mjs', 'i18n.mjs', 'version.mjs'].map((f) => path.join(ROOT, f));
  const sig = files.map((f) => { try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.size}`; } catch { return '0:0'; } }).join('|');
  if (sig === cachedBundleSig && cachedInjectScript) return false;

  const runtimeSrc = fs.readFileSync(path.join(ROOT, 'capsule.js'), 'utf8');
  const cssText = fs.readFileSync(path.join(ROOT, 'capsule.css'), 'utf8');
  const hash = crypto.createHash('sha256').update(runtimeSrc).update(cssText).digest('hex').slice(0, 8);
  cachedVersion = `${VERSION_BASE}-${hash}`;

  const boot = { version: cachedVersion, cssText, catalog: CATALOG, appVersion: APP_VERSION };
  const marker = '})(__FLOW_CAPSULE_BOOT__);';
  cachedInjectScript = runtimeSrc.includes(marker)
    ? runtimeSrc.replace(marker, () => `})(${JSON.stringify(boot)});`)
    : runtimeSrc;
  cachedBundleSig = sig;
  return true;
}

async function checkForUpdate(force = false) {
  if (updateBusy || updateRestarting) return;
  const now = Date.now();
  if (updateState.status === 'installed' && updateState.installedAt) {
    const t0 = Date.parse(updateState.installedAt);
    if (Number.isFinite(t0) && now - t0 < 60000) return;
  }
  if (updateState.status === 'downloading' || updateState.status === 'installing') return;
  if (!force) {
    if (updateCheckOk && now - updateCheckOk < UPDATE_INTERVAL_OK) return;
    if (!updateCheckOk && updateCheckAttempt && now - updateCheckAttempt < UPDATE_RETRY_FAILED) return;
  }
  updateCheckAttempt = now;
  try {
    const rel = await checkLatestRelease();
    updateCheckOk = Date.now();
    updateState.checkedAt = new Date().toISOString();
    if (compareVersions(rel.version, APP_VERSION) > 0 && rel.assetUrl) {
      const same = updateState.latestVersion === rel.version && updateState.status === 'available';
      updateState.latestVersion = rel.version;
      updateState.assetUrl = rel.assetUrl;
      updateState.error = null;
      updateState.progress = 0;
      if (!same) updateState.status = 'available';
      pendingPush = true;
      log('update available:', rel.version);
    } else {
      updateState.status = 'idle';
      updateState.latestVersion = null;
      updateState.assetUrl = null;
      updateState.error = null;
      updateState.progress = 0;
      pendingPush = true;
    }
    saveUpdateState();
  } catch (e) {
    log('update check failed:', String(e && e.message ? e.message : e).slice(0, 180));
  }
}

function respawnDaemon() {
  try {
    const childArgs = [path.join(ROOT, 'daemon.mjs'), ...process.argv.slice(2).filter((a) => a !== '--once')];
    const child = spawn(process.execPath, childArgs, {
      cwd: ROOT,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: process.env,
    });
    child.unref();
    log('update respawn requested');
    setTimeout(() => process.exit(0), 500);
  } catch (e) {
    log('update respawn failed:', String(e));
  }
}

async function installUpdate() {
  if (updateBusy || updateRestarting) return;
  if (!updateState.latestVersion || !updateState.assetUrl) await checkForUpdate(true);
  if (!updateState.latestVersion || !updateState.assetUrl) return;
  updateBusy = true;
  updateState.status = 'downloading';
  updateState.progress = 0;
  updateState.error = null;
  pendingPush = true;
  pushSnapshotToAll(true);
  let lastPush = 0;
  try {
    const result = await downloadAndInstall({
      version: updateState.latestVersion,
      assetUrl: updateState.assetUrl,
      capsuleDir: ROOT,
      onProgress: ({ percent }) => {
        updateState.progress = Math.max(0, Math.min(100, Number(percent) || 0));
        const now = Date.now();
        if (now - lastPush > 220) { lastPush = now; pendingPush = true; }
      },
    });
    updateState.status = 'installed';
    updateState.progress = 100;
    updateState.installedAt = new Date().toISOString();
    updateState.error = null;
    pendingPush = true;
    saveUpdateState();
    log('update installed:', result.version);
    pushSnapshotToAll(true);
    cleanupTempDir(result.tempDir);
    if (!RUN_ONCE) {
      updateRestarting = true;
      setTimeout(() => respawnDaemon(), 1500);
    }
  } catch (e) {
    const err = String(e && e.message ? e.message : e).slice(0, 180);
    updateState.status = 'error';
    updateState.error = err;
    updateState.progress = 0;
    pendingPush = true;
    saveUpdateState();
    log('update failed:', err);
    pushSnapshotToAll(true);
    setTimeout(() => {
      if (updateState.status === 'error') {
        updateState.status = 'available';
        updateState.error = null;
        updateState.progress = 0;
        pendingPush = true;
      }
    }, 8000);
  } finally {
    updateBusy = false;
  }
}

/** schema 合并 live 里识别到的新模型/新比例 */
function buildMergedSchema(live) {
  const schema = buildSchema();
  if (live && Array.isArray(live.models)) {
    for (const raw of live.models) {
      const name = String(raw || '').trim();
      if (!name) continue;
      if (/^Nano Banana/i.test(name)) {
        if (!schema.image.models.includes(name)) schema.image.models.push(name);
      } else if (/^(Omni|Veo)/i.test(name)) {
        if (!schema.video.models.includes(name)) schema.video.models.push(name);
      }
    }
  }
  if (live && Array.isArray(live.ratios)) {
    for (const r of live.ratios) {
      const s = String(r || '').trim();
      if (/^\d{1,2}:\d{1,2}\s+[\u4e00-\u9fa5]/.test(s) && !schema.image.ratios.includes(s)) schema.image.ratios.push(s);
    }
  }
  return schema;
}

function buildSnapshot() {
  const config = readPluginConfig();
  const live = readLive();
  const schema = buildMergedSchema(live);
  const videoCost = estimateVideoCost(config.videoModel, config.videoResolution, config.videoDuration, config.videoCount);
  return {
    version: cachedVersion,
    appVersion: APP_VERSION,
    config,
    history: readPluginHistory().slice(0, 8),
    state: readCapsuleState(),
    schema,
    live,
    update: {
      currentVersion: APP_VERSION,
      status: updateState.status,
      latestVersion: updateState.latestVersion,
      progress: updateState.progress,
      error: updateState.error,
      installedAt: updateState.installedAt,
    },
    cost: {
      image: { points: 0, detail: `${config.imageModel} · ${config.imageResolution || '无分辨率'} · 思考${config.imageThinking || '无'} · ${config.imageCount}` },
      video: videoCost,
    },
    ts: Date.now(),
  };
}

// ---------- Single-instance PID lock ----------
if (!RUN_ONCE) {
  try {
    if (fs.existsSync(PID_PATH)) {
      const oldPid = parseInt(fs.readFileSync(PID_PATH, 'utf8').trim(), 10);
      if (oldPid && oldPid !== process.pid && oldPid !== process.ppid) {
        try { process.kill(oldPid, 0); process.kill(oldPid, 'SIGTERM'); } catch {}
      }
    }
    fs.writeFileSync(PID_PATH, String(process.pid), 'utf8');
    const cleanPid = () => {
      try {
        if (fs.existsSync(PID_PATH) && fs.readFileSync(PID_PATH, 'utf8').trim() === String(process.pid)) fs.unlinkSync(PID_PATH);
      } catch {}
    };
    process.on('exit', cleanPid);
    process.on('SIGINT', () => { cleanPid(); process.exit(0); });
    process.on('SIGTERM', () => { cleanPid(); process.exit(0); });
  } catch {}
}

// ---------- CDP ----------
function fetchTargets(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 1500 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve([]); } });
    });
    req.on('error', () => resolve([]));
    req.on('timeout', () => { req.destroy(); resolve([]); });
  });
}

function isAntigravityPage(t) {
  if (!t || t.type !== 'page' || !t.webSocketDebuggerUrl) return false;
  const url = String(t.url || '');
  const title = String(t.title || '');
  if (url.startsWith('devtools://')) return false;
  if (title.includes('Launchpad')) return false;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(url)) return false;
  if (/\/c\/[0-9a-f-]{36}/i.test(url)) return true;
  if (/[?&]project=/.test(url)) return true;
  return /Antigravity/i.test(title);
}

const attached = new Map();
let lastDataSig = '';
let pendingPush = false;
let refreshing = false;

function dataSignature() {
  const sigOf = (p) => { try { const st = fs.statSync(p); return `${st.mtimeMs}:${st.size}`; } catch { return '0'; } };
  return `${sigOf(PLUGIN_CONFIG)}|${sigOf(PLUGIN_HISTORY)}|${sigOf(STATE_PATH)}|${sigOf(LIVE_PATH)}`;
}

function pushSnapshotToAll(force = false) {
  const snap = buildSnapshot();
  const body = `window.__flow_capsule_render && window.__flow_capsule_render(${JSON.stringify(snap)})`;
  for (const [, entry] of attached) {
    if (entry.closed) continue;
    entry.send('Runtime.evaluate', { expression: body, returnByValue: false }).catch(() => {});
  }
  lastDataSig = dataSignature();
}

// 一次性在某个目标页里执行表达式
function evalInTarget(wsUrl, expression, timeoutMs = 7000) {
  return new Promise((resolve) => {
    let ws;
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      try { ws && ws.close(); } catch {}
      resolve(v);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try { ws = new WebSocket(wsUrl); } catch { clearTimeout(timer); return resolve(null); }
    ws.addEventListener('open', () => {
      try { ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } })); }
      catch { clearTimeout(timer); finish(null); }
    });
    ws.addEventListener('message', (ev) => {
      try {
        const m = JSON.parse(String(ev.data));
        if (m.id === 1) { clearTimeout(timer); finish(m?.result?.result?.value ?? null); }
      } catch {}
    });
    ws.addEventListener('error', () => { clearTimeout(timer); finish(null); });
    ws.addEventListener('close', () => { clearTimeout(timer); finish(null); });
  });
}

// ---------- 后台刷新（自动读取 Flow） ----------
const HIDDEN_TAB_KEY = 'flow-capsule-refresh';

/** 找反重力内置浏览器里已登录 Google 的那个分区（hub-browser-<id>，排除 anonymous） */
function pickBrowserPartition() {
  try {
    const base = process.platform === 'win32'
      ? path.join(process.env.APPDATA || '', 'Antigravity', 'Partitions')
      : process.platform === 'darwin'
        ? path.join(HOME, 'Library', 'Application Support', 'Antigravity', 'Partitions')
        : path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'Antigravity', 'Partitions');
    if (!fs.existsSync(base)) return null;
    const dirs = fs.readdirSync(base).filter((n) => /^hub-browser-/.test(n) && n !== 'hub-browser-anonymous');
    let best = null;
    let bestSize = -1;
    for (const d of dirs) {
      let size = 0;
      for (const rel of [path.join('Network', 'Cookies'), 'Cookies', path.join('Network', 'Network Persistent State')]) {
        try { size = Math.max(size, fs.statSync(path.join(base, d, rel)).size); } catch {}
      }
      if (size > bestSize) { bestSize = size; best = d; }
    }
    return best ? `persist:${best}` : null;
  } catch { return null; }
}

async function getFlowTargets(port) {
  const targets = port ? await fetchTargets(port) : [];
  return (targets || []).filter(
    (t) => t && t.type === 'page' && t.webSocketDebuggerUrl && /^https:\/\/(flow\.google\.com|labs\.google\.com\/fx\/tools\/flow)/.test(String(t.url || '')),
  );
}

async function gatherFromTargets(flowPages, expr, timeoutMs) {
  for (const pg of flowPages) {
    const raw = await evalInTarget(pg.webSocketDebuggerUrl, expr, timeoutMs);
    if (!raw) continue;
    try { return parseFlowGather(String(raw)); } catch {}
  }
  return null;
}

function mergeParsed(a, b) {
  if (!a) return b;
  if (!b) return a;
  const uniq = (x, y) => [...new Set([...(x || []), ...(y || [])])];
  return {
    credits: b.credits !== null ? b.credits : a.credits,
    creditsReset: b.creditsReset || a.creditsReset,
    costNow: b.costNow !== null ? b.costNow : a.costNow,
    models: uniq(a.models, b.models),
    ratios: uniq(a.ratios, b.ratios).slice(0, 24),
    optionsSample: uniq(a.optionsSample, b.optionsSample).slice(0, 40),
    pageTitle: a.pageTitle || b.pageTitle || '',
    pageUrl: a.pageUrl || b.pageUrl || '',
  };
}

/**
 * 让反重力自己在后台静默开一个隐藏浏览器标签页（不显示、不抢前台、不打扰用户），
 * 打开 flow.google.com → 自动点开账号菜单读点数和重置时间 → 采集完立即销毁。
 */
async function gatherViaHiddenTab(port) {
  if (!port) return { error: '没找到反重力调试端口' };
  const targets = await fetchTargets(port);
  const mainTg = (targets || []).find((t) => isAntigravityPage(t));
  if (!mainTg) return { error: '没找到反重力主窗口' };
  const partition = pickBrowserPartition() || 'persist:hub-browser-anonymous';
  const tabKey = HIDDEN_TAB_KEY;
  const dispose = async () => {
    try {
      await evalInTarget(mainTg.webSocketDebuggerUrl,
        `(async()=>{try{const api=window.electronNative&&window.electronNative.wcvBrowser;if(api)await api.dispose(${JSON.stringify(tabKey)});return 'ok'}catch(e){return 'err:'+String(e)}})()`, 4000);
    } catch {}
  };
  try {
    await dispose();
    const beforeIds = new Set((await getFlowTargets(port)).map((t) => t.id));
    const acq = await evalInTarget(mainTg.webSocketDebuggerUrl,
      `(async()=>{try{const api=window.electronNative&&window.electronNative.wcvBrowser;if(!api)return 'no-api';const r=await api.acquire({tabKey:${JSON.stringify(tabKey)},partition:${JSON.stringify(partition)},initialUrl:'https://flow.google.com/',title:'Flow 刷新'});return 'ok:'+JSON.stringify({wc:r&&r.webContentsId,url:r&&r.url})}catch(e){return 'ERR:'+String(e)}})()`,
      15000);
    if (!acq || acq === 'no-api' || String(acq).startsWith('ERR')) {
      return { error: acq === 'no-api' ? '当前反重力版本不支持后台打开页面' : `后台打开 Flow 失败：${String(acq || '超时').slice(0, 120)}` };
    }
    let target = null;
    for (let i = 0; i < 25 && !target; i++) {
      await sleep(400);
      const list = await getFlowTargets(port);
      target = list.find((t) => !beforeIds.has(t.id) && !t.url.startsWith('about:'));
    }
    if (!target) return { error: '后台 Flow 页面没出来，稍后再点刷新' };
    let parsed = null;
    for (let i = 0; i < 8 && !parsed; i++) {
      await sleep(i === 0 ? 2500 : 1500);
      const raw = await evalInTarget(target.webSocketDebuggerUrl, FLOW_GATHER_AUTO_EXPR, 12000);
      if (!raw) continue;
      try {
        const p = parseFlowGather(String(raw));
        if (p.credits !== null || p.models.length || p.costNow !== null) parsed = p;
      } catch {}
    }
    if (!parsed) return { error: '后台 Flow 页面打开了，但没读到点数（可能没登录 Google 账号）' };
    return { parsed };
  } catch (e) {
    return { error: `后台读取出错：${String(e).slice(0, 120)}` };
  } finally {
    await dispose();
  }
}

/** 刷新：已开着的 Flow 页被动读；读不到点数或没开页面就让反重力后台静默开一个隐藏页读完即销毁 */
async function refreshFromFlow() {
  if (refreshing) return;
  refreshing = true;
  const prev = readLive();
  const nowIso = new Date().toISOString();
  try {
    const port = readCdpPort();
    let parsed = null;
    let viaHidden = false;

    const flowPages = await getFlowTargets(port);
    if (flowPages.length) parsed = await gatherFromTargets(flowPages, FLOW_GATHER_EXPR, 7000);

    if (!flowPages.length || !parsed || parsed.credits === null) {
      const auto = await gatherViaHiddenTab(port);
      if (auto && auto.parsed) {
        viaHidden = true;
        parsed = mergeParsed(parsed, auto.parsed);
        log('refresh via hidden tab ok', JSON.stringify({ credits: auto.parsed.credits, reset: auto.parsed.creditsReset, models: auto.parsed.models }));
      } else if (!parsed) {
        writeLive({ ...prev, ok: false, updatedAt: nowIso, source: null, messageKey: 'errRead', message: '' });
        pendingPush = true;
        log('refresh failed:', (auto && auto.error) || 'no data');
        return;
      }
    }

    const gotSomething = parsed.credits !== null || parsed.models.length > 0 || parsed.ratios.length > 0 || parsed.costNow !== null;
    if (!gotSomething) {
      writeLive({ ...prev, ok: false, updatedAt: nowIso, source: null, messageKey: 'errNotShown', message: '' });
      pendingPush = true;
      return;
    }
    const credits = parsed.credits !== null ? parsed.credits : (prev.credits ?? null);
    const creditsReset = parsed.creditsReset || prev.creditsReset || null;
    const live = {
      ok: true,
      updatedAt: nowIso,
      source: viaHidden ? 'hidden-tab' : 'flow-page',
      pageTitle: parsed.pageTitle,
      pageUrl: parsed.pageUrl,
      credits,
      creditsReset,
      costNow: parsed.costNow,
      models: parsed.models,
      ratios: parsed.ratios,
      optionsSample: parsed.optionsSample,
      messageKey: null,
      message: `已同步 · 剩余 ${credits ?? '未显示'} 点${creditsReset ? ' · 重置 ' + creditsReset : ''}${parsed.costNow !== null ? ' · 当前设置生成消耗 ' + parsed.costNow + ' 点' : ''}`,
    };
    writeLive(live);
    pendingPush = true;
    log('refresh ok', JSON.stringify({ via: live.source, credits: live.credits, reset: live.creditsReset, models: live.models }));
  } catch (e) {
    writeLive({ ...prev, ok: false, updatedAt: nowIso, source: null, messageKey: 'errRefresh', message: '' });
    pendingPush = true;
  } finally {
    refreshing = false;
  }
}

function handleBindingPayload(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'hello':
    case 'get':
      if (msg.locale) setHostLocale(msg.locale);
      pendingPush = true;
      if (!updateCheckOk && Date.now() - updateCheckAttempt > UPDATE_RETRY_FAILED) {
        setTimeout(() => { checkForUpdate(false).catch(() => {}); }, 80);
      }
      break;
    case 'setConfig':
      updatePluginConfig(msg.patch || {});
      log('config updated ->', JSON.stringify(msg.patch || {}));
      pendingPush = true;
      break;
    case 'saveState':
      writeCapsuleState(msg.state || msg);
      pendingPush = true;
      break;
    case 'refresh':
      refreshFromFlow().catch((e) => log('refresh err', String(e))).finally(() => { pendingPush = true; });
      break;
    case 'installUpdate':
      installUpdate().catch((e) => log('install update err', String(e)));
      break;
    default:
      break;
  }
}

function attachTarget(target) {
  const wsUrl = target.webSocketDebuggerUrl;
  if (!wsUrl || attached.has(target.id)) return;

  let msgId = 1;
  const pending = new Map();
  let closed = false;
  let ws;
  try { ws = new WebSocket(wsUrl); } catch (e) { log('ws create failed', String(e)); return; }

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      if (closed || ws.readyState !== WebSocket.OPEN) return resolve(null);
      const id = msgId++;
      const timer = setTimeout(() => { pending.delete(id); resolve(null); }, 6000);
      pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
      try { ws.send(JSON.stringify({ id, method, params })); } catch { clearTimeout(timer); pending.delete(id); resolve(null); }
    });

  const entry = { ws, closed: false, send, checkAndInject: null };
  const checkAndInject = async () => {
    try {
      const expr = `window.__flow_capsule_version === ${JSON.stringify(cachedVersion)} && !!document.getElementById(${JSON.stringify(ROOT_ID)})`;
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
      if (r?.result?.result?.value !== true) {
        await send('Runtime.evaluate', { expression: cachedInjectScript, returnByValue: true });
        log('injected ->', target.id, cachedVersion);
        pushSnapshotToAll(true);
      }
    } catch {}
  };
  entry.checkAndInject = checkAndInject;

  ws.addEventListener('open', async () => {
    log('attached:', target.id, '|', (target.title || '').slice(0, 60));
    await send('Page.enable');
    await send('Runtime.enable');
    try { await send('Runtime.addBinding', { name: '__flowCapsuleSend' }); } catch (e) { log('addBinding failed', String(e)); }
    try { await send('Page.addScriptToEvaluateOnNewDocument', { source: cachedInjectScript }); } catch {}
    const r = await send('Runtime.evaluate', { expression: cachedInjectScript, returnByValue: true });
    if (r?.result?.exceptionDetails) log('inject exception:', r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    else log('injected ->', target.id, cachedVersion);
    pushSnapshotToAll(true);
  });

  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (msg.id && pending.has(msg.id)) { const cb = pending.get(msg.id); pending.delete(msg.id); cb(msg); return; }
    if (msg.method === 'Runtime.bindingCalled' && msg.params?.name === '__flowCapsuleSend') {
      handleBindingPayload(String(msg.params.payload || ''));
      return;
    }
    if (msg.method === 'Page.frameNavigated' || msg.method === 'Page.loadEventFired' || msg.method === 'Page.domContentEventFired') {
      if (msg.params?.frame && msg.params.frame.parentId) return;
      setTimeout(() => { checkAndInject().catch(() => {}); }, 150);
    }
  });

  const onClose = () => {
    if (closed) return;
    closed = true;
    entry.closed = true;
    for (const [, cb] of pending) cb(null);
    pending.clear();
    attached.delete(target.id);
    log('detached:', target.id);
  };
  ws.addEventListener('close', onClose);
  ws.addEventListener('error', onClose);

  attached.set(target.id, entry);
}

let isSyncing = false;
let tick = 0;
async function sync() {
  if (isSyncing || updateRestarting) return;
  isSyncing = true;
  try {
    const bundleChanged = rebuildBundleIfNeeded();
    tick = (tick + 1) % 100000;

    const sig = dataSignature();
    if (bundleChanged || pendingPush || sig !== lastDataSig) {
      pendingPush = false;
      pushSnapshotToAll(bundleChanged);
    }

    const port = readCdpPort();
    if (!port) { isSyncing = false; return; }
    const targets = await fetchTargets(port);
    const alive = new Set();
    for (const t of targets) {
      if (!isAntigravityPage(t)) continue;
      alive.add(t.id);
      if (!attached.has(t.id)) attachTarget(t);
      else if (tick % 3 === 0) attached.get(t.id).checkAndInject?.().catch(() => {});
    }
    for (const [id, entry] of attached) {
      if (!alive.has(id)) { try { entry.ws.close(); } catch {} attached.delete(id); }
    }
  } catch (e) {
    log('sync error', String(e));
  } finally {
    isSyncing = false;
  }
}

rebuildBundleIfNeeded();

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  log(`daemon started pid=${process.pid} version=${cachedVersion} app=${APP_VERSION} dataDir=${DATA_DIR}`);
  try {
    const savedLocale = readJsonSafe(UI_LOCALE_PATH, null);
    if (savedLocale && savedLocale.locale) hostLocale = normalizeLocale(savedLocale.locale);
  } catch {}
  await sync();
  if (RUN_ONCE) {
    setTimeout(() => { for (const [, e] of attached) { try { e.ws.close(); } catch {} } process.exit(0); }, 1200);
  } else {
    setTimeout(() => { checkForUpdate(false).catch(() => {}); }, 2000);
    setInterval(() => { checkForUpdate(false).catch(() => {}); }, 30 * 60 * 1000);
    setInterval(() => { sync().catch(() => {}); }, 700);
  }
}