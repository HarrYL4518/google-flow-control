#!/usr/bin/env node
/**
 * Flow Capsule · 安装器
 *   node install.mjs doctor    环境体检（node / 调试端口 / 目标窗口 / 数据文件）
 *   node install.mjs install   安装开机自启并立即启动守护进程
 *   node install.mjs start     仅启动守护进程
 *   node install.mjs stop      停止守护进程
 *   node install.mjs uninstall 停止、移除自启、清理已注入的界面
 *   node install.mjs status    查看运行状态
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.dirname(__filename);
const DAEMON = path.join(ROOT, 'daemon.mjs');
const PID_PATH = path.join(os.tmpdir(), 'flow-capsule-daemon.pid');
const HOME = os.homedir();
const DATA_DIR = path.join(HOME, '.gemini', 'antigravity', 'plugin_data', 'google-flow-control');
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_VALUE = 'FlowCapsuleDaemon';
const STARTUP_VBS = 'FlowCapsuleDaemon.vbs';

function portFile() {
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort');
  if (process.platform === 'darwin') return path.join(HOME, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'Antigravity', 'DevToolsActivePort');
}
function readPort() {
  try {
    const first = fs.readFileSync(portFile(), 'utf8').trim().split(/\r?\n/)[0];
    const p = parseInt(first, 10);
    return Number.isFinite(p) && p > 0 ? p : 0;
  } catch { return 0; }
}
function fetchJson(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 1800 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}
async function listTargets() {
  const port = readPort();
  if (!port) return { port: 0, targets: [] };
  const list = await fetchJson(`http://127.0.0.1:${port}/json/list`);
  const targets = Array.isArray(list)
    ? list.filter((t) => t && t.type === 'page' && t.webSocketDebuggerUrl && /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(String(t.url || '')) && /(\/c\/[0-9a-f-]{36}|[?&]project=)/i.test(String(t.url || '')))
    : [];
  return { port, targets };
}
function readPid() {
  try { const n = parseInt(fs.readFileSync(PID_PATH, 'utf8').trim(), 10); return Number.isFinite(n) ? n : 0; } catch { return 0; }
}
function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function doctor() {
  console.log('== Flow Capsule doctor ==');
  const major = parseInt(process.versions.node.split('.')[0], 10);
  console.log(`node: ${process.version} ${major >= 22 ? 'OK' : '需要 >= 22.13'}`);
  console.log(`WebSocket/fetch 内置: ${typeof WebSocket === 'function' && typeof fetch === 'function' ? 'OK' : '缺失'}`);
  console.log(`安装目录: ${ROOT}`);
  const { port, targets } = await listTargets();
  console.log(`调试端口: ${port || '未找到'} (${portFile()})`);
  console.log(`匹配的 Antigravity 窗口: ${targets.length}`);
  for (const t of targets) console.log(`  - ${t.title}`);
  for (const f of ['config.json', 'history.json']) {
    const p = path.join(DATA_DIR, f);
    console.log(`插件数据 ${f}: ${fs.existsSync(p) ? 'OK' : '缺失'} (${p})`);
  }
  const pid = readPid();
  console.log(`守护进程: ${pid && pidAlive(pid) ? '运行中 pid=' + pid : '未运行'}`);
}

function writeVbs(nodeExe) {
  const localVbs = path.join(ROOT, STARTUP_VBS);
  const content = `\uFEFFSet WshShell = CreateObject("WScript.Shell")\r\nWshShell.Run """${nodeExe}"" ""${DAEMON}""", 0, False\r\n`;
  fs.writeFileSync(localVbs, content, 'utf16le');
  return localVbs;
}

function setupAutostart(nodeExe) {
  if (process.platform !== 'win32') {
    console.log('非 Windows，跳过开机自启配置（macOS/Linux 可自行用 launchd/systemd 运行 daemon.mjs）');
    return;
  }
  const localVbs = writeVbs(nodeExe);
  const startupDir = path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  fs.mkdirSync(startupDir, { recursive: true });
  const startupVbs = path.join(startupDir, STARTUP_VBS);
  fs.copyFileSync(localVbs, startupVbs);
  const cmd = `wscript.exe //B //NoLogo "${localVbs}"`;
  spawnSync('reg', ['add', RUN_KEY, '/v', RUN_VALUE, '/t', 'REG_SZ', '/d', cmd, '/f'], { stdio: 'ignore' });
  console.log(`自启已配置: ${startupVbs}`);
  console.log(`注册表 Run: ${RUN_KEY}\\${RUN_VALUE}`);
}

function stopDaemon() {
  const pid = readPid();
  if (pid && pidAlive(pid)) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      try { process.kill(pid, 'SIGTERM'); } catch {}
    }
    console.log(`已停止守护进程 pid=${pid}`);
  } else {
    console.log('守护进程未在运行');
  }
  try { fs.unlinkSync(PID_PATH); } catch {}
}

async function startDaemon(nodeExe, quiet) {
  const child = spawn(nodeExe, [DAEMON], { detached: true, stdio: 'ignore', windowsHide: true, cwd: ROOT });
  child.unref();
  await sleep(1600);
  const pid = readPid();
  const alive = pid && pidAlive(pid);
  if (!quiet) console.log(alive ? `守护进程已启动 pid=${pid}` : '守护进程启动失败，查看 daemon.log');
  return alive;
}

async function disposeInjected() {
  const { targets } = await listTargets();
  if (!targets.length) return;
  await new Promise((resolve) => {
    let done = 0;
    for (const t of targets) {
      let ws;
      try { ws = new WebSocket(t.webSocketDebuggerUrl); } catch { done++; continue; }
      const finish = () => { try { ws.close(); } catch {} if (++done >= targets.length) resolve(); };
      ws.addEventListener('open', () => {
        try {
          ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'window.__flow_capsule_dispose && window.__flow_capsule_dispose()' } }));
        } catch {}
        setTimeout(finish, 400);
      });
      ws.addEventListener('error', finish);
      setTimeout(finish, 1500);
    }
  });
}

async function status() {
  const pid = readPid();
  const alive = pid && pidAlive(pid);
  const { port, targets } = await listTargets();
  console.log(`守护进程: ${alive ? '运行中 pid=' + pid : '未运行'}`);
  console.log(`调试端口: ${port || '未找到'} | Antigravity 窗口: ${targets.length}`);
  const logPath = path.join(ROOT, 'daemon.log');
  if (fs.existsSync(logPath)) {
    const lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/);
    console.log('最近日志:');
    for (const l of lines.slice(-4)) console.log('  ' + l);
  }
}

const cmd = (process.argv[2] || 'status').toLowerCase();
const nodeExe = process.env.FLOW_CAPSULE_NODE || process.execPath;

if (cmd === 'doctor') await doctor();
else if (cmd === 'install') {
  await doctor();
  stopDaemon();
  await sleep(400);
  setupAutostart(nodeExe);
  const ok = await startDaemon(nodeExe);
  process.exit(ok ? 0 : 1);
} else if (cmd === 'start') {
  const pid = readPid();
  if (pid && pidAlive(pid)) console.log(`守护进程已在运行 pid=${pid}`);
  else await startDaemon(nodeExe);
} else if (cmd === 'stop') {
  stopDaemon();
} else if (cmd === 'uninstall') {
  stopDaemon();
  if (process.platform === 'win32') {
    const startupVbs = path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', STARTUP_VBS);
    try { if (fs.existsSync(startupVbs)) fs.unlinkSync(startupVbs); } catch {}
    try { const localVbs = path.join(ROOT, STARTUP_VBS); if (fs.existsSync(localVbs)) fs.unlinkSync(localVbs); } catch {}
    spawnSync('reg', ['delete', RUN_KEY, '/v', RUN_VALUE, '/f'], { stdio: 'ignore' });
  }
  await disposeInjected();
  console.log('已卸载自启并移除界面胶囊（程序文件保留在当前目录）');
} else if (cmd === 'status') {
  await status();
} else {
  console.log('用法: node install.mjs [doctor|install|start|stop|uninstall|status]');
}