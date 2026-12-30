/**
 * Flow Capsule · 页面内运行时 v3
 * 顶栏小按钮（仿 agy 顶栏图标按钮，28×28，点击呼出/收起）+ 轻量折叠面板：
 *  - 图片 / 视频 各自一行标题，费用预估直接跟在标题行后面
 *  - 下拉列表装进折叠区（手风琴），默认全收起
 *  - 额度只留在头部一个数字 + 一行小字；最近一次生成一行小字；记录折叠、每条两行小字
 *  - ↻ 刷新：后台自动读取 Flow（不占前台）
 * 数据由 daemon.mjs 通过 window.__flow_capsule_render(snapshot) 推送；操作通过 __flowCapsuleSend 回调。
 */
((boot) => {
  if (window.top !== window) return;
  if (!boot || typeof boot !== 'object') return;

  const VERSION = boot.version || 'flow-capsule-1.2.0';
  const STYLE_ID = 'flow-capsule-style';
  const ROOT_ID = 'flow-capsule-root';
  const FAB_ID = 'flow-capsule-fab';

  if (window.__flow_capsule_version === VERSION) return;
  try {
    if (typeof window.__flow_capsule_dispose === 'function') window.__flow_capsule_dispose();
  } catch {}
  const INSTANCE_ID = VERSION + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  window.__flow_capsule_instance = INSTANCE_ID;
  window.__flow_capsule_version = VERSION;

  const CSS_TEXT = boot.cssText || '';
  let snapshot = null;
  let root = null;
  let fab = null;
  let els = null;
  let isOpen = false;
  const openSec = { image: false, video: false, history: false };
  let panelPos = null; // 打开期间的临时位置（不持久化，每次打开回到右侧边）
  let panelDragging = false;
  let lastSnapAt = 0;
  let disposed = false;
  let heartbeatTimer = null;
  let refreshing = false;
  let refreshAt = 0;
  let refreshBaseLive = null;

  const CFG_KEYS = [
    'imageModel', 'imageAspectRatio', 'imageCount', 'imageResolution', 'imageThinking',
    'videoModel', 'videoSubMode', 'videoAspectRatio', 'videoResolution', 'videoDuration', 'videoCount',
  ];

  function send(payload) {
    try {
      if (typeof window.__flowCapsuleSend === 'function') {
        window.__flowCapsuleSend(JSON.stringify(payload));
        return true;
      }
    } catch {}
    return false;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtWait(sec) {
    if (sec === null || sec === undefined || sec === '' || Number.isNaN(Number(sec))) return '--';
    const s = Math.max(0, Math.round(Number(sec)));
    return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function localDate(t) {
    if (!t) return null;
    const s = String(t);
    if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s) && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  function fmtClock(t) {
    if (!t) return '--';
    const d = localDate(t);
    if (d) return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    const m = String(t).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    return m ? `${m[2]}-${m[3]} ${m[4]}:${m[5]}` : String(t);
  }
  function fmtTimeOnly(t) {
    if (!t) return '';
    const d = localDate(t);
    if (d) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    const m = String(t).match(/[T ](\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : fmtClock(t);
  }

  // ---------- 样式 ----------
  function ensureStyle() {
    let styleEl = document.getElementById(STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    if (styleEl.textContent !== CSS_TEXT) styleEl.textContent = CSS_TEXT;
  }

  function fieldHtml(label, key, extraClass, full) {
    return `<div class="fc-field${full ? ' fc-full' : ''}"><div class="fc-field-label">${esc(label)}</div><select class="fc-select${extraClass ? ' ' + extraClass : ''}" data-cfg="${key}"></select></div>`;
  }

  // ---------- 顶栏小按钮 ----------
  const FAB_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.2c.65 4.9 3.5 7.75 8.4 8.4-4.9.65-7.75 3.5-8.4 8.4-.65-4.9-3.5-7.75-8.4-8.4 4.9-.65 7.75-3.5 8.4-8.4z"/><circle cx="18.9" cy="4.8" r="1.15" fill="currentColor" stroke="none"/></svg>';

  function getTitlebarGroup() {
    try {
      const more = document.querySelector('[data-testid="titlebar-more-actions"]');
      if (more && more.parentElement && more.parentElement.getAttribute('data-testid') !== 'pane-titlebar-toolbar') return more.parentElement;
      const tb = document.querySelector('[data-testid="pane-titlebar-toolbar"]');
      if (tb) {
        const grp = tb.querySelector('div.flex.items-center.gap-1');
        if (grp) return grp;
        if (tb.lastElementChild) return tb.lastElementChild;
      }
    } catch {}
    return null;
  }

  function createFab() {
    const btn = document.createElement('button');
    btn.id = FAB_ID;
    btn.type = 'button';
    btn.title = 'Google Flow 控制台（点击展开 / 收起）';
    btn.setAttribute('aria-label', 'Google Flow 控制台');
    btn.innerHTML = `${FAB_SVG}<span class="fc-fab-dot"></span>`;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleOpen();
    });
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('mousedown', (e) => e.stopPropagation());
    btn.addEventListener('dblclick', (e) => e.stopPropagation());
    return btn;
  }

  function ensureFab() {
    if (!document.body) return null;
    ensureStyle();
    if (!fab || !fab.isConnected) {
      const old = document.getElementById(FAB_ID);
      if (old) old.remove();
      fab = createFab();
    }
    const group = getTitlebarGroup();
    if (group) {
      if (fab.parentElement !== group) group.appendChild(fab);
      fab.classList.remove('fc-floating');
      fab.style.left = '';
      fab.style.top = '';
    } else {
      // 兜底：顶栏锚点不存在时固定悬浮一个小按钮
      if (fab.parentElement !== document.body) document.body.appendChild(fab);
      fab.classList.add('fc-floating');
      fab.style.left = `${Math.max(8, window.innerWidth - 44)}px`;
      fab.style.top = '10px';
    }
    return fab;
  }

  // ---------- 面板 ----------
  function cleanupStrays() {
    try {
      document.querySelectorAll('[id="' + ROOT_ID + '"]').forEach((el) => { if (el !== root) el.remove(); });
      document.querySelectorAll('[id="' + FAB_ID + '"]').forEach((el) => { if (el !== fab) el.remove(); });
      document.querySelectorAll('[id="' + STYLE_ID + '"]').forEach((el, i) => { if (i > 0) el.remove(); });
    } catch {}
  }

  function ensureRoot() {
    if (root && root.isConnected) { cleanupStrays(); return root; }
    if (!document.body) return null;
    ensureStyle();

    root = document.createElement('div');
    root.id = ROOT_ID;
    root.innerHTML = [
      '<div class="fc-panel">',
      '  <div class="fc-head" title="按住拖动可临时挪动位置">',
      '    <span class="fc-dot" data-el="dot"></span>',
      '    <span class="fc-flow">Flow</span>',
      '    <span class="fc-sep"></span>',
      '    <span class="fc-head-sum" data-el="headSum">--</span>',
      '    <span class="fc-head-r"><span class="fc-credits none" data-el="credits">余 -- 点</span><button type="button" class="fc-refresh" title="后台自动读取 Flow 的点数、模型与设置（不占前台）">↻</button></span>',
      '  </div>',
      '  <div class="fc-note" data-el="note">点 ↻ 自动在后台读取 Flow 点数与模型（不占前台）</div>',

      '  <div class="fc-acc" data-sec="image">',
      '    <button type="button" class="fc-acc-head" data-head="image"><span class="fc-acc-title">图片</span><span class="fc-acc-sum" data-el="imgSum">--</span><span class="fc-acc-cost" data-el="imgCost">0 点</span><span class="fc-chev">▸</span></button>',
      '    <div class="fc-acc-body">',
      '      <div class="fc-grid">' + fieldHtml('模型', 'imageModel', 'fc-accent', true) + '</div>',
      '      <div class="fc-grid">' + fieldHtml('宽高比', 'imageAspectRatio') + fieldHtml('输出数量', 'imageCount') + '</div>',
      '      <div class="fc-grid">' + fieldHtml('分辨率', 'imageResolution') + fieldHtml('思考等级', 'imageThinking') + '</div>',
      '    </div>',
      '  </div>',

      '  <div class="fc-acc" data-sec="video">',
      '    <button type="button" class="fc-acc-head" data-head="video"><span class="fc-acc-title">视频</span><span class="fc-acc-sum" data-el="vidSum">--</span><span class="fc-acc-cost" data-el="vidCost">--</span><span class="fc-chev">▸</span></button>',
      '    <div class="fc-acc-body">',
      '      <div class="fc-grid">' + fieldHtml('模型', 'videoModel', 'fc-accent', true) + '</div>',
      '      <div class="fc-grid">' + fieldHtml('模式', 'videoSubMode') + fieldHtml('宽高比', 'videoAspectRatio') + '</div>',
      '      <div class="fc-grid">' + fieldHtml('清晰度', 'videoResolution') + fieldHtml('时长', 'videoDuration') + '</div>',
      '      <div class="fc-grid">' + fieldHtml('输出数量', 'videoCount') + '<div></div></div>',
      '    </div>',
      '  </div>',

      '  <div class="fc-last" data-el="last"><span class="fc-last-k">最近</span><span class="fc-last-v" data-el="lastVal">暂无生成记录</span></div>',

      '  <div class="fc-acc" data-sec="history">',
      '    <button type="button" class="fc-acc-head" data-head="history"><span class="fc-acc-title">记录</span><span class="fc-acc-sum" data-el="histSum">0 条</span><span class="fc-chev">▸</span></button>',
      '    <div class="fc-acc-body"><div class="fc-hist-list" data-el="historyList"><div class="fc-empty">暂无记录</div></div></div>',
      '  </div>',
      '</div>',
    ].join('');

    els = {
      panel: root.querySelector('.fc-panel'),
      dot: root.querySelector('[data-el="dot"]'),
      headSum: root.querySelector('[data-el="headSum"]'),
      credits: root.querySelector('[data-el="credits"]'),
      note: root.querySelector('[data-el="note"]'),
      refreshBtn: root.querySelector('.fc-refresh'),
      imgSum: root.querySelector('[data-el="imgSum"]'),
      imgCost: root.querySelector('[data-el="imgCost"]'),
      vidSum: root.querySelector('[data-el="vidSum"]'),
      vidCost: root.querySelector('[data-el="vidCost"]'),
      lastVal: root.querySelector('[data-el="lastVal"]'),
      lastRow: root.querySelector('[data-el="last"]'),
      histSum: root.querySelector('[data-el="histSum"]'),
      historyList: root.querySelector('[data-el="historyList"]'),
      selects: {},
      accs: {},
    };
    for (const k of CFG_KEYS) els.selects[k] = root.querySelector(`select[data-cfg="${k}"]`);
    for (const sec of ['image', 'video', 'history']) els.accs[sec] = root.querySelector(`.fc-acc[data-sec="${sec}"]`);

    cleanupStrays();
    if (root.parentElement !== document.body) document.body.appendChild(root);

    const swallow = (e) => e.stopPropagation();
    root.addEventListener('pointerdown', swallow);
    root.addEventListener('mousedown', swallow);
    root.addEventListener('click', swallow);
    root.addEventListener('dblclick', swallow);
    root.addEventListener('wheel', swallow, { passive: true });
    root.addEventListener('keydown', swallow);

    // 按住头部可临时拖动胶囊位置（每次重新打开仍回到右侧边）
    const head = root.querySelector('.fc-head');
    if (head) {
      head.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.target && e.target.closest && e.target.closest('button')) return;
        e.preventDefault();
        e.stopPropagation();
        const rc = root.getBoundingClientRect();
        const offX = e.clientX - rc.left;
        const offY = e.clientY - rc.top;
        panelDragging = true;
        root.classList.add('fc-dragging');
        try { head.setPointerCapture(e.pointerId); } catch {}
        const onMove = (ev) => {
          if (!panelDragging) return;
          const w = rc.width || 330;
          const h = rc.height || 200;
          const left = Math.min(Math.max(8, ev.clientX - offX), Math.max(8, window.innerWidth - w - 8));
          const top = Math.min(Math.max(8, ev.clientY - offY), Math.max(8, window.innerHeight - Math.min(h, 120) - 8));
          panelPos = { left: Math.round(left), top: Math.round(top) };
          root.style.left = panelPos.left + 'px';
          root.style.top = panelPos.top + 'px';
        };
        const onUp = () => {
          if (!panelDragging) return;
          panelDragging = false;
          root.classList.remove('fc-dragging');
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onUp, true);
          window.removeEventListener('pointercancel', onUp, true);
        };
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onUp, true);
      });
    }

    root.addEventListener('change', (e) => {
      const sel = e.target;
      if (!sel || !sel.matches || !sel.matches('select[data-cfg]')) return;
      const key = sel.getAttribute('data-cfg');
      let value = sel.value;
      if (key === 'videoDuration') {
        const n = parseInt(value, 10);
        if (!Number.isFinite(n)) return;
        value = n;
      }
      send({ type: 'setConfig', patch: { [key]: value } });
    });

    els.refreshBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (refreshing) return;
      refreshing = true;
      refreshAt = Date.now();
      refreshBaseLive = snapshot && snapshot.live ? snapshot.live.updatedAt : null;
      els.refreshBtn.classList.add('fc-spinning');
      els.note.textContent = '正在后台读取 Flow（不占前台）…';
      els.note.className = 'fc-note';
      updateFabDot();
      send({ type: 'refresh' });
    });

    root.querySelectorAll('.fc-acc-head').forEach((head) => {
      head.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const sec = head.getAttribute('data-head');
        openSec[sec] = !openSec[sec];
        syncAccordion();
      });
    });

    return root;
  }

  // 胶囊弹层定位：默认贴窗口右侧边（标题栏下方），不挤压主对话区
  function positionPanel() {
    if (!root) return;
    const width = 330;
    const margin = 14;
    let left, top;
    if (panelPos && !panelDragging) {
      left = panelPos.left;
      top = panelPos.top;
    } else {
      left = Math.max(8, window.innerWidth - width - margin);
      top = 52;
    }
    // 窗口缩放后保证仍在可见范围内
    left = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - width - 8));
    top = Math.min(Math.max(8, top), Math.max(8, window.innerHeight - 80));
    root.style.left = Math.round(left) + 'px';
    root.style.top = Math.round(top) + 'px';
    if (els && els.panel) {
      const maxH = Math.max(180, Math.min(640, Math.floor(window.innerHeight - top - 16), Math.floor(window.innerHeight * 0.72)));
      els.panel.style.maxHeight = maxH + 'px';
    }
  }

  function syncAccordion() {
    if (!els) return;
    for (const sec of ['image', 'video', 'history']) {
      if (els.accs[sec]) els.accs[sec].classList.toggle('fc-open', !!openSec[sec]);
    }
  }

  function updateFabDot() {
    if (!fab) return;
    const dot = fab.querySelector('.fc-fab-dot');
    const live = (snapshot && snapshot.live) || {};
    let cls = '';
    if (refreshing) cls = 'busy';
    else if (live.ok) cls = 'ok';
    else if (live.updatedAt) cls = 'err';
    if (dot) dot.className = `fc-fab-dot${cls ? ' ' + cls : ''}`;
    fab.classList.toggle('fc-active', isOpen);
  }

  function toggleOpen(force) {
    isOpen = typeof force === 'boolean' ? force : !isOpen;
    if (isOpen) {
      panelPos = null; // 每次打开都回到右侧边
      ensureRoot();
      ensureFab();
    }
    if (root) root.classList.toggle('fc-open', isOpen);
    positionPanel();
    updateFabDot();
  }

  // ---------- 下拉选项（同 v2 逻辑） ----------
  function optionsFor(key, cfg, schema) {
    const L = schema || {};
    const im = L.image || {};
    const vm = L.video || {};
    const imMeta = (im.meta && im.meta[cfg.imageModel]) || null;
    const vmMeta = (vm.meta && vm.meta[cfg.videoModel]) || null;

    switch (key) {
      case 'imageModel':
        return { values: im.models || [], labels: null, disabled: false };
      case 'imageAspectRatio':
        return { values: im.ratios || [], labels: null, disabled: false };
      case 'imageCount':
        return { values: im.counts || [], labels: null, disabled: false };
      case 'imageResolution': {
        const r = imMeta && imMeta.resolution;
        if (r && r.supported) return { values: r.options, labels: null, disabled: false };
        return { values: ['无'], labels: null, disabled: true };
      }
      case 'imageThinking': {
        const t = imMeta && imMeta.thinking;
        if (t && t.supported) return { values: t.options, labels: null, disabled: false };
        return { values: ['无'], labels: null, disabled: true };
      }
      case 'videoModel':
        return { values: vm.models || [], labels: null, disabled: false };
      case 'videoSubMode':
        return { values: vm.subModes || [], labels: null, disabled: false };
      case 'videoAspectRatio':
        return { values: vm.ratios || [], labels: null, disabled: false };
      case 'videoCount':
        return { values: vm.counts || [], labels: null, disabled: false };
      case 'videoResolution': {
        const r = vmMeta && vmMeta.resolutions;
        if (!r) return { values: ['无'], labels: null, disabled: true };
        if (!r.supported) return { values: [r.fixed], labels: [`${r.fixed}（固定）`], disabled: true };
        return { values: r.options, labels: null, disabled: false };
      }
      case 'videoDuration': {
        const d = vmMeta && vmMeta.durations;
        if (!d) return { values: ['无'], labels: null, disabled: true };
        if (!d.supported) return { values: [String(d.fixed)], labels: [`${d.fixed} 秒（固定）`], disabled: true };
        return { values: d.options.map(String), labels: d.options.map((n) => `${n} 秒`), disabled: false };
      }
      default:
        return { values: [], labels: null, disabled: false };
    }
  }

  function renderSelect(key, cfg, schema) {
    const sel = els.selects[key];
    if (!sel) return;
    const opt = optionsFor(key, cfg, schema);
    const values = (opt.values || []).slice();
    const labels = opt.labels;
    let current = cfg[key];
    if (current === null || current === undefined) current = values[0];
    current = values.includes(String(current)) ? String(current) : String(values[0] === undefined ? '' : values[0]);

    const sig = `${opt.disabled ? 1 : 0}|${values.join('\u0001')}|${labels ? labels.join('\u0001') : ''}`;
    if (sel.getAttribute('data-sig') !== sig) {
      sel.innerHTML = '';
      values.forEach((v, i) => {
        const o = document.createElement('option');
        o.value = String(v);
        o.textContent = labels && labels[i] !== undefined ? labels[i] : String(v);
        sel.appendChild(o);
      });
      sel.setAttribute('data-sig', sig);
    }
    if (sel.disabled !== !!opt.disabled) sel.disabled = !!opt.disabled;
    if (sel.value !== current) sel.value = current;
  }

  // ---------- 渲染 ----------
  function isAlive() {
    return !disposed && window.__flow_capsule_instance === INSTANCE_ID;
  }

  function renderNow() {
    if (!isAlive()) return;
    if (!ensureFab()) return;
    if (!ensureRoot()) return;
    if (!snapshot) return;

    const cfg = snapshot.config || {};
    const schema = snapshot.schema || {};
    const live = snapshot.live || {};
    const history = Array.isArray(snapshot.history) ? snapshot.history : [];
    const last = history[0];

    for (const k of CFG_KEYS) renderSelect(k, cfg, schema);

    // 刷新状态结算
    if (refreshing && ((live.updatedAt && live.updatedAt !== refreshBaseLive) || Date.now() - refreshAt > 20000)) {
      refreshing = false;
      if (els && els.refreshBtn) els.refreshBtn.classList.remove('fc-spinning');
    }

    // 头部：剩余点数
    const creditsVal = live.credits !== null && live.credits !== undefined
      ? live.credits
      : (last && last.creditsAfter !== null && last.creditsAfter !== undefined ? last.creditsAfter : null);
    els.credits.textContent = creditsVal !== null ? `余 ${creditsVal} 点` : '余 -- 点';
    els.credits.className = creditsVal !== null ? 'fc-credits' : 'fc-credits none';
    let dotCls = '';
    if (refreshing) dotCls = 'busy';
    else if (live.ok) dotCls = 'ok';
    else if (live.updatedAt) dotCls = 'err';
    if (els.dot) els.dot.className = `fc-dot${dotCls ? ' ' + dotCls : ''}`;

    // 一行小字：重置/更新时间 或 错误提示
    if (refreshing) {
      els.note.textContent = '正在后台读取 Flow（不占前台）…';
      els.note.className = 'fc-note';
    } else if (live.updatedAt) {
      if (live.ok) {
        const bits = [];
        if (live.creditsReset) bits.push(`重置 ${live.creditsReset}`);
        bits.push(`更新于 ${fmtTimeOnly(live.updatedAt)}`);
        if (live.source === 'hidden-tab') bits.push('后台读取');
        els.note.textContent = bits.join(' · ');
        els.note.className = 'fc-note ok';
      } else {
        els.note.textContent = live.message || '还没同步到 Flow 数据，点 ↻ 重试';
        els.note.className = 'fc-note err';
      }
    } else {
      els.note.textContent = '点 ↻ 自动在后台读取 Flow 点数与模型（不占前台）';
      els.note.className = 'fc-note';
    }

    // 图片标题行 + 行尾费用
    const imMeta = (schema.image && schema.image.meta && schema.image.meta[cfg.imageModel]) || null;
    const imgBits = [cfg.imageModel || '--', cfg.imageAspectRatio || ''];
    if (imMeta && imMeta.resolution && imMeta.resolution.supported && cfg.imageResolution && cfg.imageResolution !== '无') imgBits.push(cfg.imageResolution);
    if (imMeta && imMeta.thinking && imMeta.thinking.supported && cfg.imageThinking && cfg.imageThinking !== '无') imgBits.push(`思考${cfg.imageThinking}`);
    imgBits.push(cfg.imageCount || '');
    els.imgSum.textContent = imgBits.filter(Boolean).join(' · ');
    els.headSum.textContent = imgBits.filter(Boolean).join(' · ');
    els.headSum.title = els.headSum.textContent;
    const cost = snapshot.cost || {};
    els.imgCost.textContent = `${(cost.image && cost.image.points) ?? 0} 点`;

    // 视频标题行 + 行尾费用
    const vidBits = [cfg.videoModel || '--', cfg.videoSubMode || '', cfg.videoAspectRatio || '', cfg.videoResolution || '', cfg.videoDuration ? `${cfg.videoDuration} 秒` : '', cfg.videoCount || ''];
    els.vidSum.textContent = vidBits.filter(Boolean).join(' · ');
    const vc = cost.video;
    els.vidCost.textContent = vc ? `${vc.approx ? '约 ' : ''}${vc.points} 点` : '--';

    // 最近一次生成：单行小字
    if (last) {
      const mode = last.mode === 'video' ? '视频' : '图片';
      const bits = [mode, last.model || '--', fmtWait(last.waitSeconds)];
      if (last.creditsConsumed !== null && last.creditsConsumed !== undefined) bits.push(`耗 ${last.creditsConsumed}`);
      if (last.creditsAfter !== null && last.creditsAfter !== undefined) bits.push(`余 ${last.creditsAfter}`);
      els.lastVal.textContent = bits.join(' · ');
      els.lastRow.title = `${fmtClock(last.submitTime)} 提交 · ${fmtWait(last.waitSeconds)}${last.prompt ? ' · ' + last.prompt : ''}`;
    } else {
      els.lastVal.textContent = '暂无生成记录';
      els.lastRow.title = '';
    }

    // 记录：折叠，每条两行小字
    els.histSum.textContent = `${history.length} 条`;
    els.historyList.innerHTML = '';
    if (history.length === 0) {
      els.historyList.innerHTML = '<div class="fc-empty">暂无记录</div>';
    } else {
      for (const item of history.slice(0, 20)) {
        const it = document.createElement('div');
        it.className = 'fc-hist-item';
        const l1 = document.createElement('div');
        l1.className = 'fc-hist-line';
        const l = document.createElement('span');
        l.innerHTML = `<b>${esc(item.mode === 'video' ? '视频' : '图片')}</b> · ${esc(item.model || '--')}`;
        const r = document.createElement('span');
        r.textContent = fmtWait(item.waitSeconds);
        l1.appendChild(l); l1.appendChild(r); it.appendChild(l1);
        const l2 = document.createElement('div');
        l2.className = 'fc-hist-sub';
        const bits = [fmtClock(item.submitTime)];
        bits.push(item.creditsConsumed !== null && item.creditsConsumed !== undefined ? `耗 ${item.creditsConsumed} 点` : '点数未显示');
        if (item.creditsAfter !== null && item.creditsAfter !== undefined) bits.push(`余 ${item.creditsAfter}`);
        if (item.prompt) bits.push(item.prompt);
        l2.textContent = bits.join(' · ');
        l2.title = l2.textContent;
        it.appendChild(l2);
        els.historyList.appendChild(it);
      }
    }

    syncAccordion();
    ensureFab();
    positionPanel();
    updateFabDot();
  }

  window.__flow_capsule_render = function (snap) {
    if (!isAlive()) return;
    snapshot = snap;
    lastSnapAt = Date.now();
    try { renderNow(); } catch {}
  };

  // ---------- 生命周期 ----------
  function onResize() {
    try { ensureFab(); positionPanel(); } catch {}
  }
  window.addEventListener('resize', onResize);

  heartbeatTimer = setInterval(() => {
    if (!isAlive()) {
      try { clearInterval(heartbeatTimer); } catch {}
      return;
    }
    try {
      if (!document.getElementById(ROOT_ID)) { root = null; els = null; }
      if (!fab || !fab.isConnected) fab = null;
      ensureFab();
      if (!snapshot || Date.now() - lastSnapAt > 3000) send({ type: 'hello' });
      else {
        renderNow();
        // 顶栏可能被 React 重渲染移除按钮，这里重新挂回
        const grp = getTitlebarGroup();
        if (grp && fab && fab.parentElement !== grp) ensureFab();
      }
      if (refreshing && Date.now() - refreshAt > 20000) {
        refreshing = false;
        try { els?.refreshBtn?.classList.remove('fc-spinning'); } catch {}
      }
    } catch {}
  }, 1200);

  window.__flow_capsule_dispose = function () {
    if (window.__flow_capsule_instance !== INSTANCE_ID) return;
    disposed = true;
    try { clearInterval(heartbeatTimer); } catch {}
    window.removeEventListener('resize', onResize);
    try { root?.remove(); } catch {}
    try { document.querySelectorAll('[id="' + ROOT_ID + '"]').forEach((el) => el.remove()); } catch {}
    try { document.querySelectorAll('[id="' + FAB_ID + '"]').forEach((el) => el.remove()); } catch {}
    try { document.querySelectorAll('[id="' + STYLE_ID + '"]').forEach((el) => el.remove()); } catch {}
    root = null; fab = null; els = null; snapshot = null;
    try { delete window.__flow_capsule_render; } catch {}
    try { delete window.__flow_capsule_dispose; } catch {}
    try { delete window.__flow_capsule_version; } catch {}
    try { delete window.__flow_capsule_instance; } catch {}
  };

  function start() {
    if (disposed) return;
    // 尽快注入顶栏按钮（不等 daemon 推快照），随后再拿数据
    ensureFab();
    if (ensureRoot()) send({ type: 'hello' });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})(__FLOW_CAPSULE_BOOT__);