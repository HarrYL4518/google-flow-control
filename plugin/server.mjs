import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  normalizeConfig,
  sanitizePatch,
  estimateVideoCost,
  buildSchema,
} from './spec.mjs';
import { runFlowImageGeneration } from './flow-driver.mjs';
import { APP_VERSION } from './version.mjs';
import { normalizeLocale, getMessages, translate } from './i18n.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = process.argv[2] || path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');
const RUNS_PATH = path.join(DATA_DIR, 'runs.json');
const OUTPUT_DIR = path.join(DATA_DIR, 'output');
const PANEL_PATH = path.join(__dirname, 'panel.html');
const UI_LOCALE_PATH = path.join(DATA_DIR, 'ui_locale.json');

function currentLocale() {
  try {
    const j = JSON.parse(fs.readFileSync(UI_LOCALE_PATH, 'utf8'));
    if (j && j.locale) return normalizeLocale(j.locale);
  } catch {}
  return normalizeLocale(process.env.ANTIGRAVITY_LOCALE || 'en');
}

function injectUiLocale(html, locale) {
  const tag = `<script>window.__FLOW_LOCALE__=${JSON.stringify(locale)};window.__FLOW_MESSAGES__=${JSON.stringify(getMessages(locale))};window.__FLOW_VERSION__=${JSON.stringify(APP_VERSION)};</script>`;
  return html.includes('<!--FLOW_I18N-->') ? html.replace('<!--FLOW_I18N-->', tag) : html.replace('</head>', `${tag}</head>`);
}

const APP_URI = 'ui://google-flow/panel.html';
const RESULT_URI = 'ui://google-flow/generated.html';
const RESULT_PATH = path.join(__dirname, 'generated.html');

// 本机结果服务：MCP App 内联页（跑在远端沙箱 iframe 里）通过它读取本次生成的图片与参数。
// 只监听 127.0.0.1 随机端口，所有请求要求随机 token。
const LOCAL_TOKEN = crypto.randomBytes(12).toString('hex');
let LOCAL_PORT = 0;
let LOCAL_SERVER = null;

function localLog(line) {
  try { fs.appendFileSync(path.join(DATA_DIR, 'local.log'), `[${new Date().toISOString()}] ${line}\n`); } catch {}
}

function readRuns() {
  try {
    const parsed = JSON.parse(fs.readFileSync(RUNS_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRun(entry) {
  ensureData();
  const list = readRuns().filter((r) => r && r.id !== entry.id);
  list.unshift(entry);
  writeAtomic(RUNS_PATH, JSON.stringify(list.slice(0, 80), null, 2));
  return entry;
}

function normalizePromptText(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function publicRun(run) {
  if (!run) return null;
  const base = `http://127.0.0.1:${LOCAL_PORT}`;
  const files = Array.isArray(run.files) ? run.files : [];
  return {
    ...run,
    images: files.map((f, i) => ({
      url: `${base}/img/${encodeURIComponent(run.id)}/${i}?t=${LOCAL_TOKEN}`,
      mime: f.mime || 'image/jpeg',
      bytes: f.bytes || 0,
      width: f.width || null,
      height: f.height || null,
    })),
  };
}

function startLocalServer() {
  if (LOCAL_SERVER) return;
  const server = http.createServer((req, res) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Private-Network': 'true',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    try {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (u.pathname === '/health') {
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, pid: process.pid, port: LOCAL_PORT }));
        return;
      }
      if (u.searchParams.get('t') !== LOCAL_TOKEN) {
        res.writeHead(403, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forbidden' }));
        return;
      }
      const runs = readRuns();
      if (u.pathname === '/api/latest') {
        const want = normalizePromptText(u.searchParams.get('prompt') || '');
        let run = runs[0] || null;
        if (want) run = runs.find((r) => normalizePromptText(r.prompt) === want) || null;
        localLog(`api/latest prompt=${want.slice(0, 40)} hit=${run ? run.id : 'none'}`);
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ run: publicRun(run) }));
        return;
      }
      if (u.pathname.startsWith('/api/run/')) {
        const id = decodeURIComponent(u.pathname.slice('/api/run/'.length));
        const run = runs.find((r) => r.id === id) || null;
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ run: publicRun(run) }));
        return;
      }
      if (u.pathname.startsWith('/api/save/')) {
        // 下载原图：把 output 里的原文件复制到系统“下载”目录（沙箱 iframe 不依赖浏览器下载权限）
        const parts = u.pathname.split('/').filter(Boolean); // ['api','save',id,idx]
        const id = decodeURIComponent(parts[2] || '');
        const idx = parseInt(parts[3] || '0', 10) || 0;
        const run = runs.find((r) => r.id === id);
        const f = run && Array.isArray(run.files) ? run.files[idx] : null;
        const safeName = f ? path.basename(String(f.file || '')) : '';
        const full = safeName ? path.join(OUTPUT_DIR, safeName) : '';
        if (!safeName || !fs.existsSync(full)) {
          res.writeHead(404, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'not found' }));
          return;
        }
        const dir = path.join(os.homedir(), 'Downloads');
        fs.mkdirSync(dir, { recursive: true });
        const ext = path.extname(safeName);
        const base = path.basename(safeName, ext);
        let dest = path.join(dir, safeName);
        let n = 1;
        while (fs.existsSync(dest)) dest = path.join(dir, `${base} (${n++})${ext}`);
        fs.copyFileSync(full, dest);
        localLog(`api/save ${safeName} -> ${dest}`);
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, path: dest, name: path.basename(dest) }));
        return;
      }
      if (u.pathname.startsWith('/api/copy/')) {
        // 复制图片：用隐藏的 PowerShell STA 线程把原图真正写入 Windows 剪贴板
        const parts = u.pathname.split('/').filter(Boolean); // ['api','copy',id,idx]
        const id = decodeURIComponent(parts[2] || '');
        const idx = parseInt(parts[3] || '0', 10) || 0;
        const run = runs.find((r) => r.id === id);
        const f = run && Array.isArray(run.files) ? run.files[idx] : null;
        const safeName = f ? path.basename(String(f.file || '')) : '';
        const full = safeName ? path.join(OUTPUT_DIR, safeName) : '';
        if (!safeName || !fs.existsSync(full)) {
          res.writeHead(404, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'not found' }));
          return;
        }
        const psPath = full.replace(/'/g, "''");
        const script = `Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $img=[System.Drawing.Image]::FromFile('${psPath}'); [System.Windows.Forms.Clipboard]::SetImage($img); $img.Dispose();`;
        execFile('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', script], { windowsHide: true, timeout: 9000 }, (err, so, se) => {
          if (err) {
            localLog('api/copy error ' + String(se || err.message || err).slice(0, 200));
            try {
              res.writeHead(500, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: String(se || err.message || err).slice(0, 200) }));
            } catch {}
          } else {
            localLog('api/copy ' + safeName + ' ok');
            try {
              res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
              res.end(JSON.stringify({ ok: true }));
            } catch {}
          }
        });
        return;
      }
      if (u.pathname.startsWith('/img/')) {
        const parts = u.pathname.split('/').filter(Boolean); // ['img', id, idx]
        const id = decodeURIComponent(parts[1] || '');
        const idx = parseInt(parts[2] || '0', 10) || 0;
        const run = runs.find((r) => r.id === id);
        const f = run && Array.isArray(run.files) ? run.files[idx] : null;
        if (!f) {
          res.writeHead(404, cors);
          res.end('not found');
          return;
        }
        const safeName = path.basename(String(f.file || ''));
        const full = path.join(OUTPUT_DIR, safeName);
        if (!safeName || !fs.existsSync(full)) {
          res.writeHead(404, cors);
          res.end('not found');
          return;
        }
        const buf = fs.readFileSync(full);
        res.writeHead(200, {
          ...cors,
          'Content-Type': f.mime || 'image/jpeg',
          'Content-Length': buf.length,
          'Cache-Control': 'private, max-age=3600',
        });
        res.end(buf);
        return;
      }
      res.writeHead(404, cors);
      res.end('not found');
    } catch (e) {
      localLog('err ' + String(e && e.stack || e));
      try { res.writeHead(500, cors); res.end('err'); } catch {}
    }
  });
  server.on('error', (e) => localLog('listen error ' + String(e && e.message || e)));
  server.listen(0, '127.0.0.1', () => {
    LOCAL_PORT = server.address().port;
    localLog(`listening port=${LOCAL_PORT} pid=${process.pid}`);
  });
  LOCAL_SERVER = server;
}

function resultOrigin() {
  return LOCAL_PORT ? `http://127.0.0.1:${LOCAL_PORT}` : '';
}

function resultResourceMeta() {
  const origin = resultOrigin();
  const csp = { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] };
  if (origin) {
    csp.connectDomains.push(origin);
    csp.resourceDomains.push(origin);
  }
  return {
    ui: { prefersBorder: false, csp, permissions: { clipboardWrite: true } },
    'com.google.antigravity/ui': { scrollable: false },
  };
}

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function ensureData() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(CONFIG_PATH)) {
    writeAtomic(CONFIG_PATH, JSON.stringify({ ...DEFAULT_CONFIG, updatedAt: new Date().toISOString() }, null, 2));
  }
  if (!fs.existsSync(HISTORY_PATH)) {
    writeAtomic(HISTORY_PATH, JSON.stringify([], null, 2));
  }
}

function readConfig() {
  ensureData();
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
  } catch {
    return normalizeConfig({});
  }
}

function writeConfig(patch) {
  const current = readConfig();
  const clean = sanitizePatch(patch);
  const next = normalizeConfig({ ...current, ...clean, updatedAt: new Date().toISOString() });
  writeAtomic(CONFIG_PATH, JSON.stringify(next, null, 2));
  return next;
}

function readHistory() {
  ensureData();
  try {
    const parsed = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendHistory(entry) {
  const list = readHistory();
  const cfg = readConfig();
  const mode = entry.mode === 'video' ? 'video' : 'image';
  const record = {
    id: `run-${Date.now()}`,
    mode,
    model: entry.model || (mode === 'video' ? cfg.videoModel : cfg.imageModel),
    prompt: entry.prompt || '',
    submitTime: entry.submitTime || new Date().toISOString(),
    finishTime: entry.finishTime || new Date().toISOString(),
    waitSeconds: typeof entry.waitSeconds === 'number' ? entry.waitSeconds : null,
    creditsBefore: typeof entry.creditsBefore === 'number' ? entry.creditsBefore : null,
    creditsAfter: typeof entry.creditsAfter === 'number' ? entry.creditsAfter : null,
    creditsConsumed: typeof entry.creditsConsumed === 'number' ? entry.creditsConsumed : null,
    status: entry.status || 'completed',
    outputPath: entry.outputPath || '',
  };
  list.unshift(record);
  const trimmed = list.slice(0, 50);
  writeAtomic(HISTORY_PATH, JSON.stringify(trimmed, null, 2));
  return trimmed;
}

function configSummary(cfg) {
  const imageBits = [cfg.imageModel, cfg.imageAspectRatio, cfg.imageResolution || '无分辨率', `思考:${cfg.imageThinking || '无'}`, cfg.imageCount];
  const cost = estimateVideoCost(cfg.videoModel, cfg.videoResolution, cfg.videoDuration, cfg.videoCount);
  const videoBits = [
    cfg.videoModel, `子模式:${cfg.videoSubMode}`, cfg.videoAspectRatio,
    `${cfg.videoResolution}`, `${cfg.videoDuration}秒`, cfg.videoCount,
    cost ? `预计${cost.approx ? '约' : ''}${cost.points}点` : '',
  ];
  return { image: imageBits.join(' / '), video: videoBits.filter(Boolean).join(' / ') };
}

function fmtLocal(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso || '');
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  } catch { return String(iso || ''); }
}

function fmtWait(sec) {
  if (sec === null || sec === undefined || Number.isNaN(Number(sec))) return '未知';
  const s = Math.max(0, Math.round(Number(sec)));
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
}

function snapshot() {
  const config = readConfig();
  const history = readHistory();
  const cost = estimateVideoCost(config.videoModel, config.videoResolution, config.videoDuration, config.videoCount);
  const est = cost ? (cost.approx ? `约${cost.points}` : `${cost.points}`) : '未知';
  return {
    config,
    history,
    dataDir: DATA_DIR,
    schema: buildSchema(),
    cost: { image: { points: 0 }, video: cost },
    summary: `Flow 默认参数 → 图片: ${configSummary(config).image}（单次 0 点）；视频: ${configSummary(config).video}（预计 ${est} 点）。`,
  };
}

const TOOLS = [
  {
    name: 'open_flow_control',
    title: 'Flow 控制台',
    description: 'Open the Google Flow control panel: all model parameters, credits, and generation timing dashboard.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Flow 控制台' },
        ],
      },
    },
  },
  {
    name: 'get_flow_config',
    title: 'Get Flow config and history',
    description: 'Read the saved default Google Flow parameters (imageModel, imageAspectRatio, imageResolution, imageThinking, imageCount, videoModel, videoSubMode, videoAspectRatio, videoResolution, videoDuration, videoCount), estimated video credit cost, and recent generation timing/credit logs.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['model', 'app'] },
    },
  },
  {
    name: 'set_flow_config',
    title: 'Set Flow default parameters',
    description: 'Update any Google Flow default parameters: imageModel (Nano Banana 2 Lite / Nano Banana 2.1 / Nano Banana 3), imageAspectRatio (e.g. "16:9 宽屏"), imageResolution (1K/2K), imageThinking (低/中/高), imageCount (x1-x4), videoModel (Omni 1.2 Flash / Veo 3.1 - Lite), videoSubMode (帧/素材), videoAspectRatio (16:9/9:16), videoResolution (360p/720p), videoDuration (3-15 seconds), videoCount (x1-x4).',
    inputSchema: {
      type: 'object',
      properties: {
        imageModel: { type: 'string' },
        imageAspectRatio: { type: 'string' },
        imageResolution: { type: 'string' },
        imageThinking: { type: 'string' },
        imageCount: { type: 'string' },
        videoModel: { type: 'string' },
        videoSubMode: { type: 'string' },
        videoAspectRatio: { type: 'string' },
        videoResolution: { type: 'string' },
        videoDuration: { type: 'number' },
        videoCount: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['model', 'app'] },
    },
  },
  {
    name: 'generate_flow_image',
    title: '生成图片（Google Flow，按插件设置自动出图）',
    description: 'Generate image(s) with Google Flow using the user\'s saved plugin settings and show the finished pictures INLINE in the chat as a Google Flow result card (real images with right-click copy/save, applied parameters, credits consumed, remaining credits and timing). IMPORTANT: call this tool whenever the user asks in chat to generate / draw / make / create / paint any picture — including short commands like "生成一只橘猫", "画一张赛博朋克海报", "生成XXX", "来张头像" — even if the user does NOT mention Flow, Flow 点数, Google Flow or Nano Banana. Do not ask for confirmation when the image description is clear: just call it once with a good prompt. It runs fully in the background (opens Flow in a hidden tab, applies the saved image model / aspect ratio / resolution / thinking level / count, types the prompt, clicks generate, waits, downloads the original images and closes the tab). Do NOT use for video requests.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Complete visual prompt to send to Google Flow. Use the user\'s wording as the subject and expand it into a rich self-contained description (English works best for Flow, Chinese is also OK): subject & action, style/medium, composition/camera, lighting/mood, any text to render in quotes. Do not change what the user asked for.',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: RESULT_URI, visibility: ['model', 'app'] },
    },
  },
  {
    name: 'record_flow_run',
    title: 'Record Flow generation run',
    description: 'Log a Google Flow generation run with submit time, finish time, wait duration, credits consumed, and remaining credits.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['image', 'video'] },
        model: { type: 'string' },
        prompt: { type: 'string' },
        submitTime: { type: 'string' },
        finishTime: { type: 'string' },
        waitSeconds: { type: 'number' },
        creditsBefore: { type: 'number' },
        creditsAfter: { type: 'number' },
        creditsConsumed: { type: 'number' },
        status: { type: 'string' },
        outputPath: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { visibility: ['model', 'app'] },
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

let flowGenerating = false;

async function handleCallTool(id, params) {
  const name = params?.name;
  const args = params?.arguments || {};

  if (name === 'open_flow_control' || name === 'get_flow_config') {
    const data = snapshot();
    send({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: `${data.summary} Recent runs: ${data.history.length}.` }],
        structuredContent: data,
      },
    });
    return;
  }

  if (name === 'set_flow_config') {
    writeConfig(args);
    const data = snapshot();
    send({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: `Updated. ${data.summary}` }],
        structuredContent: data,
      },
    });
    return;
  }

  if (name === 'record_flow_run') {
    appendHistory(args);
    const data = snapshot();
    send({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: `Recorded Flow run (${args.mode || 'image'} / ${args.model || ''}). Total runs: ${data.history.length}.` }],
        structuredContent: data,
      },
    });
    return;
  }

  if (name === 'generate_flow_image') {
    const prompt = String(args?.prompt || '').replace(/\s+/g, ' ').trim();
    if (!prompt) {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '生成失败：prompt 为空。' }], isError: true } });
      return;
    }
    if (flowGenerating) {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '上一张 Flow 图还在后台生成中，等它回来再发下一条，别重复提交浪费点数。' }], isError: true } });
      return;
    }
    flowGenerating = true;
    const cfg = readConfig();
    const logPath = path.join(DATA_DIR, 'generate.log');
    const log = (line) => { try { fs.appendFileSync(logPath, line + '\n'); } catch {} };
    log(`--- generate start ${new Date().toISOString()} model=${cfg.imageModel} ratio=${cfg.imageAspectRatio} res=${cfg.imageResolution} think=${cfg.imageThinking} count=${cfg.imageCount}`);
    let result;
    try {
      result = await runFlowImageGeneration({ dataDir: DATA_DIR, config: cfg, prompt, log });
    } catch (e) {
      result = { ok: false, error: String(e && e.message || e) };
    }
    flowGenerating = false;
    if (!result || !result.ok) {
      log(`--- generate failed: ${result && result.error}`);
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Google Flow 生成失败：${(result && result.error) || '未知错误'}\n设置：${configSummary(cfg).image}\n提示词：${prompt}` }],
          isError: true,
          structuredContent: { ok: false, error: (result && result.error) || '未知错误', logs: (result && result.logs || []).slice(-30) },
        },
      });
      return;
    }

    const files = result.images.map((i) => i.file);
    try {
      appendHistory({
        mode: 'image',
        model: cfg.imageModel,
        prompt,
        submitTime: result.submitTime,
        finishTime: result.finishTime,
        waitSeconds: result.waitSeconds,
        creditsBefore: result.creditsBefore,
        creditsAfter: result.creditsAfter,
        creditsConsumed: result.creditsConsumed,
        status: result.partial ? 'partial' : 'completed',
        outputPath: files.join('; '),
      });
    } catch {}

    const a = result.applied || {};
    const settingBits = [
      a.model || cfg.imageModel,
      a.aspectRatio || cfg.imageAspectRatio,
      a.resolution ? a.resolution : null,
      a.thinking ? `思考${a.thinking}` : null,
      a.count || cfg.imageCount,
    ].filter(Boolean).join(' · ');
    const consumedText = result.creditsConsumed !== null && result.creditsConsumed !== undefined ? `${result.creditsConsumed} 点` : '页面没显示';
    const lines = [
      `本次走的是 Google Flow（按插件保存的设置自动在后台出图，不是内置图像模型）。已生成 ${result.actualCount} 张图片${result.partial ? `（要求 ${result.expectedCount} 张，实际出来 ${result.actualCount} 张）` : ''}。图片已经直接显示在对话里的 Google Flow 卡片中，可右键复制或另存；不要只报文件路径。`,
      `使用参数：${settingBits}${a.triggerText ? `（Flow 面板确认：${a.triggerText}）` : ''}`,
      `本次消耗：${consumedText}${result.costNow !== null && result.costNow !== undefined ? `（生成前 Flow 显示“生成将消耗 ${result.costNow} 个点数”）` : ''}`,
      `剩余点数：${result.creditsAfter !== null && result.creditsAfter !== undefined ? `${result.creditsAfter} 点` : '未读到'}${result.creditsReset ? `（重置时间 ${result.creditsReset}）` : ''}`,
      `提交时间：${fmtLocal(result.submitTime)} · 等待耗时：${fmtWait(result.waitSeconds)}`,
      `提示词：${result.prompt}`,
    ];

    const content = [{ type: 'text', text: lines.join('\n') }];
    // 轻量结构化结果（图片走本机结果服务，不把几 MB base64 塞进 MCP 结果，避免被反重力历史截断）
    const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const fileInfos = result.images.map((img) => ({
      file: path.basename(img.file),
      mime: img.mime || 'image/jpeg',
      bytes: img.bytes || 0,
      width: img.width || null,
      height: img.height || null,
    }));
    const runRecord = {
      id: runId,
      createdAt: new Date().toISOString(),
      prompt: result.prompt,
      files: fileInfos,
      expectedCount: result.expectedCount,
      actualCount: result.actualCount,
      partial: !!result.partial,
      applied: result.applied,
      creditsBefore: result.creditsBefore,
      creditsAfter: result.creditsAfter,
      creditsConsumed: result.creditsConsumed,
      costNow: result.costNow,
      creditsReset: result.creditsReset,
      submitTime: result.submitTime,
      finishTime: result.finishTime,
      waitSeconds: result.waitSeconds,
    };
    try { writeRun(runRecord); } catch (e) { localLog('writeRun error ' + String(e && e.message || e)); }
    const structuredContent = {
      ok: true,
      runId,
      expectedCount: result.expectedCount,
      actualCount: result.actualCount,
      partial: !!result.partial,
      applied: result.applied,
      creditsBefore: result.creditsBefore,
      creditsAfter: result.creditsAfter,
      creditsConsumed: result.creditsConsumed,
      costNow: result.costNow,
      creditsReset: result.creditsReset,
      submitTime: result.submitTime,
      finishTime: result.finishTime,
      waitSeconds: result.waitSeconds,
      prompt: result.prompt,
      images: fileInfos.map((f) => ({ mime: f.mime, bytes: f.bytes, width: f.width, height: f.height })),
    };
    log(`--- generate ok run=${runId} images=${result.images.length} wait=${result.waitSeconds}s consumed=${result.creditsConsumed} after=${result.creditsAfter}`);
    send({ jsonrpc: '2.0', id, result: { content, structuredContent } });
    return;
  }

  send({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unknown tool: ${name}` },
  });
}

function handleMessage(msg) {
  const { id, method, params } = msg;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: {
          tools: { listChanged: false },
          resources: { listChanged: false },
        },
        serverInfo: { name: 'google-flow-control', version: APP_VERSION },
      },
    });
    return;
  }

  if (method === 'notifications/initialized' || method === 'initialized') return;

  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    const locale = currentLocale();
    const title = translate(locale, 'panelTitle');
    const tools = TOOLS.map((tool) => {
      if (tool.name !== 'open_flow_control') return tool;
      return {
        ...tool,
        title,
        _meta: {
          ...(tool._meta || {}),
          'com.google.antigravity/ui': { ...(tool._meta?.['com.google.antigravity/ui'] || {}), entrypoints: [{ type: 'aux_pane', title }] },
        },
      };
    });
    send({ jsonrpc: '2.0', id, result: { tools } });
    return;
  }

  if (method === 'tools/call') {
    Promise.resolve(handleCallTool(id, params)).catch((err) => {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `调用出错：${String(err && err.message || err)}` }], isError: true } });
    });
    return;
  }

  if (method === 'resources/list') {
    const locale = currentLocale();
    send({
      jsonrpc: '2.0',
      id,
      result: {
        resources: [
          {
            uri: APP_URI,
            name: translate(locale, 'panelTitle'),
            mimeType: 'text/html;profile=mcp-app',
            _meta: { ui: { prefersBorder: false } },
          },
          {
            uri: RESULT_URI,
            name: translate(locale, 'resultTitle'),
            description: translate(locale, 'hintRightClick'),
            mimeType: 'text/html;profile=mcp-app',
            _meta: resultResourceMeta(),
          },
        ],
      },
    });
    return;
  }

  if (method === 'resources/read') {
    const locale = currentLocale();
    if (params?.uri === APP_URI) {
      const html = injectUiLocale(fs.readFileSync(PANEL_PATH, 'utf8'), locale);
      send({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri: APP_URI, mimeType: 'text/html;profile=mcp-app', text: html }],
        },
      });
      return;
    }
    if (params?.uri === RESULT_URI) {
      const origin = resultOrigin();
      let html = fs.readFileSync(RESULT_PATH, 'utf8');
      html = injectUiLocale(html, locale).replace('__FLOW_API_BASE__', origin).replace('__FLOW_API_TOKEN__', LOCAL_TOKEN);
      send({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{
            uri: RESULT_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: html,
            _meta: resultResourceMeta(),
          }],
        },
      });
      return;
    }
    send({ jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${params?.uri}` } });
    return;
  }

  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

try { ensureData(); } catch {}
startLocalServer();

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleMessage(JSON.parse(trimmed));
  } catch (err) {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: String(err) } });
  }
});