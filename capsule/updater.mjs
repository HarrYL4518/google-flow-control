/**
 * Auto-updater for google-flow-control.
 * Checks the GitHub latest release, downloads the official installer zip,
 * validates it and copies the plugin/capsule/skill/rule files into place.
 * Never touches user data or mcp_config.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

export const DEFAULT_FEED_URL = 'https://api.github.com/repos/HarrYL4518/google-flow-control/releases/latest';
export const RELEASE_ASSET_NAME = 'google-flow-control-installer.zip';

const PLUGIN_FILES = [
  'server.mjs',
  'flow-driver.mjs',
  'spec.mjs',
  'panel.html',
  'generated.html',
  'plugin.json',
  'i18n.mjs',
  'version.mjs',
];
const CAPSULE_FILES = [
  'daemon.mjs',
  'updater.mjs',
  'spec.mjs',
  'capsule.js',
  'capsule.css',
  'install.mjs',
  'i18n.mjs',
  'version.mjs',
];

export function parseVersion(v) {
  const s = String(v || '').trim().replace(/^v/i, '').split(/[+ -]/)[0];
  const m = s.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!m) return null;
  return [Number(m[1]) || 0, Number(m[2]) || 0, Number(m[3]) || 0];
}

export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export async function checkLatestRelease(options = {}) {
  const feedUrl = options.feedUrl || process.env.FLOW_UPDATE_FEED_URL || DEFAULT_FEED_URL;
  const timeoutMs = options.timeoutMs || 15000;
  const res = await fetch(feedUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'google-flow-control-updater',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
  const data = await res.json();
  if (!data || typeof data !== 'object') throw new Error('Invalid release response');
  if (data.draft) throw new Error('Latest release is a draft');
  const version = String(data.tag_name || data.name || '').trim().replace(/^v/i, '');
  if (!parseVersion(version)) throw new Error('Invalid release version');
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const asset = assets.find((a) => a && a.name === RELEASE_ASSET_NAME)
    || assets.find((a) => a && /installer\.zip$/i.test(String(a.name || '')));
  return {
    version,
    tag: String(data.tag_name || `v${version}`),
    htmlUrl: data.html_url || '',
    publishedAt: data.published_at || '',
    releaseNotes: data.body || '',
    assetUrl: asset?.browser_download_url || '',
    assetSize: Number(asset?.size) || 0,
  };
}

export function resolveInstallDirs(capsuleDir) {
  const antigravityDir = path.dirname(capsuleDir);
  const geminiDir = path.dirname(antigravityDir);
  return {
    capsuleDir,
    antigravityDir,
    geminiDir,
    pluginDir: path.join(geminiDir, 'config', 'plugins', 'google-flow-control'),
    skillDir: path.join(antigravityDir, 'skills', 'google-flow-auto'),
    rulePath: path.join(geminiDir, 'config', 'GEMINI.md'),
  };
}

async function downloadFile(url, destPath, onProgress) {
  const isLocalTest = process.env.FLOW_UPDATE_TEST_ALLOW_HTTP === '1' && /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(String(url || ''));
  if (!/^https:\/\//i.test(String(url || '')) && !isLocalTest) throw new Error('Refusing non-HTTPS download URL');
  const res = await fetch(url, {
    headers: { 'User-Agent': 'google-flow-control-updater' },
    redirect: 'follow',
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body) throw new Error('Empty download response');
  const fd = fs.openSync(destPath, 'w');
  let received = 0;
  let lastPct = -1;
  try {
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      fs.writeSync(fd, Buffer.from(value));
      received += value.length;
      const pct = total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : 0;
      if (pct !== lastPct) {
        lastPct = pct;
        if (typeof onProgress === 'function') {
          try { onProgress({ percent: pct, received, total }); } catch {}
        }
      }
    }
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
  if (received < 10000) throw new Error('Downloaded archive is too small');
  if (typeof onProgress === 'function') { try { onProgress({ percent: 100, received, total }); } catch {} }
  return { bytes: received };
}

function extractZip(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  let r = spawnSync('tar', ['-xf', zipPath, '-C', destDir], { windowsHide: true, encoding: 'utf8' });
  if (r.status === 0) return;
  if (process.platform === 'win32') {
    const ps = `Expand-Archive -LiteralPath ${JSON.stringify(zipPath)} -DestinationPath ${JSON.stringify(destDir)} -Force`;
    r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, encoding: 'utf8' });
    if (r.status === 0) return;
  }
  throw new Error(`Archive extract failed: ${String(r.stderr || r.error || '').slice(0, 160)}`);
}

function findPackageRoot(dir, depth = 0) {
  if (!dir || depth > 4) return null;
  const hasPlugin = fs.existsSync(path.join(dir, 'plugin', 'server.mjs'));
  const hasCapsule = fs.existsSync(path.join(dir, 'capsule', 'daemon.mjs'));
  if (hasPlugin && hasCapsule) return dir;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    if (ent.name === '__MACOSX') continue;
    const found = findPackageRoot(path.join(dir, ent.name), depth + 1);
    if (found) return found;
  }
  return null;
}

function readVersionFromFile(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const m = text.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
    return m ? m[1] : '';
  } catch { return ''; }
}

function replaceRuleBlock(rulePath, incomingRule) {
  try {
    fs.mkdirSync(path.dirname(rulePath), { recursive: true });
    const block = String(incomingRule || '').trim();
    if (!block) return;
    let cur = '';
    try { cur = fs.readFileSync(rulePath, 'utf8'); } catch {}
    const start = '<!-- google-flow-auto:start -->';
    const end = '<!-- google-flow-auto:end -->';
    const i = cur.indexOf(start);
    const j = cur.indexOf(end);
    let next;
    if (i !== -1 && j !== -1 && j > i) {
      next = cur.slice(0, i) + block + cur.slice(j + end.length);
    } else if (cur.trim()) {
      next = `${cur.trimEnd()}\n\n${block}\n`;
    } else {
      next = `${block}\n`;
    }
    const tmp = `${rulePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, next, 'utf8');
    try { fs.renameSync(tmp, rulePath); } catch { fs.writeFileSync(rulePath, next, 'utf8'); try { fs.unlinkSync(tmp); } catch {} }
  } catch {}
}

function copyFileChecked(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  fs.copyFileSync(src, tmp);
  try {
    fs.renameSync(tmp, dest);
  } catch {
    try { fs.copyFileSync(tmp, dest); } finally { try { fs.unlinkSync(tmp); } catch {} }
  }
}

function copyDirChecked(srcDir, destDir) {
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, ent.name);
    const d = path.join(destDir, ent.name);
    if (ent.isDirectory()) copyDirChecked(s, d);
    else if (ent.isFile()) copyFileChecked(s, d);
  }
}

export function installFromPackage(packageRoot, capsuleDir, options = {}) {
  const dirs = resolveInstallDirs(capsuleDir);
  const pkgPlugin = path.join(packageRoot, 'plugin');
  const pkgCapsule = path.join(packageRoot, 'capsule');
  const expectedVersion = options.expectedVersion ? String(options.expectedVersion).replace(/^v/i, '') : '';
  let foundVersion = readVersionFromFile(path.join(pkgPlugin, 'version.mjs'))
    || readVersionFromFile(path.join(pkgCapsule, 'version.mjs'));
  if (!foundVersion) throw new Error('Update package has no version file');
  if (expectedVersion && compareVersions(foundVersion, expectedVersion) !== 0) {
    throw new Error(`Package version ${foundVersion} does not match release ${expectedVersion}`);
  }

  for (const f of PLUGIN_FILES) {
    const src = path.join(pkgPlugin, f);
    if (!fs.existsSync(src)) throw new Error(`Update package missing plugin/${f}`);
  }
  for (const f of CAPSULE_FILES) {
    const src = path.join(pkgCapsule, f);
    if (!fs.existsSync(src)) throw new Error(`Update package missing capsule/${f}`);
  }

  // Create all destination dirs first.
  for (const d of [dirs.pluginDir, dirs.capsuleDir, dirs.skillDir]) fs.mkdirSync(d, { recursive: true });

  // Copy plugin files (never copy mcp_config.json or data files).
  for (const f of PLUGIN_FILES) copyFileChecked(path.join(pkgPlugin, f), path.join(dirs.pluginDir, f));
  const pkgAssets = path.join(pkgPlugin, 'assets');
  if (fs.existsSync(pkgAssets) && fs.statSync(pkgAssets).isDirectory()) {
    copyDirChecked(pkgAssets, path.join(dirs.pluginDir, 'assets'));
  }

  // Copy capsule files.
  for (const f of CAPSULE_FILES) copyFileChecked(path.join(pkgCapsule, f), path.join(dirs.capsuleDir, f));

  // Optional skill + rule update.
  const pkgSkill = path.join(packageRoot, 'skill', 'SKILL.md');
  if (fs.existsSync(pkgSkill)) copyFileChecked(pkgSkill, path.join(dirs.skillDir, 'SKILL.md'));
  const pkgRule = path.join(packageRoot, 'rules', 'google-flow-rule.md');
  if (fs.existsSync(pkgRule)) replaceRuleBlock(dirs.rulePath, fs.readFileSync(pkgRule, 'utf8'));

  return { version: foundVersion, dirs };
}

export async function downloadAndInstall(options) {
  const { version, assetUrl, capsuleDir } = options || {};
  if (!version) throw new Error('Missing version');
  if (!assetUrl) throw new Error('Release asset not found');
  if (!capsuleDir) throw new Error('Missing capsule directory');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'google-flow-control-update-'));
  const zipPath = path.join(tmpRoot, RELEASE_ASSET_NAME);
  const extractDir = path.join(tmpRoot, 'extract');
  try {
    await downloadFile(assetUrl, zipPath, options.onProgress);
    extractZip(zipPath, extractDir);
    const packageRoot = findPackageRoot(extractDir);
    if (!packageRoot) throw new Error('Update package is incomplete');
    const result = installFromPackage(packageRoot, capsuleDir, { expectedVersion: version });
    return { ...result, tempDir: tmpRoot };
  } catch (e) {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
    throw e;
  }
}

export function cleanupTempDir(dir) {
  try { if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
