import fs from 'node:fs';
import path from 'node:path';

/**
 * "Is there a newer Kadhai?" - asked of GitHub's public releases list, only when the user asks
 * (Check now in the Settings window, or the once-a-day check, which is off until they switch it on). Nothing is
 * downloaded or installed here: the answer names the newest release, the file that fits this
 * computer, and how this copy is updated (installer, git pull, or a fresh download). Outward
 * only, like every other look-up: nothing calls in, and no key or folder name is sent.
 */

export const RELEASES = 'https://api.github.com/repos/Madhuhas/kadhai/releases?per_page=15';
export const RELEASES_PAGE = 'https://github.com/Madhuhas/kadhai/releases';
const CACHE_MS = 60 * 60 * 1000; // GitHub allows 60 unauthenticated calls an hour per address
const NOTES_CHARS = 4000;

/** 1.0.0-beta.3 -> { nums: [1, 0, 0], pre: ['beta', 3] }; null for anything that is not a version. */
function parse(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(String(version ?? '').trim());
  if (!m) return null;
  return { nums: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? +p : p)) : [] };
}

/** Semantic-version order: 1.0.0-beta.3 < 1.0.0-beta.10 < 1.0.0-rc.1 < 1.0.0 < 1.0.1. */
export function compareVersions(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] < y.nums[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (typeof p === 'number' && typeof q === 'number') return p < q ? -1 : 1;
    if (typeof p === 'number') return -1;
    if (typeof q === 'number') return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/** The release file that fits this computer, or null. */
export function assetFor(assets, platform = process.platform, arch = process.arch) {
  const files = (assets ?? []).filter((a) => a?.name && a?.browser_download_url);
  const pick = (test) => files.find((a) => test(a.name.toLowerCase())) ?? null;
  if (platform === 'win32') return pick((n) => n.endsWith('.exe'));
  if (platform === 'darwin') return pick((n) => n.endsWith('.dmg') && n.includes(arch === 'arm64' ? 'arm64' : 'x64')) ?? pick((n) => n.endsWith('.dmg'));
  if (platform === 'linux') return pick((n) => n.endsWith('.appimage')) ?? pick((n) => n.endsWith('.deb'));
  return null;
}

/** How this copy of Kadhai gets a new version. */
export function installKind({ desktop = process.env.KADHAI_DESKTOP === '1', root }) {
  if (desktop) return 'desktop';
  return root && fs.existsSync(path.join(root, '.git')) ? 'git' : 'folder';
}

export class Updates {
  #cache = null; // { at, result }
  #pending = null;

  constructor({ version, root, fetch = globalThis.fetch, now = () => Date.now(), platform = process.platform, arch = process.arch, desktop } = {}) {
    this.version = version;
    this.root = root;
    this.fetch = fetch;
    this.now = now;
    this.platform = platform;
    this.arch = arch;
    this.install = installKind({ desktop, root });
  }

  /** What is known without asking anyone. */
  local() {
    return { current: this.version, install: this.install, platform: this.platform, arch: this.arch, page: RELEASES_PAGE };
  }

  /** Ask GitHub (at most once an hour unless forced). Never throws: a failure is part of the answer. */
  async check({ force = false } = {}) {
    if (!force && this.#cache && this.now() - this.#cache.at < CACHE_MS) return this.#cache.result;
    this.#pending ??= this.#ask().finally(() => (this.#pending = null));
    return this.#pending;
  }

  async #ask() {
    const base = { ...this.local(), checkedAt: this.now() };
    let result;
    try {
      const res = await this.fetch(RELEASES, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Kadhai' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(res.status === 403 || res.status === 429 ? 'GitHub is limiting checks from this address for now. Try again in an hour.' : `GitHub answered ${res.status}.`);
      const list = await res.json();
      // A pre-release copy follows pre-releases too; a stable copy only stable releases.
      const wantPre = Boolean(parse(this.version)?.pre.length);
      const releases = (Array.isArray(list) ? list : []).filter((r) => r && !r.draft && parse(r.tag_name) && (wantPre || !r.prerelease));
      releases.sort((a, b) => compareVersions(b.tag_name, a.tag_name));
      const newest = releases[0];
      if (!newest) {
        result = { ...base, ok: true, latest: null, newer: false };
      } else {
        const latest = String(newest.tag_name).replace(/^v/, '');
        const asset = assetFor(newest.assets, this.platform, this.arch);
        result = {
          ...base,
          ok: true,
          latest,
          newer: compareVersions(latest, this.version) > 0,
          name: String(newest.name || newest.tag_name).slice(0, 200),
          url: typeof newest.html_url === 'string' && newest.html_url.startsWith('https://github.com/') ? newest.html_url : RELEASES_PAGE,
          publishedAt: newest.published_at ?? null,
          notes: String(newest.body ?? '').slice(0, NOTES_CHARS),
          download: asset && String(asset.browser_download_url).startsWith('https://github.com/') ? { name: asset.name, url: asset.browser_download_url, size: asset.size ?? null } : null,
        };
      }
    } catch (err) {
      result = { ...base, ok: false, error: err.name === 'TimeoutError' ? 'GitHub did not answer in 10 seconds.' : err.message };
    }
    if (result.ok) this.#cache = { at: this.now(), result };
    return result;
  }
}
