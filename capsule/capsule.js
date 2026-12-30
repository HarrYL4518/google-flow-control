/**
 * Flow Capsule · 页面内运行时 v4
 * 顶栏小按钮（点击呼出/收起）+ 轻量折叠面板；界面文案跟随 Antigravity 当前语言设置。
 * 数据由 daemon.mjs 通过 window.__flow_capsule_render(snapshot) 推送；操作通过 __flowCapsuleSend 回调。
 */
((boot) => {
  if (window.top !== window) return;
  if (!boot || typeof boot !== 'object') return;

  const VERSION = boot.version || 'flow-capsule-1.4.0';
  const STYLE_ID = 'flow-capsule-style';
  const ROOT_ID = 'flow-capsule-root';
  const FAB_ID = 'flow-capsule-fab';
  const CATALOG = (boot.catalog && typeof boot.catalog === 'object') ? boot.catalog : {};
  const BASE_MESSAGES = CATALOG.en || {};
  const RTL_RE = /^(ar|ckb|dv|he|iw|fa|nqo|ps|sd|ug|ur|yi)([-_]|$)/i;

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
  let locale = 'en';
  const openSec = { image: false, video: false, history: false };
  let panelPos = null;
  let panelDragging = false;
  let lastSnapAt = 0;
  let disposed = false;
  let heartbeatTimer = null;
  let localeObserver = null;
  let refreshing = false;
  let refreshAt = 0;
  let refreshBaseLive = null;

  const CFG_KEYS = [
    'imageModel', 'imageAspectRatio', 'imageCount', 'imageResolution', 'imageThinking',
    'videoModel', 'videoSubMode', 'videoAspectRatio', 'videoResolution', 'videoDuration', 'videoCount',
  ];

  const VALUE_KEYS = {
    '8:1 宽横幅': 'ratio_8_1',
    '4:1 全景': 'ratio_4_1',
    '21:9 电影宽屏': 'ratio_21_9',
    '16:9 宽屏': 'ratio_16_9',
    '3:2 照片': 'ratio_3_2',
    '4:3 电视': 'ratio_4_3',
    '5:4 印刷': 'ratio_5_4',
    '1:8 摩天大楼': 'ratio_1_8',
    '1:4 高横幅': 'ratio_1_4',
    '9:16 故事': 'ratio_9_16',
    '2:3 海报': 'ratio_2_3',
    '3:4 纵向': 'ratio_3_4',
    '4:5 社交': 'ratio_4_5',
    '1:1 头像': 'ratio_1_1',
    '无': 'none',
    '低': 'low',
    '中': 'med',
    '高': 'high',
    '帧': 'submodeFrame',
    '素材': 'submodeClip',
  };

  function resolveLocale(tag) {
    const raw = String(tag || '').trim().replace(/_/g, '-');
    if (!raw) return 'en';
    const low = raw.toLowerCase();
    if (low === 'en-xa') return CATALOG['en-XA'] ? 'en-XA' : 'en';
    for (const l of Object.keys(CATALOG)) if (l.toLowerCase() === low) return l;
    if (/^zh-(tw|hk|mo|hant)/i.test(raw)) return CATALOG['zh-TW'] ? 'zh-TW' : 'en';
    if (/^zh/i.test(raw)) return CATALOG['zh-CN'] ? 'zh-CN' : 'en';
    if (/^pt/i.test(raw)) return CATALOG['pt-BR'] ? 'pt-BR' : 'en';
    if (/^es-419/i.test(raw)) return CATALOG['es-419'] ? 'es-419' : 'en';
    if (/^es/i.test(raw)) return CATALOG.es ? 'es' : 'en';
    if (/^fil/i.test(raw) || /^tl/i.test(raw)) return CATALOG.fil ? 'fil' : 'en';
    const base = low.split('-')[0];
    for (const l of Object.keys(CATALOG)) if (l.toLowerCase() === base) return l;
    return 'en';
  }

  function hostLocale() {
    try {
      const d = document.documentElement && document.documentElement.lang;
      if (d) return d;
    } catch {}
    try {
      let v = localStorage.getItem('agy.locale');
      if (v) {
        v = String(v).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        if (v) return v;
      }
    } catch {}
    try { return navigator.language || 'en'; } catch { return 'en'; }
  }

  function currentLocale() { return resolveLocale(hostLocale()); }
  function isRtl() { return RTL_RE.test(locale); }

  function t(key, vars) {
    const dict = CATALOG[locale] || CATALOG.en || {};
    let s = dict[key];
    if (s === undefined) s = BASE_MESSAGES[key];
    if (s === undefined) s = key;
    if (vars && typeof vars === 'object') {
      s = String(s).replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
    }
    return s;
  }

  function displayValue(v) {
    const key = VALUE_KEYS[String(v)];
    return key ? t(key) : String(v);
  }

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
    if (s < 60) return t('secs', { n: s });
    return t('waitMin', { m: Math.floor(s / 60), s: s % 60 });
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function localDate(tm) {
    if (!tm) return null;
    const s = String(tm);
    if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s) && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  function fmtClock(tm) {
    if (!tm) return '--';
    const d = localDate(tm);
    if (d) return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    const m = String(tm).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    return m ? `${m[2]}-${m[3]} ${m[4]}:${m[5]}` : String(tm);
  }
  function fmtTimeOnly(tm) {
    if (!tm) return '';
    const d = localDate(tm);
    if (d) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    const m = String(tm).match(/[T ](\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : fmtClock(tm);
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

  function fieldHtml(labelKey, key, extraClass, full) {
    return `<div class="fc-field${full ? ' fc-full' : ''}"><div class="fc-field-label" data-i18n="${labelKey}">${esc(t(labelKey))}</div><select class="fc-select${extraClass ? ' ' + extraClass : ''}" data-cfg="${key}"></select></div>`;
  }

  // ---------- 顶栏小按钮 ----------
  const FAB_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.2c.65 4.9 3.5 7.75 8.4 8.4-4.9.65-7.75 3.5-8.4 8.4-.65-4.9-3.5-7.75-8.4-8.4 4.9-.65 7.75-3.5 8.4-8.4z"/><circle cx="18.9" cy="4.8" r="1.15" fill="currentColor" stroke="none"/></svg>';
  const ICON_UP = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 10V2M2.7 5.2 6 2l3.3 3.2"/></svg>';
  const ICON_DOWN = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2v8M2.7 6.8 6 10l3.3-3.2"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.2 6.3 2.5 2.5 5.1-5.5"/></svg>';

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

  function updateFabTexts() {
    if (!fab) return;
    fab.title = t('fabTitle');
    fab.setAttribute('aria-label', t('panelTitle'));
  }

  function createFab() {
    const btn = document.createElement('button');
    btn.id = FAB_ID;
    btn.type = 'button';
    btn.innerHTML = `${FAB_SVG}<span class="fc-fab-dot"></span>`;
    updateFabTexts();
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
    updateFabTexts();
    const group = getTitlebarGroup();
    if (group) {
      if (fab.parentElement !== group) group.appendChild(fab);
      fab.classList.remove('fc-floating');
      fab.style.left = '';
      fab.style.top = '';
    } else {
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
    root.lang = locale;
    root.dir = isRtl() ? 'rtl' : 'ltr';
    root.innerHTML = [
      '<div class="fc-panel">',
      `  <div class="fc-head" data-i18n-title="dragHint" title="${esc(t('dragHint'))}">`,
      '    <span class="fc-dot" data-el="dot"></span>',
      '    <span class="fc-flow">Flow</span>',
      '    <span class="fc-sep"></span>',
      '    <span class="fc-head-sum" data-el="headSum">--</span>',
      `    <span class="fc-head-r"><span class="fc-credits none" data-el="credits">${esc(t('creditsNone'))}</span><button type="button" class="fc-refresh" data-i18n-title="refreshTitle" title="${esc(t('refreshTitle'))}">↻</button></span>`,
      '  </div>',
      '  <div class="fc-note-row">',
      `    <div class="fc-note" data-el="note" data-i18n="noteDefault">${esc(t('noteDefault'))}</div>`,
      '    <button type="button" class="fc-update" data-el="updateBtn" hidden><span class="fc-update-ic" data-el="updateIcon"></span><span class="fc-update-text" data-el="updateText"></span></button>',
      '  </div>',

      '  <div class="fc-acc" data-sec="image">',
      `    <button type="button" class="fc-acc-head" data-head="image"><span class="fc-acc-title" data-i18n="secImage">${esc(t('secImage'))}</span><span class="fc-acc-sum" data-el="imgSum">--</span><span class="fc-acc-cost" data-el="imgCost">${esc(t('pts', { n: 0 }))}</span><span class="fc-chev">▸</span></button>`,
      '    <div class="fc-acc-body">',
      '      <div class="fc-grid">' + fieldHtml('fldModel', 'imageModel', 'fc-accent', true) + '</div>',
      '      <div class="fc-grid">' + fieldHtml('fldRatio', 'imageAspectRatio') + fieldHtml('fldCount', 'imageCount') + '</div>',
      '      <div class="fc-grid">' + fieldHtml('fldResolution', 'imageResolution') + fieldHtml('fldThinking', 'imageThinking') + '</div>',
      '    </div>',
      '  </div>',

      '  <div class="fc-acc" data-sec="video">',
      `    <button type="button" class="fc-acc-head" data-head="video"><span class="fc-acc-title" data-i18n="secVideo">${esc(t('secVideo'))}</span><span class="fc-acc-sum" data-el="vidSum">--</span><span class="fc-acc-cost" data-el="vidCost">--</span><span class="fc-chev">▸</span></button>`,
      '    <div class="fc-acc-body">',
      '      <div class="fc-grid">' + fieldHtml('fldModel', 'videoModel', 'fc-accent', true) + '</div>',
      '      <div class="fc-grid">' + fieldHtml('fldMode', 'videoSubMode') + fieldHtml('fldRatio', 'videoAspectRatio') + '</div>',
      '      <div class="fc-grid">' + fieldHtml('fldQuality', 'videoResolution') + fieldHtml('fldDuration', 'videoDuration') + '</div>',
      '      <div class="fc-grid">' + fieldHtml('fldCount', 'videoCount') + '<div></div></div>',
      '    </div>',
      '  </div>',

      `  <div class="fc-last" data-el="last"><span class="fc-last-k" data-i18n="last">${esc(t('last'))}</span><span class="fc-last-v" data-el="lastVal">${esc(t('lastEmpty'))}</span></div>`,

      '  <div class="fc-acc" data-sec="history">',
      `    <button type="button" class="fc-acc-head" data-head="history"><span class="fc-acc-title" data-i18n="secHistory">${esc(t('secHistory'))}</span><span class="fc-acc-sum" data-el="histSum">${esc(t('historyCount', { n: 0 }))}</span><span class="fc-chev">▸</span></button>`,
      `    <div class="fc-acc-body"><div class="fc-hist-list" data-el="historyList"><div class="fc-empty">${esc(t('historyEmpty'))}</div></div></div>`,
      '  </div>',
      '</div>',
    ].join('');

    els = {
      panel: root.querySelector('.fc-panel'),
      dot: root.querySelector('[data-el="dot"]'),
      headSum: root.querySelector('[data-el="headSum"]'),
      credits: root.querySelector('[data-el="credits"]'),
      note: root.querySelector('[data-el="note"]'),
      noteRow: root.querySelector('.fc-note-row'),
      updateBtn: root.querySelector('[data-el="updateBtn"]'),
      updateIcon: root.querySelector('[data-el="updateIcon"]'),
      updateText: root.querySelector('[data-el="updateText"]'),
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
      els.note.textContent = t('noteLoading');
      els.note.className = 'fc-note';
      updateFabDot();
      send({ type: 'refresh' });
    });

    els.updateBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const st = snapshot && snapshot.update ? snapshot.update.status : null;
      if (st === 'downloading' || st === 'installing' || st === 'installed') return;
      send({ type: 'installUpdate' });
    });

    root.querySelectorAll('.fc-acc-head').forEach((headBtn) => {
      headBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const sec = headBtn.getAttribute('data-head');
        openSec[sec] = !openSec[sec];
        syncAccordion();
      });
    });

    applyStaticTexts();
    return root;
  }

  function applyStaticTexts() {
    if (!root) return;
    root.lang = locale;
    root.dir = isRtl() ? 'rtl' : 'ltr';
    root.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    root.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) el.title = t(key);
    });
    updateFabTexts();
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
    const up = snapshot && snapshot.update;
    const st = up && up.status;
    const hasUpdate = st === 'available' || st === 'downloading' || st === 'installing' || st === 'error';
    if (dot) {
      dot.className = 'fc-fab-dot' + (hasUpdate ? ' fc-update-dot' : '') + ((st === 'downloading' || st === 'installing') ? ' fc-pulse' : '');
    }
    fab.classList.toggle('fc-active', isOpen);
  }

  function toggleOpen(force) {
    isOpen = typeof force === 'boolean' ? force : !isOpen;
    if (isOpen) {
      panelPos = null;
      ensureRoot();
      ensureFab();
    }
    if (root) root.classList.toggle('fc-open', isOpen);
    positionPanel();
    updateFabDot();
  }

  // ---------- 下拉选项 ----------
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
        const th = imMeta && imMeta.thinking;
        if (th && th.supported) return { values: th.options, labels: null, disabled: false };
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
        if (!r.supported) return { values: [r.fixed], labels: [String(r.fixed)], disabled: true };
        return { values: r.options, labels: null, disabled: false };
      }
      case 'videoDuration': {
        const d = vmMeta && vmMeta.durations;
        if (!d) return { values: ['无'], labels: null, disabled: true };
        if (!d.supported) return { values: [String(d.fixed)], labels: [t('secsFixed', { n: d.fixed })], disabled: true };
        return { values: d.options.map(String), labels: d.options.map((n) => t('secs', { n })), disabled: false };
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

    const sig = `${locale}|${opt.disabled ? 1 : 0}|${values.join('\u0001')}|${labels ? labels.join('\u0001') : ''}`;
    if (sel.getAttribute('data-sig') !== sig) {
      sel.innerHTML = '';
      values.forEach((v, i) => {
        const o = document.createElement('option');
        o.value = String(v);
        o.textContent = labels && labels[i] !== undefined ? labels[i] : displayValue(v);
        sel.appendChild(o);
      });
      sel.setAttribute('data-sig', sig);
    }
    if (sel.disabled !== !!opt.disabled) sel.disabled = !!opt.disabled;
    if (sel.value !== current) sel.value = current;
  }

  // ---------- 更新按钮 ----------
  function renderUpdateButton() {
    if (!els || !els.updateBtn) return;
    const btn = els.updateBtn;
    const up = snapshot && snapshot.update;
    if (!up || !up.latestVersion || !up.status || up.status === 'idle') {
      btn.hidden = true;
      btn.removeAttribute('data-state');
      updateFabDot();
      return;
    }
    if (up.status === 'installed' && up.installedAt) {
      const t0 = Date.parse(up.installedAt);
      if (Number.isFinite(t0) && Date.now() - t0 > 60000) { btn.hidden = true; updateFabDot(); return; }
    }
    let text = '';
    let title = '';
    let icon = ICON_UP;
    if (up.status === 'available') {
      text = `v${up.latestVersion}`;
      title = t('updateAvailable', { v: up.latestVersion });
      icon = ICON_UP;
    } else if (up.status === 'downloading') {
      const p = Math.max(0, Math.min(100, Math.round(Number(up.progress) || 0)));
      text = `${p}%`;
      title = t('updateDownloading', { v: up.latestVersion, p });
      icon = ICON_DOWN;
    } else if (up.status === 'installing') {
      text = '…';
      title = t('updateInstalling', { v: up.latestVersion });
      icon = ICON_DOWN;
    } else if (up.status === 'installed') {
      text = t('installedShort');
      title = t('updateInstalled', { v: up.latestVersion });
      icon = ICON_CHECK;
    } else if (up.status === 'error') {
      text = t('retry');
      title = t('updateFailed', { err: up.error || t('unknownError') });
      icon = ICON_UP;
    } else {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    btn.dataset.state = up.status;
    btn.disabled = up.status === 'downloading' || up.status === 'installing' || up.status === 'installed';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    if (els.updateIcon && els.updateIcon.innerHTML !== icon) els.updateIcon.innerHTML = icon;
    if (els.updateText && els.updateText.textContent !== text) els.updateText.textContent = text;
    updateFabDot();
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

    if (refreshing && ((live.updatedAt && live.updatedAt !== refreshBaseLive) || Date.now() - refreshAt > 20000)) {
      refreshing = false;
      if (els && els.refreshBtn) els.refreshBtn.classList.remove('fc-spinning');
    }

    const creditsVal = live.credits !== null && live.credits !== undefined
      ? live.credits
      : (last && last.creditsAfter !== null && last.creditsAfter !== undefined ? last.creditsAfter : null);
    els.credits.textContent = creditsVal !== null ? t('credits', { n: creditsVal }) : t('creditsNone');
    els.credits.className = creditsVal !== null ? 'fc-credits' : 'fc-credits none';
    let dotCls = '';
    if (refreshing) dotCls = 'busy';
    else if (live.ok) dotCls = 'ok';
    else if (live.updatedAt) dotCls = 'err';
    if (els.dot) els.dot.className = `fc-dot${dotCls ? ' ' + dotCls : ''}`;

    if (refreshing) {
      els.note.textContent = t('noteLoading');
      els.note.className = 'fc-note';
    } else if (live.updatedAt) {
      if (live.ok) {
        const bits = [];
        if (live.creditsReset) bits.push(t('noteReset', { t: live.creditsReset }));
        bits.push(t('noteUpdated', { t: fmtTimeOnly(live.updatedAt) }));
        if (live.source === 'hidden-tab') bits.push(t('noteBackground'));
        els.note.textContent = bits.join(' · ');
        els.note.className = 'fc-note ok';
      } else {
        const msg = live.messageKey ? t(live.messageKey, live.messageParams) : (live.message || t('noteRetry'));
        els.note.textContent = msg;
        els.note.className = 'fc-note err';
      }
    } else {
      els.note.textContent = t('noteDefault');
      els.note.className = 'fc-note';
    }
    renderUpdateButton();

    const imMeta = (schema.image && schema.image.meta && schema.image.meta[cfg.imageModel]) || null;
    const imgBits = [cfg.imageModel || '--', displayValue(cfg.imageAspectRatio || '')];
    if (imMeta && imMeta.resolution && imMeta.resolution.supported && cfg.imageResolution && cfg.imageResolution !== '无') imgBits.push(displayValue(cfg.imageResolution));
    if (imMeta && imMeta.thinking && imMeta.thinking.supported && cfg.imageThinking && cfg.imageThinking !== '无') imgBits.push(t('thinkingTag', { v: displayValue(cfg.imageThinking) }));
    imgBits.push(cfg.imageCount || '');
    els.imgSum.textContent = imgBits.filter(Boolean).join(' · ');
    els.headSum.textContent = imgBits.filter(Boolean).join(' · ');
    els.headSum.title = els.headSum.textContent;
    const cost = snapshot.cost || {};
    els.imgCost.textContent = t('pts', { n: (cost.image && cost.image.points) ?? 0 });

    const vidBits = [
      cfg.videoModel || '--',
      displayValue(cfg.videoSubMode || ''),
      displayValue(cfg.videoAspectRatio || ''),
      displayValue(cfg.videoResolution || ''),
      cfg.videoDuration ? t('secs', { n: cfg.videoDuration }) : '',
      cfg.videoCount || '',
    ];
    els.vidSum.textContent = vidBits.filter(Boolean).join(' · ');
    const vc = cost.video;
    els.vidCost.textContent = vc ? (vc.approx ? t('ptsApprox', { n: vc.points }) : t('pts', { n: vc.points })) : '--';

    if (last) {
      const mode = last.mode === 'video' ? t('modeVideo') : t('modeImage');
      const bits = [mode, last.model || '--', fmtWait(last.waitSeconds)];
      if (last.creditsConsumed !== null && last.creditsConsumed !== undefined) bits.push(t('used', { n: last.creditsConsumed }));
      if (last.creditsAfter !== null && last.creditsAfter !== undefined) bits.push(t('left', { n: last.creditsAfter }));
      els.lastVal.textContent = bits.join(' · ');
      els.lastRow.title = `${t('submitted', { t: fmtClock(last.submitTime) })} · ${fmtWait(last.waitSeconds)}${last.prompt ? ' · ' + last.prompt : ''}`;
    } else {
      els.lastVal.textContent = t('lastEmpty');
      els.lastRow.title = '';
    }

    els.histSum.textContent = t('historyCount', { n: history.length });
    els.historyList.innerHTML = '';
    if (history.length === 0) {
      els.historyList.innerHTML = `<div class="fc-empty">${esc(t('historyEmpty'))}</div>`;
    } else {
      for (const item of history.slice(0, 20)) {
        const it = document.createElement('div');
        it.className = 'fc-hist-item';
        const l1 = document.createElement('div');
        l1.className = 'fc-hist-line';
        const l = document.createElement('span');
        l.innerHTML = `<b>${esc(item.mode === 'video' ? t('modeVideo') : t('modeImage'))}</b> · ${esc(item.model || '--')}`;
        const r = document.createElement('span');
        r.textContent = fmtWait(item.waitSeconds);
        l1.appendChild(l); l1.appendChild(r); it.appendChild(l1);
        const l2 = document.createElement('div');
        l2.className = 'fc-hist-sub';
        const bits = [fmtClock(item.submitTime)];
        bits.push(item.creditsConsumed !== null && item.creditsConsumed !== undefined ? t('historyUsed', { n: item.creditsConsumed }) : t('pointsNotShown'));
        if (item.creditsAfter !== null && item.creditsAfter !== undefined) bits.push(t('left', { n: item.creditsAfter }));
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

  // ---------- 语言跟随 ----------
  function syncLocale(options) {
    const notify = !!(options && options.notify);
    const next = currentLocale();
    const changed = next !== locale;
    if (!changed && !notify) return;
    locale = next;
    if (root) applyStaticTexts();
    if (changed || notify) send({ type: 'hello', locale });
    if (snapshot) {
      try { renderNow(); } catch {}
    }
  }

  function observeLocale() {
    try {
      const html = document.documentElement;
      if (!html) return;
      localeObserver = new MutationObserver(() => {
        const next = currentLocale();
        if (next !== locale) {
          locale = next;
          if (root) applyStaticTexts();
          send({ type: 'hello', locale });
          if (snapshot) { try { renderNow(); } catch {} }
        }
      });
      localeObserver.observe(html, { attributes: true, attributeFilter: ['lang', 'dir'] });
    } catch {}
  }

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
      const cur = currentLocale();
      if (cur !== locale) {
        locale = cur;
        if (root) applyStaticTexts();
        send({ type: 'hello', locale });
      }
      ensureFab();
      if (!snapshot || Date.now() - lastSnapAt > 3000) send({ type: 'hello', locale });
      else {
        renderNow();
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
    try { localeObserver?.disconnect(); } catch {}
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
    locale = currentLocale();
    observeLocale();
    ensureFab();
    if (ensureRoot()) send({ type: 'hello', locale });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})(__FLOW_CAPSULE_BOOT__);
