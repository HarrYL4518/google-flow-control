/**
 * Flow Capsule · 模型参数规格（来源：google-flow-models-spec.md，2026-12-30 实测，Google AI Pro）
 * 同时供 daemon.mjs 做配置校验、费用估算、以及 Flow 页面信息解析。
 */

export const IMAGE_RATIOS = [
  '8:1 宽横幅', '4:1 全景', '21:9 电影宽屏', '16:9 宽屏', '3:2 照片', '4:3 电视', '5:4 印刷',
  '1:8 摩天大楼', '1:4 高横幅', '9:16 故事', '2:3 海报', '3:4 纵向', '4:5 社交', '1:1 头像',
];
export const COUNTS = ['x1', 'x2', 'x3', 'x4'];
export const VIDEO_RATIOS = ['16:9', '9:16'];
export const VIDEO_SUBMODES = ['帧', '素材'];
export const VIDEO_DURATIONS_OMNI = Array.from({ length: 13 }, (_, i) => i + 3); // 3..15

export const IMAGE_MODELS = {
  'Nano Banana 2 Lite': {
    resolution: { supported: false, options: [] },
    thinking: { supported: false, options: [] },
    ratios: IMAGE_RATIOS,
    counts: COUNTS,
    cost: 0,
  },
  'Nano Banana 2.1': {
    resolution: { supported: false, options: [] },
    thinking: { supported: true, options: ['低', '中', '高'], default: '高' },
    ratios: IMAGE_RATIOS,
    counts: COUNTS,
    cost: 0,
  },
  'Nano Banana 3': {
    resolution: { supported: true, options: ['1K', '2K'], default: '2K' },
    thinking: { supported: true, options: ['低', '中', '高'], default: '中' },
    ratios: IMAGE_RATIOS,
    counts: COUNTS,
    cost: 0,
  },
};

// Omni 1.2 Flash 实测单条（x1）点数表，键为时长（秒）
export const OMNI_COST_TABLE = {
  '360p': { 3: 3, 4: 4, 8: 8, 15: 20 },
  '720p': { 3: 9, 4: 12, 8: 24, 9: 27, 10: 30, 11: 36, 15: 60 },
};

export const VIDEO_MODELS = {
  'Omni 1.2 Flash': {
    ratios: VIDEO_RATIOS,
    subModes: VIDEO_SUBMODES,
    resolutions: { supported: true, options: ['360p', '720p'], default: '720p' },
    durations: { supported: true, options: VIDEO_DURATIONS_OMNI, default: 8, unit: '秒' },
    counts: COUNTS,
    costMode: 'table',
  },
  'Veo 3.1 - Lite': {
    ratios: VIDEO_RATIOS,
    subModes: VIDEO_SUBMODES,
    resolutions: { supported: false, fixed: '720p', options: ['720p'] },
    durations: { supported: false, fixed: 8, options: [8], unit: '秒' },
    counts: COUNTS,
    costMode: 'flat',
    flatCost: 10,
  },
};

export const DEFAULT_CONFIG = {
  imageModel: 'Nano Banana 3',
  imageAspectRatio: '16:9 宽屏',
  imageResolution: '2K',
  imageThinking: '中',
  imageCount: 'x1',
  videoModel: 'Veo 3.1 - Lite',
  videoSubMode: '帧',
  videoAspectRatio: '16:9',
  videoResolution: '720p',
  videoDuration: 8,
  videoCount: 'x1',
  updatedAt: null,
};

const CONFIG_KEYS = Object.keys(DEFAULT_CONFIG).filter((k) => k !== 'updatedAt');
const numOfCount = (c) => Math.min(4, Math.max(1, parseInt(String(c || 'x1').replace(/[^\d]/g, ''), 10) || 1));

/** 把任意写法的配置收敛到合法值；兼容旧版字段（aspectRatio / resolution）。返回补丁后的完整配置。 */
export function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULT_CONFIG };

  // 兼容旧字段迁移
  let legacyRatio = typeof src.aspectRatio === 'string' ? src.aspectRatio : null;
  let legacyRes = typeof src.resolution === 'string' ? src.resolution : null;
  if (legacyRatio && !src.imageAspectRatio) {
    const map = { '16:9': '16:9 宽屏', '9:16': '9:16 故事', '1:1': '1:1 头像' };
    out.imageAspectRatio = map[legacyRatio] || DEFAULT_CONFIG.imageAspectRatio;
    if (['16:9', '9:16'].includes(legacyRatio)) out.videoAspectRatio = legacyRatio;
  }
  if (legacyRes && !src.imageResolution) {
    if (['1K', '2K'].includes(legacyRes)) out.imageResolution = legacyRes;
    if (['360p', '720p'].includes(legacyRes)) out.videoResolution = legacyRes;
  }

  if (typeof src.imageModel === 'string' && IMAGE_MODELS[src.imageModel]) out.imageModel = src.imageModel;
  if (typeof src.videoModel === 'string' && VIDEO_MODELS[src.videoModel]) out.videoModel = src.videoModel;

  if (typeof src.imageAspectRatio === 'string' && IMAGE_RATIOS.includes(src.imageAspectRatio)) out.imageAspectRatio = src.imageAspectRatio;
  if (typeof src.imageResolution === 'string' && ['1K', '2K'].includes(src.imageResolution)) out.imageResolution = src.imageResolution;
  if (typeof src.imageThinking === 'string' && ['低', '中', '高'].includes(src.imageThinking)) out.imageThinking = src.imageThinking;
  if (typeof src.imageCount === 'string' && COUNTS.includes(src.imageCount)) out.imageCount = src.imageCount;

  if (typeof src.videoSubMode === 'string' && VIDEO_SUBMODES.includes(src.videoSubMode)) out.videoSubMode = src.videoSubMode;
  if (typeof src.videoAspectRatio === 'string' && VIDEO_RATIOS.includes(src.videoAspectRatio)) out.videoAspectRatio = src.videoAspectRatio;
  if (typeof src.videoResolution === 'string' && ['360p', '720p'].includes(src.videoResolution)) out.videoResolution = src.videoResolution;
  if (src.videoDuration !== undefined) {
    const d = Math.round(Number(src.videoDuration));
    if (Number.isFinite(d) && d >= 3 && d <= 15) out.videoDuration = d;
  }
  if (typeof src.videoCount === 'string' && COUNTS.includes(src.videoCount)) out.videoCount = src.videoCount;

  // 按模型约束收敛
  const im = IMAGE_MODELS[out.imageModel];
  if (!im.resolution.supported) out.imageResolution = null;
  if (!im.thinking.supported) out.imageThinking = null;

  const vm = VIDEO_MODELS[out.videoModel];
  if (!vm.resolutions.supported) out.videoResolution = vm.resolutions.fixed;
  if (!vm.durations.supported) out.videoDuration = vm.durations.fixed;

  if (typeof src.updatedAt === 'string') out.updatedAt = src.updatedAt;
  return out;
}

/** 校验来自 UI 的补丁（白名单 + 范围），返回仅包含合法字段的 patch */
export function sanitizePatch(patch) {
  const p = patch && typeof patch === 'object' ? patch : {};
  const out = {};
  if (typeof p.imageModel === 'string' && IMAGE_MODELS[p.imageModel]) out.imageModel = p.imageModel;
  if (typeof p.videoModel === 'string' && VIDEO_MODELS[p.videoModel]) out.videoModel = p.videoModel;
  if (typeof p.imageAspectRatio === 'string' && IMAGE_RATIOS.includes(p.imageAspectRatio)) out.imageAspectRatio = p.imageAspectRatio;
  if (typeof p.imageResolution === 'string' && ['1K', '2K'].includes(p.imageResolution)) out.imageResolution = p.imageResolution;
  if (typeof p.imageThinking === 'string' && ['低', '中', '高'].includes(p.imageThinking)) out.imageThinking = p.imageThinking;
  if (typeof p.imageCount === 'string' && COUNTS.includes(p.imageCount)) out.imageCount = p.imageCount;
  if (typeof p.videoSubMode === 'string' && VIDEO_SUBMODES.includes(p.videoSubMode)) out.videoSubMode = p.videoSubMode;
  if (typeof p.videoAspectRatio === 'string' && VIDEO_RATIOS.includes(p.videoAspectRatio)) out.videoAspectRatio = p.videoAspectRatio;
  if (typeof p.videoResolution === 'string' && ['360p', '720p'].includes(p.videoResolution)) out.videoResolution = p.videoResolution;
  if (p.videoDuration !== undefined) {
    const d = Math.round(Number(p.videoDuration));
    if (Number.isFinite(d) && d >= 3 && d <= 15) out.videoDuration = d;
  }
  if (typeof p.videoCount === 'string' && COUNTS.includes(p.videoCount)) out.videoCount = p.videoCount;
  return out;
}

/** 预估费用：返回 { points, approx, per, detail } */
export function estimateVideoCost(videoModel, videoResolution, duration, count) {
  const n = numOfCount(count);
  if (videoModel === 'Veo 3.1 - Lite') {
    return { points: 10 * n, approx: false, per: 10, detail: `720p · 8 秒固定 · ${count || 'x1'}` };
  }
  if (videoModel === 'Omni 1.2 Flash') {
    const table = OMNI_COST_TABLE[videoResolution === '360p' ? '360p' : '720p'];
    const d = Math.min(15, Math.max(3, Math.round(Number(duration) || 8)));
    const res = videoResolution === '360p' ? '360p' : '720p';
    if (table[d] !== undefined) {
      return { points: table[d] * n, approx: false, per: table[d], detail: `${res} · ${d} 秒 · ${count || 'x1'}` };
    }
    const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
    let lo = keys[0];
    let hi = keys[keys.length - 1];
    for (let i = 0; i < keys.length - 1; i++) {
      if (d >= keys[i] && d <= keys[i + 1]) { lo = keys[i]; hi = keys[i + 1]; break; }
    }
    const t = (d - lo) / (hi - lo);
    const per = Math.round(table[lo] + (table[hi] - table[lo]) * t);
    return { points: per * n, approx: true, per, detail: `${res} · ${d} 秒 · ${count || 'x1'}` };
  }
  return null;
}

/** 供 UI 使用的 schema（下拉列表选项 + 条件显示规则） */
export function buildSchema() {
  return {
    image: { models: Object.keys(IMAGE_MODELS), ratios: IMAGE_RATIOS, counts: COUNTS, meta: IMAGE_MODELS },
    video: { models: Object.keys(VIDEO_MODELS), ratios: VIDEO_RATIOS, subModes: VIDEO_SUBMODES, counts: COUNTS, meta: VIDEO_MODELS },
  };
}

// ---------------- Flow 页面信息解析 ----------------
/** 在 Flow 页面里执行的采集表达式（只读） */
export const FLOW_GATHER_EXPR = `JSON.stringify((() => {
  const text = (document.body ? document.body.innerText : '').slice(0, 200000);
  const options = [];
  try {
    document.querySelectorAll('[role="option"],[role="menuitemradio"],[role="menuitem"],[role="radio"],option,[aria-haspopup]').forEach((el) => {
      const s = ((el.innerText || el.getAttribute('aria-label') || '') + '').trim();
      if (s && s.length <= 60) options.push(s.split('\\n')[0].trim());
    });
  } catch {}
  return { href: location.href, title: document.title, text, options: [...new Set(options)].slice(0, 300) };
})())`;

/**
 * 用于"后台新建的临时 Flow 页"的自动采集表达式：点数默认藏在账号菜单里，
 * 若页面文本没有点数就点开账号按钮读一次；再点开设置触发器拿"生成将消耗 N 个点数"。
 * 只用于 daemon 自己创建、采集完即销毁的隐藏页，不会动用户正在看的标签页。
 */
export const FLOW_GATHER_AUTO_EXPR = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const texts = [];
  const opts = [];
  const collect = () => {
    const text = (document.body ? document.body.innerText : '').slice(0, 200000);
    texts.push(text);
    try {
      document.querySelectorAll('[role="option"],[role="menuitemradio"],[role="menuitem"],[role="radio"],option,[aria-haspopup]').forEach((el) => {
        const s = ((el.innerText || el.getAttribute('aria-label') || '') + '').trim();
        if (s && s.length <= 60) opts.push(s.split('\\n')[0].trim());
      });
    } catch {}
  };
  collect();
  let all = texts.join('\\n');
  if (!/Google Flow\\s*点数/i.test(all)) {
    try {
      const acct = document.querySelector('button[aria-label="账号详情"], button.header-user-button, [class*="header-user-button"]');
      if (acct) { acct.click(); await sleep(1000); collect(); all = texts.join('\\n'); }
    } catch {}
  }
  if (/您希望创作什么|设置触发器|开始生成|settings-trigger/.test(all) || [...document.querySelectorAll('button')].some((b) => /settings-trigger/.test(String(b.className)) || b.getAttribute('aria-label') === '设置触发器')) {
    try {
      const trig = [...document.querySelectorAll('button')].find((b) => /settings-trigger/.test(String(b.className)) || b.getAttribute('aria-label') === '设置触发器');
      if (trig) { trig.click(); await sleep(800); collect(); }
    } catch {}
  }
  return JSON.stringify({ href: location.href, title: document.title, text: texts.join('\\n'), options: [...new Set(opts)].slice(0, 300) });
})()`;

/**
 * 解析从 Flow 页面采集到的内容。
 * 注意：点数/重置时间只有在页面上可见（例如账户菜单或额度提示）时才能读到；模型清单只有展开下拉菜单时才完整。
 */
export function parseFlowGather(raw) {
  const obj = typeof raw === 'string' ? JSON.parse(raw) : raw || {};
  const text = String(obj.text || '');
  const options = Array.isArray(obj.options) ? obj.options.map(String) : [];
  const corpus = `${text}\n${options.join('\n')}`;

  let credits = null;
  for (const re of [
    /([\d][\d,]{0,9})\s*个?\s*Google Flow\s*点数/i,
    /(?:剩余|可用|余额)[^\d\n]{0,8}([\d][\d,]{0,9})\s*(?:个)?\s*(?:点数|credits)/i,
    /Google Flow\s*(?:点数|credits)[^\d\n]{0,6}([\d][\d,]{0,9})/i,
  ]) {
    const m = corpus.match(re);
    if (m) {
      const n = parseInt(m[1].replace(/,/g, ''), 10);
      if (Number.isFinite(n)) { credits = n; break; }
    }
  }

  let creditsReset = null;
  const r = corpus.match(/重置时间\s*[：:]?\s*([0-9]{1,2}\s*月\s*[0-9]{1,2}\s*日[^\n)）]{0,16})/);
  if (r) creditsReset = r[1].trim();

  let costNow = null;
  const cm = corpus.match(/生成将?消耗\s*([\d,]+)\s*个?\s*点数/);
  if (cm) costNow = parseInt(cm[1].replace(/,/g, ''), 10);

  const modelRe = /\b(Nano Banana(?:\s+\d+(?:\.\d+)?)?(?:\s+Lite)?|Omni\s+\d+(?:\.\d+)?(?:\s+Flash)?|Veo\s+\d+(?:\.\d+)?(?:\s*-\s*Lite)?)\b/g;
  const models = [];
  let mm;
  while ((mm = modelRe.exec(corpus))) {
    const name = mm[1].replace(/\s+/g, ' ').replace(/\s*-\s*/g, ' - ').trim();
    if (!models.includes(name)) models.push(name);
  }

  const ratios = [];
  for (const s of [...options, ...text.split('\n').map((x) => x.trim())]) {
    if (/^\d{1,2}:\d{1,2}(\s+[\u4e00-\u9fa5]{2,6})?$/.test(s) && s.length <= 16 && !ratios.includes(s)) ratios.push(s);
  }

  return {
    credits,
    creditsReset,
    costNow,
    models,
    ratios: ratios.slice(0, 24),
    optionsSample: options.slice(0, 40),
    pageTitle: String(obj.title || ''),
    pageUrl: String(obj.href || ''),
  };
}