/**
 * Flow 图片生成驱动（供 server.mjs 调用）
 * 在反重力后台隐藏标签页里打开 Google Flow 项目页 → 按插件保存的参数设置 Flow 面板 →
 * 输入提示词 → 真实鼠标点击生成 → 等出图 → 取原图存盘 → 读扣点前后 → 销毁隐藏页。
 * 不占用前台窗口、不需要用户手动打开 Flow。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { IMAGE_MODELS } from './spec.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 默认温和拟人：所有操作停顿在区间内随机，避免固定毫秒节奏；状态轮询仍由页面条件决定。
const randBetween = (min, max) => min + Math.random() * (max - min);
const humanSleep = async (min, max) => sleep(Math.round(randBetween(min, max)));
const TAB_KEY = 'flow-capsule-generate';
const TITLE = 'Flow 图片生成';
const FLOW_URL_RE = /^https:\/\/(flow\.google\.com|labs\.google\.com\/fx\/tools\/flow)/;

function portFile() {
  if (process.platform === 'win32') return path.join(process.env.APPDATA || '', 'Antigravity', 'DevToolsActivePort');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Antigravity', 'DevToolsActivePort');
}

function readPort() {
  try {
    const first = fs.readFileSync(portFile(), 'utf8').trim().split(/\r?\n/)[0];
    const p = parseInt(first, 10);
    return Number.isFinite(p) ? p : null;
  } catch { return null; }
}

async function listTargets(port) {
  const r = await fetch(`http://127.0.0.1:${port}/json/list`);
  return r.json();
}

function pickBrowserPartition() {
  try {
    const base = path.join(process.env.APPDATA || '', 'Antigravity', 'Partitions');
    if (!fs.existsSync(base)) return null;
    const dirs = fs.readdirSync(base).filter((n) => /^hub-browser-/.test(n) && n !== 'hub-browser-anonymous');
    let best = null, bestSize = -1;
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

class CdpSession {
  constructor(wsUrl, label) {
    this.wsUrl = wsUrl;
    this.label = label || 'cdp';
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.closed = false;
    this.closing = false;
    this._opening = null;
  }
  async open(timeoutMs = 8000) {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error(`${this.label} 连接超时`)); }, timeoutMs);
      ws.addEventListener('open', () => { clearTimeout(timer); this.closed = false; resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`${this.label} WebSocket 连接失败`)); }, { once: true });
      ws.addEventListener('message', (ev) => {
        let m; try { m = JSON.parse(String(ev.data)); } catch { return; }
        if (m.id && this.pending.has(m.id)) {
          const p = this.pending.get(m.id); this.pending.delete(m.id); p.resolve(m);
        }
      });
      ws.addEventListener('close', () => {
        this.closed = true;
        for (const [, p] of this.pending) p.reject(new Error(`${this.label} 连接已关闭`));
        this.pending.clear();
      });
    });
    return this;
  }
  async ensureOpen() {
    if (this.closing) throw new Error(`${this.label} 连接已关闭`);
    if (this.ws && this.ws.readyState === 1 && !this.closed) return;
    if (!this._opening) {
      this._opening = this.open().finally(() => { this._opening = null; });
    }
    await this._opening;
  }
  send(method, params = {}, timeoutMs = 20000) {
    return this.ensureOpen().then(() => new Promise((resolve, reject) => {
      if (this.closing) { reject(new Error(`${this.label} 连接已关闭`)); return; }
      const id = ++this.seq;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${this.label} ${method} 超时`)); }, timeoutMs);
      this.pending.set(id, { resolve: (m) => { clearTimeout(timer); resolve(m); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.ws.send(JSON.stringify({ id, method, params }));
    }));
  }
  async eval(expression, timeoutMs = 20000) {
    const m = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, timeoutMs);
    if (m.error) throw new Error(`${this.label} eval: ${m.error.message || JSON.stringify(m.error)}`);
    const d = m.result || {};
    const r = d.result;
    if (d.exceptionDetails) {
      const msg = (r && r.description) || d.exceptionDetails.text || 'JS 异常';
      throw new Error(`${this.label} 页面脚本异常: ${String(msg).slice(0, 300)}`);
    }
    if (r && r.subtype === 'error') throw new Error(`${this.label} 页面脚本错误: ${String(r.description || '').slice(0, 300)}`);
    return r ? r.value : undefined;
  }
  close() { this.closing = true; try { this.ws && this.ws.close(); } catch {} }
}

function evalJson(session, expr, timeoutMs) {
  return session.eval(expr, timeoutMs).then((v) => {
    if (typeof v !== 'string') throw new Error('页面返回不是字符串: ' + String(v).slice(0, 120));
    return JSON.parse(v);
  });
}

// ---------- 隐藏标签页 ----------
async function acquireHiddenTab(port, log, startUrl) {
  const targets0 = await listTargets(port);
  const mainTg = targets0.find((t) => t.type === 'page' && /^http:\/\/127\.0\.0\.1/.test(t.url || ''));
  if (!mainTg) throw new Error('没找到反重力主窗口（调试端口里没有主页面）');
  const main = await new CdpSession(mainTg.webSocketDebuggerUrl, 'main').open();

  // 清理上次可能残留的同名隐藏页
  try {
    await main.eval(`(async()=>{try{const api=window.electronNative&&window.electronNative.wcvBrowser;if(api)await api.dispose(${JSON.stringify(TAB_KEY)});return 'ok'}catch(e){return 'err:'+e}})()`, 6000);
  } catch {}

  const beforeIds = new Set(targets0.filter((t) => t.type === 'page' && FLOW_URL_RE.test(t.url || '')).map((t) => t.id));
  const partition = pickBrowserPartition() || 'persist:hub-browser-anonymous';
  const targetStartUrl = startUrl || 'https://flow.google.com/';
  const acq = await main.eval(`(async()=>{try{const api=window.electronNative&&window.electronNative.wcvBrowser;if(!api)return 'no-api';const r=await api.acquire({tabKey:${JSON.stringify(TAB_KEY)},partition:${JSON.stringify(partition)},initialUrl:${JSON.stringify(targetStartUrl)},title:${JSON.stringify(TITLE)}});return 'ok:'+JSON.stringify({url:r&&r.url,wc:r&&r.webContentsId})}catch(e){return 'ERR:'+String(e)}})()`, 25000);
  if (!acq || acq === 'no-api' || String(acq).startsWith('ERR')) {
    main.close();
    throw new Error(acq === 'no-api' ? '当前反重力版本不支持后台打开网页（electronNative.wcvBrowser 不存在）' : `后台打开 Flow 失败：${String(acq || '超时').slice(0, 160)}`);
  }
  log && log('acquired: ' + acq);

  let target = null;
  let otherNew = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 30000 && !target) {
    await humanSleep(380, 650);
    let list = [];
    try { list = await listTargets(port); } catch {}
    const fresh = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl && !beforeIds.has(t.id));
    target = fresh.find((t) => FLOW_URL_RE.test(t.url || ''));
    if (!target) {
      const login = fresh.find((t) => /accounts\.google\.com|google\.com\/signin|consent\./i.test(t.url || ''));
      if (login) {
        main.close();
        throw new Error('后台打开的 Google Flow 还没登录（跳到了 Google 登录页）。请先在反重力内置浏览器里登录一次 Google Flow，再回来重试');
      }
      if (fresh.length) otherNew = fresh[0];
    }
  }
  if (!target) {
    main.close();
    throw new Error(`后台 Flow 页面没打开（30 秒内没有出现页面${otherNew ? '，当前打开的是 ' + String(otherNew.url || '').slice(0, 80) : ''}）`);
  }
  // 等页面标题/地址稳定（避免在导航/渲染进程切换中途连上 CDP）
  const tReady = Date.now();
  while (Date.now() - tReady < 20000) {
    let cur = null;
    try { const l = await listTargets(port); cur = l.find((t) => t.id === target.id); } catch {}
    if (cur && cur.title && cur.title !== 'about:blank' && FLOW_URL_RE.test(cur.url || '')) break;
    await humanSleep(320, 520);
  }
  await humanSleep(480, 760);
  return { main, target };
}

async function releaseTab(main) {
  if (!main) return;
  try {
    await main.eval(`(async()=>{try{const api=window.electronNative&&window.electronNative.wcvBrowser;if(api)await api.dispose(${JSON.stringify(TAB_KEY)});return 'ok'}catch(e){return 'err:'+e}})()`, 6000);
  } catch {}
  try { main.close(); } catch {}
}

// ---------- 页面读取小工具 ----------
function parseCreditsText(text) {
  const s = String(text || '');
  const cm = s.match(/([\d][\d,]{0,9})\s*个?\s*Google Flow\s*点数/);
  const rm = s.match(/重置时间\s*[：:]?\s*([0-9]{1,2}\s*月\s*[0-9]{1,2}\s*日[^\n)）]{0,16})/);
  return {
    credits: cm ? parseInt(cm[1].replace(/,/g, ''), 10) : null,
    reset: rm ? rm[1].trim() : null,
  };
}

async function readCredits(cdp) {
  try {
    const raw = await cdp.eval(`(async()=>{
      const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
      const hp=(a,b)=>sleep(Math.round(a+Math.random()*(b-a)));
      try{
        const btn=document.querySelector('.header-user-button');
        if(!btn) return JSON.stringify({err:'找不到账号按钮'});
        await hp(260,620);
        btn.click(); await hp(680,1150);
        let t=document.body.innerText;
        if(!/Google Flow\\s*点数/.test(t)){ await hp(620,1050); t=document.body.innerText; }
        document.body.click();
        const bd=document.querySelector('.cdk-overlay-backdrop');
        if(bd) bd.click();
        document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        await hp(260,460);
        return JSON.stringify({text:t});
      }catch(e){return JSON.stringify({err:String(e)})}
    })()`, 12000);
    const o = JSON.parse(raw);
    if (o.err) return { credits: null, reset: null, err: o.err };
    const p = parseCreditsText(o.text);
    return { credits: p.credits, reset: p.reset, err: null };
  } catch (e) {
    return { credits: null, reset: null, err: String(e).slice(0, 160) };
  }
}

// 让隐藏页以“活动页”身份加载，避免后台节流把冷启动拖到 50s+
async function wakeHiddenPage(cdp) {
  try { await cdp.send('Page.bringToFront', {}, 4000); } catch {}
  try { await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, 4000); } catch {}
  try { await cdp.send('Page.setWebLifecycleState', { state: 'active' }, 4000); } catch {}
}

async function waitFlowReady(cdp, timeoutMs = 40000) {
  await wakeHiddenPage(cdp);
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    let s;
    try {
      s = await evalJson(cdp, `(()=>{try{
        const pm=document.querySelector('.ProseMirror');
        const st=document.querySelector('.settings-trigger-button');
        const home=document.querySelector('.projects-grid-new-project-button');
        const body=document.body?document.body.innerText:'';
        return JSON.stringify({href:location.href,title:document.title,ready:!!(pm&&st),home:!!home,loggedOut:location.href.includes('accounts.google.com')||location.href.includes('signin'),bodyLen:body.length});
      }catch(e){return JSON.stringify({err:String(e)})}})()`, 10000);
    } catch (e) { s = { err: String(e) }; }
    last = s;
    if (s.ready || s.home) return s;
    if (s.loggedOut) throw new Error('Flow 页面显示未登录，请先在反重力内置浏览器里登录 Google 账号');
    await humanSleep(720, 1080);
  }
  throw new Error(`Flow 页面没有就绪（当前 ${String(last && last.href || '').slice(0, 80)}${last && last.err ? '，' + String(last.err).slice(0, 120) : ''}）`);
}

async function ensureProjectPage(cdp, dataDir, log) {
  let st = null;
  try {
    st = await waitFlowReady(cdp, 120000);
  } catch (e) {
    const msg = String(e && e.message || e);
    if (/未登录/.test(msg)) throw e;
    // 保存的项目地址可能失效或页面改版：回到 Flow 首页再进/新建项目
    log && log('项目页没就绪，回 Flow 首页重试: ' + msg.slice(0, 80));
    await cdp.eval(`(()=>{try{location.href='https://flow.google.com/';return 'go'}catch(e){return 'err'}})()`, 8000).catch(() => {});
    await humanSleep(2000, 2800);
    try {
      st = await waitFlowReady(cdp, 90000);
    } catch (e2) {
      const msg2 = String(e2 && e2.message || e2);
      if (/未登录/.test(msg2)) throw e2;
      st = await evalJson(cdp, `(()=>JSON.stringify({href:location.href,home:!!document.querySelector('.projects-grid-new-project-button'),ready:!!(document.querySelector('.ProseMirror')&&document.querySelector('.settings-trigger-button'))}))()`, 8000).catch(() => null);
      if (!st) throw e2;
    }
  }
  const isHome = (s) => !!s && (s.home || !/\/project\//.test(s.href || ''));
  if (isHome(st)) {
    log && log('Flow 首页 → 新建项目');
    let clicked = false;
    for (let i = 0; i < 20 && !clicked; i++) {
      const r = await cdp.eval(`(()=>{const b=document.querySelector('.projects-grid-new-project-button');if(b){b.click();return 'clicked'}return 'no'})()`, 8000).catch(() => 'err');
      clicked = r === 'clicked';
      if (!clicked) await humanSleep(480, 900);
    }
    if (!clicked) throw new Error('Flow 首页找不到“新建项目”按钮（页面可能改版或没加载完）');
    // 等新项目页加载完（要看到 /project/ 地址，且编辑器就绪）
    const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      await humanSleep(820, 1250);
      let cur = null;
      try {
        cur = await evalJson(cdp, `(()=>JSON.stringify({href:location.href,ready:!!(document.querySelector('.ProseMirror')&&document.querySelector('.settings-trigger-button')),home:!!document.querySelector('.projects-grid-new-project-button'),loggedOut:/accounts\\.google\\.com|signin/i.test(location.href)}))()`, 8000);
      } catch { cur = null; }
      if (cur && cur.loggedOut) throw new Error('Flow 页面显示未登录，请先在反重力内置浏览器里登录 Google 账号');
      if (cur && cur.ready && /\/project\//.test(cur.href || '')) { st = cur; break; }
    }
    if (isHome(st) || !st.ready || !/\/project\//.test(st.href || '')) {
      throw new Error('新建 Flow 项目后一直没进入项目页（当前 ' + String(st && st.href || '').slice(0, 80) + '）');
    }
  }
  if (!st.ready) throw new Error('没能进入 Flow 项目页（当前 ' + String(st && st.href || '').slice(0, 80) + '）');
  if (/\/project\//.test(st.href)) {
    const clean = st.href.split('?')[0];
    try { fs.writeFileSync(path.join(dataDir, 'project.json'), JSON.stringify({ projectUrl: clean, updatedAt: new Date().toISOString() }, null, 2), 'utf8'); } catch {}
  }
  return st;
}

// ---------- 设置 Flow 面板参数 ----------
async function applyImageSettings(cdp, cfg) {
  const expr = `(async()=>{
    const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
    const hp=(a,b)=>sleep(Math.round(a+Math.random()*(b-a)));
    const txt=(s)=>String(s||'').replace(/\\s+/g,' ').trim();
    const vis=(e)=>{try{const r=e.getBoundingClientRect();return r.width>0&&r.height>0}catch{return false}};
    const cfg=${JSON.stringify({ imageModel: cfg.imageModel, imageAspectRatio: cfg.imageAspectRatio, imageResolution: cfg.imageResolution, imageThinking: cfg.imageThinking, imageCount: cfg.imageCount })};
    const log=[]; const errs=[];
    const isChecked=(t)=>/mat-button-toggle-checked/.test(String(t.className||''));
    const panelOpen=()=>[...document.querySelectorAll('mat-button-toggle')].filter(vis).some((e)=>/图片|视频/.test(txt(e.innerText)));
    async function dismissOverlay(){
      const bds=[...document.querySelectorAll('.cdk-overlay-backdrop')].filter(vis);
      for(const bd of bds){ try{ bd.click(); }catch{} }
      try{ document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); }catch{}
      if(bds.length) await hp(220,420);
    }
    async function ensurePanel(){
      if(panelOpen()) return true;
      for(let attempt=0;attempt<3;attempt++){
        if(attempt>0) await dismissOverlay();
        const tr=document.querySelector('.settings-trigger-button');
        if(!tr) return false;
        tr.click();
        for(let i=0;i<16&&!panelOpen();i++) await hp(125,195);
        if(panelOpen()) return true;
        await dismissOverlay();
        await hp(220,400);
      }
      return panelOpen();
    }
    async function closePanel(){
      document.body.click();
      await dismissOverlay();
      await hp(250,460);
    }
    async function waitSel(sel, pred, tries=20, gap=150){
      for(let i=0;i<tries;i++){
        const els=[...document.querySelectorAll(sel)].filter(vis);
        const hit=pred?els.find(pred):els[0];
        if(hit) return hit;
        await hp(gap*0.82, gap*1.32);
      }
      return null;
    }

    // 1) 切到图片模式
    await ensurePanel();
    let imgToggle=[...document.querySelectorAll('mat-button-toggle')].filter(vis).find((e)=>/图片/.test(txt(e.innerText)));
    if(imgToggle){
      if(!isChecked(imgToggle)){ const b=imgToggle.querySelector('button'); if(b){ await hp(180,420); b.click(); await hp(430,780); log.push('mode->图片');} }
      else log.push('mode:图片(已是)');
    } else errs.push('找不到图片/视频切换');

    // 2) 宽高比
    await ensurePanel();
    let ratioBtn=await waitSel('button.aspect-ratio-menu-trigger, button[aria-label^="宽高比"]', null, 10, 150);
    if(!ratioBtn) ratioBtn=[...document.querySelectorAll('button')].filter(vis).find((e)=>/^宽高比/.test(e.getAttribute('aria-label')||''));
    if(ratioBtn){
      const cur=(ratioBtn.getAttribute('aria-label')||'');
      if(cur==='宽高比：'+cfg.imageAspectRatio.split(' ')[0]) log.push('ratio:已是 '+cfg.imageAspectRatio);
      else{
        await hp(180,420);
        ratioBtn.click();
        const panel=await waitSel('.aspect-ratio-menu-panel', null, 20, 200);
        if(panel){
          const items=[...panel.querySelectorAll('button[role="menuitemradio"], button.mat-mdc-menu-item')].filter(vis);
          const target=items.find((e)=>txt(e.innerText)===cfg.imageAspectRatio) || items.find((e)=>txt(e.innerText).replace(/\\s+/g,'')===cfg.imageAspectRatio.replace(/\\s+/g,''));
          if(target){ await hp(220,480); target.click(); await hp(680,1120); log.push('ratio->'+cfg.imageAspectRatio); }
          else { errs.push('比例选项里找不到 '+cfg.imageAspectRatio+'（现有: '+items.map((e)=>txt(e.innerText)).join('|')+'）'); document.body.click(); await hp(220,400); }
        } else errs.push('宽高比菜单没弹出来');
      }
    } else errs.push('找不到宽高比按钮');

    // 3) 模型
    await ensurePanel();
    let modelBtn=await waitSel('button[aria-label="选择模型系列"]', null, 10, 150);
    if(modelBtn){
      if(txt(modelBtn.innerText).includes(cfg.imageModel)) log.push('model:已是 '+cfg.imageModel);
      else{
        await hp(180,420);
        modelBtn.click();
        const items=await (async()=>{
          for(let i=0;i<20;i++){
            const list=[...document.querySelectorAll('button[role="menuitem"]')].filter(vis).filter((e)=>/Nano Banana|Veo|Omni|Imagen/.test(txt(e.innerText)));
            if(list.length) return list;
            await hp(120,190);
          }
          return [];
        })();
        const target=items.find((e)=>txt(e.innerText).replace(/^[^A-Za-z0-9]+/,'').trim()===cfg.imageModel) || items.find((e)=>txt(e.innerText).includes(cfg.imageModel));
        if(target){ await hp(260,560); target.click(); await hp(820,1380); log.push('model->'+cfg.imageModel); }
        else { errs.push('模型菜单里找不到 '+cfg.imageModel+'（现有: '+items.map((e)=>txt(e.innerText)).join('|')+'）'); document.body.click(); await hp(220,400); }
      }
    } else errs.push('找不到模型选择按钮');

    // 4) 分辨率 / 思考等级 / 数量
    await ensurePanel();
    async function setToggle(label, what){
      if(!label) return;
      const bt=await waitSel('mat-button-toggle', (e)=>txt(e.innerText)===label, 8, 150);
      if(!bt){ errs.push('找不到'+what+'选项 '+label); return; }
      if(isChecked(bt)){ log.push(what+':已是 '+label); return; }
      const b=bt.querySelector('button');
      if(!b){ errs.push(what+' '+label+' 不可点'); return; }
      await hp(160,360);
      b.click(); await hp(360,680);
      if(isChecked(bt)) log.push(what+'->'+label); else errs.push(what+' 设置 '+label+' 没生效');
    }
    await setToggle(cfg.imageResolution, '分辨率');
    await setToggle(cfg.imageThinking, '思考等级');
    await setToggle(cfg.imageCount, '数量');

    await hp(580,980);
    const trigger=document.querySelector('.settings-trigger-button');
    const triggerText=txt(trigger?trigger.innerText:'');
    const bodyTxt=txt(document.body.innerText);
    const cm=bodyTxt.match(/生成将?消耗\\s*([\\d,]+)\\s*个?\\s*点数/);
    const costNow=cm?parseInt(cm[1].replace(/,/g,''),10):null;
    const ratioAria=(document.querySelector('button.aspect-ratio-menu-trigger, button[aria-label^="宽高比"]')||{getAttribute:()=>null}).getAttribute('aria-label');
    const mb=document.querySelector('button[aria-label="选择模型系列"]');
    const modelText=txt(mb?mb.innerText:'');
    const checked=[...document.querySelectorAll('mat-button-toggle')].filter((e)=>isChecked(e)).map((e)=>txt(e.innerText));
    await closePanel();
    return JSON.stringify({log,errs,triggerText,costNow,ratioAria,modelText,checked});
  })()`;
  const res = await evalJson(cdp, expr, 90000);
  // 关键项校验
  const ratioNum = String(cfg.imageAspectRatio || '').split(' ')[0];
  if (res.modelText && !res.modelText.includes(cfg.imageModel)) res.errs.push(`模型校验失败：面板显示「${res.modelText}」，期望 ${cfg.imageModel}`);
  if (res.ratioAria && !String(res.ratioAria).includes(ratioNum)) res.errs.push(`比例校验失败：面板显示「${res.ratioAria}」，期望 ${cfg.imageAspectRatio}`);
  if (res.triggerText && cfg.imageCount && !new RegExp(cfg.imageCount + '$').test(res.triggerText.replace(/\s+/g, ' ').trim())) res.errs.push(`数量校验失败：触发器显示「${res.triggerText}」，期望结尾 ${cfg.imageCount}`);
  return res;
}

// ---------- 提示词 & 生成 ----------
async function fillPrompt(cdp, prompt) {
  const clean = String(prompt || '').replace(/\s+/g, ' ').trim();
  const raw = await evalJson(cdp, `(async()=>{
    const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
    const hp=(a,b)=>sleep(Math.round(a+Math.random()*(b-a)));
    try{
      const pm=document.querySelector('.ProseMirror');
      if(!pm) return JSON.stringify({err:'找不到提示词输入框'});
      pm.focus(); await hp(220,480);
      const range=document.createRange(); range.selectNodeContents(pm);
      const sel=window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      try{ document.execCommand('delete'); }catch{}
      await hp(140,300);
      // 分小段写入，段间随机停顿，模拟真人输入而不是一次性粘贴
      const chars=Array.from(${JSON.stringify(clean)});
      let ok=true, chunks=0;
      for(let i=0;i<chars.length;){
        const remain=chars.length-i;
        const n=Math.min(remain, 1+Math.floor(Math.random()*5));
        const chunk=chars.slice(i,i+n).join('');
        if(!document.execCommand('insertText', false, chunk)) ok=false;
        chunks++; i+=n;
        if(i<chars.length){
          await hp(38,105);
          if(Math.random()<0.12) await hp(160,360);
        }
      }
      await hp(520,880);
      const text=String(pm.innerText||'').replace(/\\u200b/g,'').replace(/\\s+/g,' ').trim();
      const btn=document.querySelector('button.generate-icon-button');
      return JSON.stringify({ok,chunks,text,hasBtn:!!btn,btnDisabled:btn?!!btn.disabled:null});
    }catch(e){return JSON.stringify({err:String(e)})}
  })()`, 120000);
  if (raw.err) throw new Error(raw.err);
  if (!raw.text || raw.text.replace(/\s+/g, ' ').trim().slice(0, 40) !== clean.slice(0, 40)) {
    throw new Error(`提示词没能写入 Flow 输入框（当前内容: ${String(raw.text || '').slice(0, 60)}）`);
  }
  if (!raw.hasBtn) throw new Error('找不到生成按钮');
  if (raw.btnDisabled) throw new Error('生成按钮是灰的（提示词可能没写进去）');
  return raw;
}

async function clickGenerate(cdp) {
  const pos = await evalJson(cdp, `(()=>{
    const b=document.querySelector('button.generate-icon-button');
    if(!b) return JSON.stringify({err:'找不到生成按钮'});
    const r=b.getBoundingClientRect();
    return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!b.disabled,w:r.width,h:r.height,vw:window.innerWidth||1280,vh:window.innerHeight||800});
  })()`, 10000);
  if (pos.err) throw new Error(pos.err);
  if (pos.disabled) throw new Error('生成按钮不可用');

  // 拟人鼠标：从输入区附近随机起点，沿一条带随机弧度的轨迹分步移动到按钮，再随机停顿后按下。
  const sx = Math.min(Math.max(pos.vw * randBetween(0.30, 0.58), 12), pos.vw - 12);
  const sy = Math.min(Math.max(pos.vh * randBetween(0.52, 0.78), 12), pos.vh - 12);
  const tx = Math.min(Math.max(pos.x + randBetween(-pos.w * 0.10, pos.w * 0.10), 2), pos.vw - 2);
  const ty = Math.min(Math.max(pos.y + randBetween(-pos.h * 0.10, pos.h * 0.10), 2), pos.vh - 2);
  const c1x = sx + (tx - sx) * 0.28 + randBetween(-42, 42);
  const c1y = sy + (ty - sy) * 0.18 + randBetween(-36, 36);
  const c2x = sx + (tx - sx) * 0.72 + randBetween(-34, 34);
  const c2y = sy + (ty - sy) * 0.82 + randBetween(-30, 30);
  const steps = 10 + Math.floor(randBetween(0, 8));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const x = u * u * u * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * tx;
    const y = u * u * u * sy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ty;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }, 8000);
    await humanSleep(11, 30);
    if (i > 2 && i < steps - 1 && Math.random() < 0.10) await humanSleep(45, 110);
  }
  await humanSleep(180, 420);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: tx, y: ty, button: 'left', clickCount: 1 }, 8000);
  await humanSleep(65, 135);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tx, y: ty, button: 'left', clickCount: 1 }, 8000);
}

const PROBE_JOB_EXPR = `(()=>{
  const txt=(s)=>String(s||'').replace(/\\s+/g,' ').trim();
  const vis=(e)=>{try{const r=e.getBoundingClientRect();return r.width>0&&r.height>0}catch{return false}};
  const imgs=[...document.querySelectorAll('flow-image-tile img[data-media-id]')].map((i)=>({id:i.getAttribute('data-media-id'),src:i.currentSrc||i.src,w:i.naturalWidth,h:i.naturalHeight})).filter((x)=>x.w>0);
  const pcts=[...document.querySelectorAll('.loading-percentage')].filter(vis).map((e)=>txt(e.innerText));
  const spinners=[...document.querySelectorAll('mat-progress-spinner, mat-progress-bar')].filter(vis).length;
  const pm=document.querySelector('.ProseMirror');
  return JSON.stringify({tiles:imgs, loading:pcts.length+spinners, pct:pcts, pmText:txt(pm?pm.innerText:'').slice(0,80), tail:txt(document.body.innerText).slice(-320)});
})()`;

async function probeJob(cdp) {
  try { return await evalJson(cdp, PROBE_JOB_EXPR, 12000); } catch (e) { return { tiles: [], loading: 0, pct: [], pmText: '', tail: '', err: String(e).slice(0, 120) }; }
}

async function waitGeneration(cdp, baselineIds, expected, log, maxWaitMs = 300000) {
  const t0 = Date.now();
  let last = { tiles: [], loading: 0 };
  let stableSince = 0;
  let lastNewCount = 0;
  while (Date.now() - t0 < maxWaitMs) {
    await humanSleep(1500, 2350);
    const st = await probeJob(cdp);
    if (st.err) { last = st; continue; }
    const newTiles = st.tiles.filter((t) => !baselineIds.has(t.id));
    st.newTiles = newTiles;
    last = st;
    if (newTiles.length !== lastNewCount) { lastNewCount = newTiles.length; stableSince = Date.now(); }
    if (log && st.pct && st.pct.length) log('生成中 ' + st.pct.join('/'));
    if (newTiles.length >= expected && st.loading === 0) return { done: true, state: st };
    if (newTiles.length > 0 && st.loading === 0) {
      if (!stableSince) stableSince = Date.now();
      if (Date.now() - stableSince > 9000) return { done: true, state: st, partial: true };
    }
  }
  if (log) {
    const tail = String(last.tail || '').replace(/\s+/g, ' ').slice(-220);
    log(`wait timeout state: loading=${last.loading} pcts=${JSON.stringify(last.pct || [])} pm="${String(last.pmText || '').slice(0, 40)}" err=${last.err || ''} tail=${tail}`);
  }
  const newTiles = (last.tiles || []).filter((t) => !baselineIds.has(t.id));
  return { done: newTiles.length > 0, state: { ...last, newTiles }, timedOut: true };
}

// ---------- 下载图片 ----------
function stripSizeSuffix(url) {
  // https://flow.google.com/asb/XXX=s3200-rw  → .../XXX
  return String(url).replace(/=s\d+[^/=]*$/, '');
}

async function fetchAsBase64(cdp, url) {
  const prepRaw = await cdp.eval(`(async()=>{
    try{
      const r=await fetch(${JSON.stringify(url)},{credentials:'include'});
      if(!r.ok) return JSON.stringify({err:'HTTP '+r.status});
      const buf=new Uint8Array(await r.arrayBuffer());
      if(buf.length===0) return JSON.stringify({err:'空文件'});
      if(buf.length>16000000) return JSON.stringify({err:'图片太大 '+buf.length});
      let bin=''; const CH=0x8000;
      for(let i=0;i<buf.length;i+=CH) bin+=String.fromCharCode.apply(null, buf.subarray(i,i+CH));
      window.__fc_dl={b64:btoa(bin),mime:(r.headers.get('content-type')||'image/jpeg').split(';')[0]};
      return JSON.stringify({ok:true,len:window.__fc_dl.b64.length,mime:window.__fc_dl.mime,bytes:buf.length});
    }catch(e){return JSON.stringify({err:String(e)})}
  })()`, 90000);
  const prep = JSON.parse(prepRaw);
  if (prep.err) throw new Error(prep.err);
  const CHUNK = 280000;
  let b64 = '';
  let offset = 0;
  while (offset < prep.len) {
    const part = await cdp.eval(`(()=>{try{return window.__fc_dl?window.__fc_dl.b64.slice(${offset},${offset + CHUNK}):''}catch(e){return ''}})()`, 25000);
    if (typeof part !== 'string') throw new Error('读取图片数据失败');
    b64 += part;
    offset += CHUNK;
    if (!part && offset < prep.len) throw new Error('读取图片数据中断');
  }
  try { await cdp.eval(`(()=>{try{window.__fc_dl=null}catch(e){} return 1})()`, 5000); } catch {}
  return { buffer: Buffer.from(b64, 'base64'), mime: prep.mime || 'image/jpeg', bytes: prep.bytes || 0 };
}

function extOfMime(mime) {
  if (/png/i.test(mime)) return 'png';
  if (/webp/i.test(mime)) return 'webp';
  if (/jpe?g/i.test(mime)) return 'jpg';
  if (/mp4/i.test(mime)) return 'mp4';
  return 'bin';
}

async function downloadImages(cdp, tiles, dataDir, log) {
  const outDir = path.join(dataDir, 'output');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = (() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; })();
  const saved = [];
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    let got = null;
    // 优先取原图（=s0 返回原始 JPEG），失败再退回页面里的压缩版本
    const orig = stripSizeSuffix(t.src) + '=s0';
    try { got = await fetchAsBase64(cdp, orig); } catch (e1) {
      log && log(`原图下载失败，退回页面版本: ${String(e1).slice(0, 80)}`);
      try { got = await fetchAsBase64(cdp, t.src); } catch (e2) { log && log(`图片 ${i + 1} 下载失败: ${String(e2).slice(0, 120)}`); continue; }
    }
    const ext = extOfMime(got.mime);
    const file = path.join(outDir, `flow-${stamp}-${i + 1}.${ext}`);
    fs.writeFileSync(file, got.buffer);
    saved.push({ file, mime: got.mime, bytes: got.buffer.length, width: t.w || null, height: t.h || null, sourceId: t.id });
  }
  return saved;
}

// ---------- 主流程 ----------
export async function runFlowImageGeneration({ dataDir, config, prompt, log = () => {} }) {
  const logs = [];
  const pushLog = (m) => { const line = `[${new Date().toISOString()}] ${m}`; logs.push(line); try { log(line); } catch {} };

  const port = readPort();
  if (!port) return { ok: false, error: '没找到反重力调试端口（Antigravity/DevToolsActivePort），请确认反重力正在运行', logs };

  let main = null, cdp = null;
  try {
    let startUrl = 'https://flow.google.com/';
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(dataDir, 'project.json'), 'utf8'));
      if (pj && typeof pj.projectUrl === 'string' && /^https:\/\/flow\.google\.com\/project\//.test(pj.projectUrl)) startUrl = pj.projectUrl;
    } catch {}
    const acquired = await acquireHiddenTab(port, pushLog, startUrl);
    main = acquired.main;
    cdp = await new CdpSession(acquired.target.webSocketDebuggerUrl, 'flow').open();
    pushLog('flow tab ready: ' + acquired.target.id);

    const st = await ensureProjectPage(cdp, dataDir, pushLog);
    pushLog('project: ' + st.href);

    const creditsBeforeInfo = await readCredits(cdp);
    pushLog(`credits before: ${creditsBeforeInfo.credits} reset=${creditsBeforeInfo.reset}${creditsBeforeInfo.err ? ' err=' + creditsBeforeInfo.err : ''}`);

    const applied = await applyImageSettings(cdp, config);
    pushLog('apply: ' + JSON.stringify({ log: applied.log, errs: applied.errs, trigger: applied.triggerText, cost: applied.costNow, model: applied.modelText, ratio: applied.ratioAria }));
    if (applied.errs && applied.errs.length) {
      const fatal = applied.errs.filter((e) => /校验失败|找不到比例|找不到模型|找不到宽高比|找不到图片|宽高比菜单|模型菜单里找不到/.test(e));
      if (fatal.length) {
        return { ok: false, error: '没能把插件设置应用到 Flow：' + fatal.join('；'), applied, logs };
      }
    }

    // 生成前记录已有图块，避免把项目里的旧图当成新图
    const baseProbe = await probeJob(cdp);
    const baselineIds = new Set(baseProbe.tiles.map((t) => t.id));

    // 提示词
    const cleanPrompt = String(prompt || '').replace(/\s+/g, ' ').trim();
    if (!cleanPrompt) return { ok: false, error: '提示词是空的', logs };
    await fillPrompt(cdp, cleanPrompt);
    pushLog('prompt filled');
    await humanSleep(350, 780);

    // 提交
    const submitTime = new Date().toISOString();
    await clickGenerate(cdp);
    pushLog('generate clicked at ' + submitTime);

    // 确认提交成功（输入框清空 / 出现已加入队列 / 出现进度）
    let accepted = false, acceptReason = '';
    for (let i = 0; i < 16 && !accepted; i++) {
      await humanSleep(430, 720);
      const pr = await probeJob(cdp);
      const newNow = (pr.tiles || []).filter((t) => !baselineIds.has(t.id));
      if (!pr.pmText) { accepted = true; acceptReason = 'prompt box cleared'; }
      else if (/已加入队列|正在生成/.test(pr.tail || '')) { accepted = true; acceptReason = 'queue text'; }
      else if ((pr.loading || 0) > 0) { accepted = true; acceptReason = 'loading indicator'; }
      else if (newNow.length > 0) { accepted = true; acceptReason = 'new tile'; }
    }
    if (!accepted) {
      pushLog('first click not accepted; retry once');
      await humanSleep(420, 760);
      try { await clickGenerate(cdp); } catch {}
      for (let i = 0; i < 12 && !accepted; i++) {
        await humanSleep(430, 720);
        const pr = await probeJob(cdp);
        const newNow = (pr.tiles || []).filter((t) => !baselineIds.has(t.id));
        if (!pr.pmText) { accepted = true; acceptReason = 'prompt box cleared'; }
        else if (/已加入队列|正在生成/.test(pr.tail || '')) { accepted = true; acceptReason = 'queue text'; }
        else if ((pr.loading || 0) > 0) { accepted = true; acceptReason = 'loading indicator'; }
        else if (newNow.length > 0) { accepted = true; acceptReason = 'new tile'; }
      }
    }
    if (!accepted) {
      return { ok: false, error: '点击生成按钮后 Flow 没有接受（提示词可能没提交成功）', logs };
    }
    pushLog('submit accepted: ' + acceptReason);

    const expected = Math.max(1, parseInt(String(config.imageCount || 'x1').replace(/[^\d]/g, ''), 10) || 1);
    const waited = await waitGeneration(cdp, baselineIds, expected, pushLog, 300000);
    const finishTime = new Date().toISOString();
    const newTiles = (waited.state && waited.state.newTiles) || [];
    pushLog(`generation ${waited.done ? 'done' : 'timeout'} tiles=${newTiles.length}/${expected} timedOut=${!!waited.timedOut}`);
    if (!newTiles.length) {
      return { ok: false, error: waited.timedOut ? '等了 5 分钟还没出图（Flow 可能排队很久或生成失败）' : 'Flow 没有产出图片', logs };
    }

    const saved = await downloadImages(cdp, newTiles, dataDir, pushLog);
    pushLog('downloaded: ' + JSON.stringify(saved.map((s) => ({ file: path.basename(s.file), bytes: s.bytes, mime: s.mime }))));
    if (!saved.length) return { ok: false, error: '图片生成好了，但下载失败', logs };

    const creditsAfterInfo = await readCredits(cdp);
    pushLog(`credits after: ${creditsAfterInfo.credits} reset=${creditsAfterInfo.reset}${creditsAfterInfo.err ? ' err=' + creditsAfterInfo.err : ''}`);

    let creditsConsumed = null;
    if (creditsBeforeInfo.credits !== null && creditsAfterInfo.credits !== null) {
      creditsConsumed = Math.max(0, creditsBeforeInfo.credits - creditsAfterInfo.credits);
    } else if (applied.costNow !== null) creditsConsumed = applied.costNow;

    const waitSeconds = Math.max(0, Math.round((new Date(finishTime).getTime() - new Date(submitTime).getTime()) / 1000));

    return {
      ok: true,
      partial: newTiles.length < expected,
      expectedCount: expected,
      actualCount: newTiles.length,
      images: saved,
      applied: {
        model: config.imageModel,
        aspectRatio: config.imageAspectRatio,
        resolution: IMAGE_MODELS[config.imageModel] && IMAGE_MODELS[config.imageModel].resolution.supported ? config.imageResolution : null,
        thinking: IMAGE_MODELS[config.imageModel] && IMAGE_MODELS[config.imageModel].thinking.supported ? config.imageThinking : null,
        count: config.imageCount,
        triggerText: applied.triggerText || '',
        costNow: applied.costNow,
        panelChecks: applied.checked || [],
      },
      creditsBefore: creditsBeforeInfo.credits,
      creditsAfter: creditsAfterInfo.credits,
      creditsConsumed,
      costNow: applied.costNow,
      creditsReset: creditsAfterInfo.reset || creditsBeforeInfo.reset || null,
      submitTime,
      finishTime,
      waitSeconds,
      prompt: cleanPrompt,
      logs,
    };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e), logs };
  } finally {
    try { cdp && cdp.close(); } catch {}
    await releaseTab(main);
  }
}