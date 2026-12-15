/* Pure logic for Purge: no fs, no DOM, no Obsidian. Everything here is
   covered by tests/core.test.mjs. Paths may be macOS, Linux or Windows ones;
   functions that care take a `platform` ('darwin' | 'linux' | 'win32'). */

/**
 * @typedef {import('./types.js').TreeNode} TreeNode
 * @typedef {import('./types.js').PlatformName} PlatformName
 * @typedef {import('./types.js').HistoryEntry} HistoryEntry
 */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** Bytes to a short human size, 1024-based like `du -h` (and Finder's "GB" label). @param {number} n */
export function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  let i = 0;
  while (n >= 1000 && i < UNITS.length - 1) { n /= 1024; i++; }
  const s = i === 0 ? String(Math.round(n)) : n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2);
  return `${s} ${UNITS[i]}`;
}

const DEPS = new Set(['node_modules', '.venv', 'venv', 'Pods', 'bower_components', '.next', '.nuxt', '.turbo', '.parcel-cache', 'DerivedData']);
/* Build output: rebuilt by the project's own build. Named only; a suggestion also needs the project's manifest beside it. */
const BUILD = new Set(['target', 'dist', 'build', '.cxx', '.gradle', 'vendor', '.expo', '.svelte-kit', '.angular', '.dart_tool', '.build', 'storybook-static']);
const CACHE = new Set(['Caches', 'Cache', 'cache', '.cache', '.npm', '.npm-cache', 'npm-cache', '_cacache', 'CachedData', 'GPUCache', 'Code Cache', 'ShaderCache', 'GrShaderCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'INetCache', 'D3DSCache']);
/* Not 'Service Worker': it holds web apps' offline data and push sign-ups, not a cache. */
const VM = new Set(['Docker.raw', 'vm_bundles', 'CoreSimulator', '.minikube', '.wp-env']);
const ARCHIVE_EXT = new Set(['dmg', 'pkg', 'zip', 'iso', 'tar', 'gz', 'tgz', '7z', 'rar', 'xip', 'bz2', 'xz', 'msi', 'msix', 'appimage', 'deb', 'rpm']);
const MEDIA_EXT = new Set(['mp4', 'mov', 'mkv', 'avi', 'm4v', 'webm', 'mp3', 'wav', 'aiff', 'flac', 'm4a', 'jpg', 'jpeg', 'png', 'heic', 'gif', 'psd', 'tif', 'tiff', 'cr2', 'nef', 'arw', 'raf', 'raw', 'dng']);
/* Not .raw or .img: those are camera photos and disk dumps far more often than VM disks. Not .sparsebundle either: Time Machine and encrypted volumes. */
const VM_EXT = new Set(['vmdk', 'qcow2', 'vdi', 'vhd', 'vhdx']);

/* The project file that must sit beside a dependency or build folder before Purge calls it rebuildable. */
const PY = ['requirements.txt', 'pyproject.toml', 'Pipfile', 'setup.py', 'uv.lock'];
const GRADLE = ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'];
/** @type {Record<string, string[]>} */
const NEEDS = {
  node_modules: ['package.json'], bower_components: ['bower.json', 'package.json'],
  '.next': ['package.json'], '.nuxt': ['package.json'], '.turbo': ['package.json'], '.parcel-cache': ['package.json'],
  '.expo': ['package.json'], '.svelte-kit': ['package.json'], '.angular': ['package.json'], dist: ['package.json'], 'storybook-static': ['package.json'],
  '.venv': PY, venv: PY, Pods: ['Podfile'], target: ['Cargo.toml', 'pom.xml'], vendor: ['composer.json'],
  '.cxx': GRADLE, build: GRADLE, '.gradle': GRADLE, '.dart_tool': ['pubspec.yaml'], '.build': ['Package.swift'],
};
/** File names the scanner notes on each folder, so a manifest is known even after small files are folded away. */
export const MARKERS = new Set([...Object.values(NEEDS).flat(), 'CACHEDIR.TAG', 'rust-toolchain', 'rust-toolchain.toml']);

/** @type {Record<string, string>} */
export const KIND_LABEL = {
  folder: 'Folders', app: 'Apps', deps: 'Rebuildable (node_modules…)', build: 'Build output', cache: 'Caches',
  vm: 'VMs & simulators', archive: 'Installers & archives', media: 'Photos, video & audio', file: 'Other files',
  rest: 'Smaller items', unscanned: 'Not scanned',
};

/** @param {string} name */
function ext(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** What kind of thing a path is, from its name alone. @param {string} name @param {boolean} isDir */
export function classify(name, isDir) {
  if (isDir) {
    if (name.endsWith('.app')) return 'app';
    if (DEPS.has(name)) return 'deps';
    if (BUILD.has(name)) return 'build';
    if (CACHE.has(name)) return 'cache';
    if (VM.has(name) || VM_EXT.has(ext(name)) || isEmulator(name)) return 'vm';
    return 'folder';
  }
  if (VM.has(name)) return 'vm';
  const e = ext(name);
  if (ARCHIVE_EXT.has(e)) return 'archive';
  if (MEDIA_EXT.has(e)) return 'media';
  if (VM_EXT.has(e)) return 'vm';
  return 'file';
}

/** An Android emulator (~/.android/avd/<name>.avd): one device, removed whole or not at all. */
/** @param {string} name */
function isEmulator(name) {
  return /\.avd$/i.test(name);
}

/** A database file, or its -wal/-shm journal: an app's live data, never a "large file" to clear. */
/** @param {string} name */
function isDatabase(name) {
  return /\.(sqlite3?|db)(-wal|-shm)?$/i.test(name);
}

/** Kinds whose insides are never worth browsing: the scanner sums them and drops their children. */
export const COLLAPSED = new Set(['app', 'deps']);

/**
 * Keep a folder's biggest children and fold the long tail into one
 * "N smaller items" node, so a scan of a whole home folder stays small in memory.
 * @param {TreeNode[]} children @param {{ keep?: number, minSize?: number }} [opts]
 * @returns {TreeNode[]}
 */
export function pruneChildren(children, { keep = 60, minSize = 1024 * 1024 } = {}) {
  const sorted = children.slice().sort((a, b) => b.size - a.size);
  /** @type {TreeNode[]} */
  const kept = [];
  let restSize = 0, restCount = 0, restMtime = 0;
  for (const c of sorted) {
    if (kept.length < keep && c.size >= minSize) kept.push(c);
    else { restSize += c.size; restCount += (c.files || 1); if ((c.mtime || 0) > restMtime) restMtime = c.mtime || 0; }
  }
  if (restCount > 0) {
    kept.push({ name: `${restCount.toLocaleString('en-US')} smaller item${restCount === 1 ? '' : 's'}`, path: null, size: restSize, kind: 'rest', isDir: false, files: restCount, mtime: restMtime });
  }
  return kept;
}

/**
 * Link every node to its parent (non-enumerable, so dumps stay readable).
 * @template {TreeNode} N
 * @param {N} node @param {TreeNode | null} [parent]
 * @returns {N}
 */
export function linkParents(node, parent = null) {
  Object.defineProperty(node, 'parent', { value: parent, writable: true, enumerable: false, configurable: true });
  if (node.children) for (const c of node.children) linkParents(c, node);
  return node;
}

/** Take a node out of the tree and subtract its size from every ancestor. @param {TreeNode} node */
export function removeNode(node) {
  const p = node.parent;
  if (!p || !p.children) return false;
  const i = p.children.indexOf(node);
  if (i < 0) return false;
  p.children.splice(i, 1);
  /** @type {TreeNode | null | undefined} */
  let a = p;
  for (; a; a = a.parent) {
    a.size -= node.size;
    if (a.files != null) a.files -= (node.files || 1);
  }
  node.parent = null;
  return true;
}

/**
 * Find a node by path under root (walks only kept children).
 * @param {TreeNode | null} root @param {string} path @param {string} [sep]
 * @returns {TreeNode | null}
 */
export function findByPath(root, path, sep = '/') {
  if (!root) return null;
  if (root.path === path) return root;
  if (!root.children) return null;
  for (const c of root.children) {
    if (c.path && (path === c.path || path.startsWith(c.path + sep))) {
      const f = findByPath(c, path, sep);
      if (f) return f;
    }
  }
  return null;
}

/** Drop any path that sits inside another selected path; trashing the parent covers it. @param {string[]} paths @param {string} [sep] */
export function topLevelPaths(paths, sep = '/') {
  const sorted = [...new Set(paths)].sort();
  /** @type {string[]} */
  const out = [];
  for (const p of sorted) {
    if (!out.some(q => isUnder(p, q, sep))) out.push(p);
  }
  return out;
}

/* ------------------------------------------------------------------ paths */

/* Each computer Purge runs on: its path separator, whether its disk ignores
   letter case (macOS and Windows do by default, Linux does not), and its name. */
/** @type {Record<PlatformName, { sep: string, caseless: boolean, name: string }>} */
export const OS = {
  darwin: { sep: '/', caseless: true, name: 'macOS' },
  linux: { sep: '/', caseless: false, name: 'Linux' },
  win32: { sep: '\\', caseless: true, name: 'Windows' },
};
/** @param {string} platform */
const osOf = platform => (platform === 'darwin' || platform === 'linux' || platform === 'win32' ? OS[platform] : OS.linux);

/** Join path parts with the platform's separator (no normalising). @param {string} platform @param {...string} parts */
export function joinPath(platform, ...parts) {
  const sep = osOf(platform).sep;
  return parts.filter(Boolean).map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') || p : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join(sep);
}

/**
 * A path in one form for comparing: forward slashes, no empty or "." parts,
 * lower case where the disk ignores case, and a drive letter ("c:/…") or
 * server share ("//server/share/…") kept in front on Windows. Returns null for
 * a relative path or one that climbs with "..": those are never trusted.
 * @param {string | null | undefined} p @param {string} [platform]
 * @returns {string | null}
 */
export function canon(p, platform = 'darwin') {
  if (typeof p !== 'string' || !p) return null;
  const win = platform === 'win32';
  let s = win ? p.replace(/\\/g, '/') : p;
  let prefix = '';
  if (win) {
    const drive = /^([a-zA-Z]):\//.exec(s);
    if (drive) { prefix = drive[1].toLowerCase() + ':'; s = s.slice(2); }
    else if (s.startsWith('//')) {
      const [server, share, ...rest] = s.slice(2).split('/');
      if (!server || !share || server === '?' || server === '.') return null; // device paths are never offered
      prefix = `//${server}/${share}`; s = '/' + rest.join('/');
    } else return null;
  } else if (!s.startsWith('/')) return null;
  const parts = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  let out = prefix + '/' + parts.join('/');
  if (platform === 'darwin') out = out.normalize('NFC'); // APFS treats both Unicode forms of a name as one folder
  return osOf(platform).caseless ? out.toLowerCase() : out;
}

/** Is canonical path p the same as, or inside, canonical path root? @param {string} p @param {string} root */
function inside(p, root) {
  return p === root || p.startsWith(root.endsWith('/') ? root : root + '/');
}

/**
 * The paths a scan must not open: every cloud folder, plus each scan root
 * that sits inside one (that root is then measured, never walked).
 * @param {string[]} roots @param {string[]} clouds @param {string} [platform]
 */
export function cloudSkips(roots, clouds, platform = 'darwin') {
  const out = new Set(clouds);
  const cs = clouds.map(c => canon(c, platform)).filter(isString);
  for (const r of roots) {
    const p = canon(r, platform);
    if (p && cs.some(c => inside(p, c))) out.add(r);
  }
  return out;
}

/** A type guard for filter(). @param {unknown} v @returns {v is string} */
export function isString(v) { return typeof v === 'string'; }

/** A scanned node (or one Purge built like one), not a shown-only row. @param {import('./types.js').Item} v @returns {v is TreeNode} */
export function isTreeNode(v) { return typeof v.size === 'number' && typeof v.kind === 'string' && typeof v.isDir === 'boolean'; }

/** Is native path p inside (or equal to) native path q, for a separator? @param {string} p @param {string} q @param {string} [sep] */
export function isUnder(p, q, sep = '/') {
  if (p === q) return true;
  return p.startsWith(q.endsWith(sep) ? q : q + sep);
}

/* ------------------------------------------------------------------ safety */

const CACHE_NAMES = new Set([...CACHE].map(n => n.toLowerCase()));

/*
 * What each computer protects, as paths inside the home folder. `own`: the
 * standard folders themselves (what is inside them may go). `keep`: never
 * offered, anything inside them either; `caches: true` still lets cache
 * folders inside through (Linux apps keep big caches in ~/.config).
 * `warn`: may go, with a caution shown when it is picked.
 */
/* ~/.claude holds Claude Code's settings and keys; only old session transcripts in it may go (see isTranscript). */
/** @typedef {{ p: string, why: string, except?: string, caches?: boolean }} Rule */
/** @typedef {{ home: string, vaultPath?: string | null | Array<string | null | undefined>, platform?: string }} SafetyContext */
/** @typedef {{ repo: string | null, name: string, count: number, size: number, items: import('./types.js').Item[] }} RepoGroup */
/** @type {Rule} */
const CLAUDE = { p: '.claude', why: 'secrets', except: 'transcripts' };
/* Look like caches, but hold installed programs: uv's tool CLIs and the Node pnpm installed (pnpm env). */
/** @param {string[]} list @returns {Rule[]} */
const tools = list => list.map(p => ({ p, why: 'tools' }));

/** @type {Record<PlatformName, { own: string[], keep: Rule[], warn: Rule[] }>} */
const RULES = {
  darwin: {
    own: ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Movies', 'Music', 'Library', 'Public', 'Applications', 'Library/Application Support',
      'Library/Containers', 'Library/Group Containers', 'Library/Caches', 'Library/Mobile Documents', 'Library/Mobile Documents/com~apple~CloudDocs', 'Library/CloudStorage'],
    keep: [
      CLAUDE,
      ...['.ssh', '.gnupg', '.aws', '.kube', '.docker', '.netrc', '.npmrc', '.pypirc', '.git-credentials', '.config',
        '.cargo/credentials', '.cargo/credentials.toml', '.gem/credentials',
        'Library/Keychains', 'Library/Mail', 'Library/Messages', 'Library/Accounts', 'Library/Preferences', 'Library/Cookies',
        'Library/Safari', 'Library/Calendars', 'Library/Application Support/AddressBook', 'Library/Application Support/MobileSync',
        'Library/Group Containers/2BUA8C4S2C.com.1password', 'Library/Containers/com.1password.1password'].map(p => ({ p, why: 'secrets' })),
      ...['Library/Application Support/FileProvider', 'Library/Application Support/CloudDocs', 'Library/Application Support/com.apple.TCC',
        'Library/Application Support/Knowledge', 'Library/Biome', 'Library/Metadata', 'Library/Daemon Containers', 'Library/IdentityServices',
        'Library/Sharing', 'Library/Suggestions', 'Library/Group Containers/group.com.apple.CoreSpeech'].map(p => ({ p, why: 'os' })),
      { p: '.Trash', why: 'trash' }, { p: 'Library/Application Support/obsidian', why: 'obsidian' },
      ...tools(['.local/share/uv/tools', 'Library/pnpm/nodejs', 'Library/pnpm/bin']),
    ],
    warn: [
      { p: 'Library/Mobile Documents', why: 'cloud' }, { p: 'Library/CloudStorage', why: 'cloud' },
      { p: 'Library/Application Support', why: 'app' }, { p: 'Library/Containers', why: 'app' },
    ],
  },
  linux: {
    own: ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music', 'Public', 'Templates', 'snap',
      '.local', '.local/share', '.local/state', '.local/bin', '.cache', '.var', '.var/app'],
    keep: [
      CLAUDE,
      ...['.ssh', '.gnupg', '.aws', '.kube', '.docker', '.netrc', '.npmrc', '.pypirc', '.git-credentials', '.password-store', '.pki',
        '.mozilla', '.thunderbird', '.local/share/keyrings', '.cargo/credentials', '.cargo/credentials.toml', '.gem/credentials'].map(p => ({ p, why: 'secrets' })),
      { p: '.config', why: 'secrets', caches: true },
      { p: '.local/share/Trash', why: 'trash' }, { p: '.dbus', why: 'os' }, { p: '.local/share/gnome-shell', why: 'os' },
      { p: '.var/app/md.obsidian.Obsidian', why: 'obsidian' }, { p: 'snap/obsidian', why: 'obsidian' },
      ...tools(['.local/share/uv/tools', '.local/share/pnpm/nodejs', '.local/share/pnpm/bin']),
    ],
    warn: [{ p: '.local/share', why: 'app' }, { p: '.var/app', why: 'app' }, { p: 'snap', why: 'app' }],
  },
  win32: {
    own: ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Videos', 'Music', 'Favorites', 'Contacts', 'Links', 'Saved Games', 'Searches', '3D Objects',
      'OneDrive', 'iCloudDrive', 'AppData', 'AppData/Local', 'AppData/Roaming', 'AppData/LocalLow', 'AppData/Local/Temp', 'AppData/Local/Packages'],
    keep: [
      CLAUDE,
      ...['.ssh', '.gnupg', '.aws', '.kube', '.docker', '.netrc', '.npmrc', '.pypirc', '.git-credentials',
        '.cargo/credentials', '.cargo/credentials.toml', '.gem/credentials', 'AppData/Roaming/Microsoft', 'AppData/Roaming/Mozilla',
        'AppData/Local/1Password', 'AppData/Roaming/1Password'].map(p => ({ p, why: 'secrets' })),
      { p: '.config', why: 'secrets', caches: true },
      { p: 'AppData/Roaming/obsidian', why: 'obsidian' },
      ...['AppData/Local/ConnectedDevicesPlatform', 'AppData/Local/Comms', 'AppData/Local/Microsoft/Credentials', 'AppData/Local/Microsoft/Vault'].map(p => ({ p, why: 'os' })),
      { p: 'AppData/Local/Microsoft', why: 'os', caches: true },
      { p: 'AppData/Local/Programs', why: 'apps' },
      ...tools(['AppData/Roaming/uv/tools', 'AppData/Local/pnpm/nodejs', 'AppData/Local/pnpm/bin']),
    ],
    warn: [
      { p: 'OneDrive', why: 'cloud' }, { p: 'iCloudDrive', why: 'cloud' }, { p: 'Dropbox', why: 'cloud' },
      { p: 'AppData/Local/Temp', why: 'temp' }, { p: 'AppData', why: 'app' },
    ],
  },
};

/** @type {Record<string, (os: string) => string>} */
const REASON = {
  secrets: () => 'Holds passwords, keys, mail or settings.',
  os: os => `${os} keeps its own data here.`,
  trash: () => 'That is the Trash itself.',
  apps: () => 'An installed app. Uninstall it in Windows Settings instead.',
  obsidian: () => 'Obsidian keeps its own settings and vault list here.',
  tools: () => 'Installed programs (uv tools or the Node.js pnpm installed), not a cache. Uninstall them with their own tool.',
};
/** @type {Record<string, string>} */
const WARN = {
  cloud: 'Cloud file: removing it here removes it from your other devices too.',
  app: 'App data: the app forgets what was stored here.',
  temp: 'Temporary file: close your apps first. Windows says so if one is still in use.',
};

/**
 * Is canonical p, inside canonical ~/.claude, a session transcript: a file
 * or session folder inside one project of ~/.claude/projects, never the
 * project's memory folder or anything in it, never a whole project.
 * @param {string} p @param {string} claude
 */
function isTranscript(p, claude) {
  if (!inside(p, claude) || p === claude) return false;
  const rel = p.slice(claude.length + 1).split('/');
  return rel[0] === 'projects' && rel.length >= 3 && !rel.slice(2).includes('memory');
}

/** Is native path p an old-transcript candidate under home's ~/.claude/projects? @param {string} p @param {string} home @param {string} [platform] */
export function isTranscriptPath(p, home, platform = 'darwin') {
  const c = canon(p, platform), claude = canon(joinPath(platform, home, '.claude'), platform);
  return !!(c && claude && isTranscript(c, claude));
}

/** Is the part of p below a protected folder a cache, or an editor's old workspace record? Those may go. @param {string} p @param {string} root */
function cacheInside(p, root) {
  const rel = p.slice(root.length + 1).toLowerCase().split('/');
  if (rel.some(seg => CACHE_NAMES.has(seg))) return true;
  const w = rel.indexOf('workspacestorage');
  return w >= 0 && w < rel.length - 1;
}

/**
 * May this path go to the Trash? Returns { ok, reason?, warn? }.
 * ctx: { home, vaultPath, platform } where vaultPath may be one path or
 * several (the vault as Obsidian names it and its real path) and platform is
 * 'darwin', 'win32' or 'linux' (default 'darwin'). Blocks the system, the
 * home folder's own standard folders, secrets, the vault, anything inside it
 * and anything holding it. Matching ignores case where the disk does.
 * @param {string | null | undefined} path
 * @param {SafetyContext} ctx
 * @returns {{ ok: boolean, reason?: string, warn?: string }}
 */
export function checkTrashable(path, ctx) {
  const platform = ctx.platform || 'darwin';
  const { name: osName } = osOf(platform);
  const rules = platform === 'darwin' || platform === 'win32' ? RULES[platform] : RULES.linux;
  const p = canon(path, platform);
  const home = canon(ctx.home, platform);
  if (!p || !home) return { ok: false, reason: 'Not a full path.' };
  if (/^([a-z]:)?\/$/.test(p) || /^\/\/[^/]+\/[^/]+\/$/.test(p)) return { ok: false, reason: 'That is the whole disk.' };

  if (platform === 'darwin') {
    for (const r of ['/system', '/usr', '/bin', '/sbin', '/private', '/cores', '/dev', '/etc', '/var', '/library', '/opt', '/volumes', '/users/shared']) {
      if (inside(p, r)) return { ok: false, reason: 'Part of macOS or shared system files.' };
    }
    if (p === '/applications' || p === '/users') return { ok: false, reason: 'A system folder.' };
  }
  if (/\/(safari|obsidian)\.app(\/|$)/.test(p)) return { ok: false, reason: 'This app is needed (it is running Purge, or it is part of macOS).' };
  if (platform === 'darwin' && inside(p, '/applications')) {
    const rel = p.slice('/applications/'.length);
    if (rel.includes('/')) return { ok: false, reason: 'Inside an app bundle. Trash the whole app instead.' };
    return { ok: true, warn: 'Quit the app first. Its settings in Library stay behind.' };
  }
  if (platform === 'win32' && /^[a-z]:\/(windows|program files|program files \(x86\)|programdata)(\/|$)/.test(p)) {
    return { ok: false, reason: 'Part of Windows or an installed app. Uninstall apps in Windows Settings instead.' };
  }
  if (platform === 'win32' && p.split('/').slice(1).some(seg => /[. ]$/.test(seg))) {
    return { ok: false, reason: 'Windows can\'t tell this name from the one without its last dot or space, so Purge leaves it alone.' };
  }
  if (!inside(p, home)) return { ok: false, reason: 'Outside your home folder.' };
  if (p === home) return { ok: false, reason: 'That is your whole home folder.' };

  /** @param {string} rel */
  const at = rel => canon(`${ctx.home}/${rel}`, platform);
  if (rules.own.some(o => p === at(o))) return { ok: false, reason: `A standard ${osName} folder. Pick what is inside it instead.` };
  if (platform === 'win32' && /^ntuser\.|^usrclass\./.test(p.slice(home.length + 1))) return { ok: false, reason: 'Windows keeps your account settings here.' };

  for (const k of rules.keep) {
    const root = at(k.p);
    if (!root) continue;
    if (inside(root, p) && root !== p) return { ok: false, reason: `Holds something Purge protects (${k.p.replace(/\//g, osOf(platform).sep)}). Pick what is inside it instead.` };
    if (!inside(p, root)) continue;
    if (k.caches && p !== root && cacheInside(p, root)) continue;
    if (k.except === 'transcripts' && isTranscript(p, root)) continue;
    return { ok: false, reason: REASON[k.why](osName) };
  }

  const vaults = (Array.isArray(ctx.vaultPath) ? ctx.vaultPath : [ctx.vaultPath]).map(v => canon(v || '', platform)).filter(isString);
  for (const vault of vaults) {
    if (inside(vault, p)) return { ok: false, reason: 'Your Obsidian vault lives here.' };
    if (inside(p, vault)) return { ok: false, reason: 'Inside your Obsidian vault. Remove notes and attachments in Obsidian instead.' };
  }

  if (/\/photos library\.photoslibrary(\/|$)/.test(p)) return { ok: false, reason: 'Delete photos inside the Photos app instead.' };
  for (const w of rules.warn) {
    const root = at(w.p);
    if (!root || !inside(p, root)) continue;
    if (w.why === 'app' && cacheInside(p, root)) break; // a cache: nothing the app keeps
    return { ok: true, warn: WARN[w.why] };
  }
  return { ok: true };
}

/* ------------------------------------------------------------- suggestions */

const DAY = 86400000;

/*
 * The groups on the results screen. label: 'safe' (Safe to clear), 'check'
 * (Review first) or 'keep' (shown so you know, never offered). info: shown
 * for information only, never ticked or moved from Purge (a tool's own
 * command, or your own data). only: the one platform it applies to.
 */
/** @typedef {{ title: string, label: string, color: string, note: string, info?: boolean, only?: string, safe?: boolean }} Group */
/** @type {Record<string, Group>} */
export const GROUPS = {
  cache: { title: 'Caches', label: 'safe', color: 'cache', note: 'Apps and tools rebuild caches on their own (npm, pnpm, uv, Cargo and the rest of ~/.cache included). Quit the app first for the cleanest result.' },
  deps: { title: 'Project dependencies', label: 'safe', color: 'deps', note: 'Folders such as node_modules, .venv and Pods in your own projects untouched for 30+ days, git worktrees in ~/.t3 and ~/orca included. Each row names the command that brings it back.' },
  rustTargets: { title: 'Rust build folders', label: 'safe', color: 'build', note: 'Cargo target folders, marked as caches by Cargo itself (CACHEDIR.TAG), in projects untouched for 30+ days. cargo build makes them again.' },
  transcripts: { title: 'Old Claude Code transcripts', label: 'safe', color: 'leftovers', note: 'Claude Code session logs in ~/.claude/projects older than the age set in Purge\'s settings (30 days unless you changed it). Each project\'s memory folder is always kept.' },
  worktrees: { title: 'Finished git worktrees', label: 'safe', color: 'worktree', note: 'Worktrees in ~/.t3, ~/orca and your repos\' .claude folders with nothing uncommitted and every commit on a remote or merged into main. After one moves to the Trash, Purge runs git worktree prune in its repo.' },
  build: { title: 'Build output', label: 'check', color: 'build', note: 'Compiled files in your own projects untouched for 30+ days (Rust target, dist, Gradle, Composer vendor). The next build makes them again.' },
  leftovers: { title: 'Developer leftovers', label: 'check', color: 'leftovers', note: 'Old Claude Code versions, editor state for workspaces not opened in 30+ days, app logs, and loose files (logs, changed.txt…) left in worktree folders after git worktree remove.' },
  vm: { title: 'Virtual machines & simulators', label: 'check', color: 'vm', note: 'Docker disks, simulators, Android emulators and app VMs. Removing one wipes everything inside it: an emulator is reset like a new device, and Docker loses its containers and volumes, so any database kept in Docker is gone for good.' },
  archive: { title: 'Installers & archives', label: 'check', color: 'archive', note: 'Disk images, installers and zips not changed in 30+ days.' },
  oldDownloads: { title: 'Old downloads', label: 'check', color: 'media', note: 'Items in Downloads not changed in 90+ days.' },
  big: { title: 'Large files', label: 'check', color: 'folder', note: 'Single files over 1 GB. Databases and apps\' own folders in your home folder are left out.' },
  oldApps: { title: 'Apps not opened in 6 months', label: 'check', color: 'app', note: 'From the "last opened" date macOS keeps. Quit an app before you remove it.', only: 'darwin' },
  tools: { title: 'Needs a tool', label: 'check', info: true, color: 'tool', note: 'Space only its own tool can give back safely. Each row shows the command to run in Terminal; Purge never runs it.', only: 'darwin' },
  worktreesBuildOnly: { title: 'Worktrees with only build output changed', label: 'check', info: true, color: 'worktree', note: 'Nothing changed in them but build output and logs (dist, build, *.log, changed.txt…), and every commit is on a remote or merged into main. Still not offered, as they hold uncommitted files: look them over, then discard the changes or remove the worktree yourself.' },
  worktreesKept: { title: 'Worktrees with work in them', label: 'keep', info: true, color: 'worktree', note: 'Each has uncommitted changes, untracked files or commits that are on no remote and not merged into main, or git could not read it. Purge never offers these.' },
  kept: { title: 'Your data', label: 'keep', info: true, color: 'kept', note: 'Games, app data, Docker volumes, databases, photos and iPhone backups. Shown so you know where the space is; remove them in their own apps.', only: 'darwin' },
};
for (const g of Object.values(GROUPS)) g.safe = g.label === 'safe';

/** The groups that apply on a platform (old apps need macOS's last-opened dates). @param {string} platform */
export function groupsFor(platform) {
  return Object.keys(GROUPS).filter(k => !GROUPS[k].only || GROUPS[k].only === platform);
}

const EDITORS = ['Code', 'Code - Insiders', 'Cursor', 'VSCodium', 'Windsurf'];

/** Where each platform keeps the folders the suggestion rules look for, inside home. @param {string} platform @param {string} home */
function places(platform, home) {
  /** @param {...string} parts */
  const j = (...parts) => joinPath(platform, home, ...parts);
  const editorRoot = platform === 'darwin' ? ['Library', 'Application Support'] : platform === 'win32' ? ['AppData', 'Roaming'] : ['.config'];
  return {
    downloads: j('Downloads'),
    claudeVersions: j('.local', 'share', 'claude', 'versions'),
    logs: platform === 'darwin' ? j('Library', 'Logs') : null,
    workspaces: EDITORS.map(e => j(...editorRoot, e, 'User', 'workspaceStorage')),
    cargoBuild: j('.cargo', 'build'),
    userCaches: platform === 'darwin' ? j('Library', 'Caches') : platform === 'win32' ? null : j('.cache'),
    /* Named like caches, but clearing them breaks a tool until you reinstall by hand: not offered at all. */
    reinstallOnly: [j('.codex', 'plugins', 'cache'), platform === 'darwin' ? j('Library', 'Caches', 'ms-playwright') : platform === 'win32' ? j('AppData', 'Local', 'ms-playwright') : j('.cache', 'ms-playwright')],
    temp: platform === 'win32' ? j('AppData', 'Local', 'Temp') : null,
    /* Folders whose contents are offered one by one, never the folder itself. */
    containers: [j('.cache'), j('.npm')],
    dotCache: j('.cache'),
    /* Rebuildable stores at fixed places: pnpm's packages, Cargo's downloaded crates and git checkouts. */
    caches: [
      platform === 'darwin' ? j('Library', 'pnpm', 'store') : platform === 'win32' ? j('AppData', 'Local', 'pnpm', 'store') : j('.local', 'share', 'pnpm', 'store'),
      j('.cargo', 'registry', 'cache'), j('.cargo', 'registry', 'src'), j('.cargo', 'git', 'checkouts'),
    ],
  };
}

/**
 * Walk a scanned tree and pull out likely clean-ups. A suggested folder hides
 * its insides (no double counting). Returns { key: [node…] } with groups
 * sorted biggest-first and tiny items dropped.
 * opts.platform: 'darwin' (default), 'win32' or 'linux'.
 * opts.keep: paths never to suggest (the Claude Code version in use).
 * opts.canTrash(node): false for a protected folder, which is then looked
 * inside instead of offered (so ~/Library/Caches lists the caches in it).
 * @param {TreeNode | null} root
 * @param {{ now?: number, home?: string, platform?: string, min?: number, keep?: Set<string>, canTrash?: (n: TreeNode) => boolean }} [opts]
 * @returns {Record<string, TreeNode[]>}
 */
export function findSuggestions(root, { now = Date.now(), home = '', platform = 'darwin', min = 50 * 1024 * 1024, keep = new Set(), canTrash = () => true } = {}) {
  /** @type {Record<string, TreeNode[]>} */
  const out = Object.fromEntries(groupsFor(platform).map(k => [k, []]));
  const caseless = osOf(platform).caseless;
  /** @param {string} p */
  const key = p => (caseless ? p.toLowerCase() : p);
  const at = home ? places(platform, home) : null;
  /** @param {string | null | undefined} p */
  const one = p => (p ? key(p) : null);
  const downloads = one(at?.downloads), claudeVersions = one(at?.claudeVersions), logs = one(at?.logs);
  const cargoBuild = one(at?.cargoBuild), userCaches = one(at?.userCaches), temp = one(at?.temp);
  const workspaces = new Set((at?.workspaces || []).map(key));
  const reinstallOnly = new Set((at?.reinstallOnly || []).map(key));
  const containers = new Set((at?.containers || []).map(key)), dotCache = one(at?.dotCache);
  const caches = new Set((at?.caches || []).map(key));
  const homeDot = home ? key(home + osOf(platform).sep + '.') : null;
  const applications = platform === 'darwin' ? '/applications/' : null;
  /** @param {TreeNode} node */
  const visit = node => {
    if (!node.path) { // virtual "This Mac" root, or a folded "smaller items" node
      if (node.children) for (const c of node.children) visit(c);
      return;
    }
    if (reinstallOnly.has(key(node.path))) return;
    if (containers.has(key(node.path))) { // ~/.cache, ~/.npm: what is inside, one by one
      if (node.children) for (const c of node.children) visit(c);
      return;
    }
    const parent = one(node.parent && node.parent.path);
    const idle = node.mtime ? now - node.mtime : Infinity;
    /** @type {string | null} */
    let hit = null;
    if (keep.has(node.path)) hit = null;
    else if (parent && parent === claudeVersions && node.size >= 20 * 1024 * 1024 && !isNewestSibling(node)) hit = 'leftovers';
    else if (parent && workspaces.has(parent) && node.size >= 10 * 1024 * 1024 && idle > 30 * DAY) hit = 'leftovers';
    else if (parent && parent === logs && node.size >= 20 * 1024 * 1024) hit = 'leftovers';
    else if (parent && parent === cargoBuild && node.isDir && node.size >= min) hit = 'build';
    else if (out.oldApps && node.kind === 'app' && node.lastUsed != null && now - node.lastUsed > 180 * DAY && applications && key(node.path).startsWith(applications)) hit = 'oldApps';
    else if (caches.has(key(node.path)) && node.size >= min) hit = 'cache';
    else if (node.name === 'target' && node.isDir && hasMarker(node, 'CACHEDIR.TAG') && node.size >= min && isProjectFolder(node, home, platform)) {
      if (projectIdle(node, now) > 30 * DAY) hit = 'rustTargets';
    } else if (node.kind === 'deps' && node.size >= min && isProjectFolder(node, home, platform) && projectIdle(node, now) > 30 * DAY) hit = 'deps';
    else if (node.kind === 'build' && node.size >= min && isProjectFolder(node, home, platform) && projectIdle(node, now) > 30 * DAY) hit = 'build';
    else if ((node.kind === 'cache' || (parent && (parent === userCaches || parent === dotCache))) && node.size >= min) hit = 'cache';
    else if (parent && parent === temp && idle > 7 * DAY && node.size >= 10 * 1024 * 1024) hit = 'cache';
    else if (node.kind === 'vm' && node.size >= min) hit = 'vm';
    else if (downloads && parent === downloads && node.mtime && idle > 90 * DAY && node.size >= 10 * 1024 * 1024) hit = 'oldDownloads';
    else if (node.kind === 'archive' && node.size >= min && idle > 30 * DAY) hit = 'archive';
    else if (!node.isDir && node.size >= 1024 ** 3 && !isDatabase(node.name) && !(homeDot && key(node.path).startsWith(homeDot))) hit = 'big';
    if (hit && canTrash(node)) { out[hit].push(node); return; }
    if (node.isDir && isEmulator(node.name)) return; // never its disk images one by one
    if (node.children) for (const c of node.children) visit(c);
  };
  if (root) visit(root);
  for (const k of Object.keys(out)) out[k].sort((a, b) => b.size - a.size);
  return out;
}

/** Did a scan of these roots cover native path p (p is a root or inside one)? @param {string[] | null | undefined} roots @param {string} p @param {string} [platform] */
export function inScan(roots, p, platform = 'darwin') {
  const c = canon(p, platform);
  return !!c && (roots || []).some(r => { const q = canon(r, platform); return !!q && inside(c, q); });
}

/**
 * Worktree rows by the repo they belong to, biggest repo first, biggest
 * worktree first inside each: [{ repo, name, count, size, items }]. Rows
 * with no known repo go last, as "Other".
 * @param {import('./types.js').Item[] | null | undefined} items
 * @returns {RepoGroup[]}
 */
export function byRepo(items) {
  /** @type {Map<string, RepoGroup>} */
  const map = new Map();
  for (const it of items || []) {
    const k = it.repo || '';
    if (!map.has(k)) map.set(k, { repo: it.repo || null, name: (it.repo && it.repo.split(/[\\/]/).filter(Boolean).pop()) || 'Other', count: 0, size: 0, items: [] });
    const g = map.get(k);
    if (!g) continue;
    g.count++; g.size += it.size || 0; g.items.push(it);
  }
  const out = [...map.values()];
  for (const g of out) g.items.sort((a, b) => (b.size || 0) - (a.size || 0));
  return out.sort((a, b) => (Number(!a.repo) - Number(!b.repo)) || b.size - a.size);
}

/**
 * Does this item refill on its own once cleared? Caches do (npm, pnpm, uv,
 * apps' caches, ~/.cache, temporary files), often within hours, so clearing
 * them is a one-off gain. Dependencies of idle projects, transcripts,
 * installers and the rest stay gone: a lasting gain.
 * @param {TreeNode | null | undefined} node @param {string} [home] @param {string} [platform]
 */
export function regrows(node, home = '', platform = 'darwin') {
  if (!node || !node.path) return false;
  if (node.kind === 'cache') return true;
  const p = canon(node.path, platform);
  if (!p) return false;
  const at = home ? places(platform, home) : null;
  const roots = [at?.userCaches, at?.dotCache, at?.temp, home ? joinPath(platform, home, '.npm') : null, ...(at?.caches || [])]
    .filter(isString).map(r => canon(r, platform)).filter(isString);
  if (roots.some(r => p !== r && inside(p, r)) || roots.includes(p)) return true;
  const h = canon(home, platform);
  const rel = h && inside(p, h) ? p.slice(h.length + 1) : p;
  return rel.split('/').some(seg => CACHE_NAMES.has(seg.toLowerCase()));
}

/** What clearing these nodes gains for good, and what refills: { lasting, regrows } in bytes. @param {TreeNode[] | null | undefined} nodes @param {string} [home] @param {string} [platform] */
export function gainSplit(nodes, home = '', platform = 'darwin') {
  let lasting = 0, again = 0;
  for (const n of nodes || []) { if (regrows(n, home, platform)) again += n.size || 0; else lasting += n.size || 0; }
  return { lasting, regrows: again };
}

/**
 * Docker Desktop's disk image is sparse: the length Docker reports (its
 * most) is far bigger than what the disk holds. Purge counts the blocks on
 * disk; this says so, and how the space really comes back. '' for anything else.
 * @param {TreeNode | null | undefined} node
 */
export function dockerRawNote(node) {
  if (!node || node.name !== 'Docker.raw') return '';
  const shown = node.apparent && node.apparent > node.size ? ` (Docker reports ${formatBytes(node.apparent)}, its most)` : '';
  return `Takes ${formatBytes(node.size)} on disk${shown}. After a docker prune it shrinks slowly: restart Docker Desktop to give the space back to macOS.`;
}

/**
 * For each candidate path, the program running from inside it: a file in it
 * named on a running command line (`ps` on macOS), e.g. node started on
 * …/Onlook Studio/mcp-bridge.mjs. procs: [{ pid, app, line }]. Returns
 * Map path -> "app (pid N)". Only a path followed by "/" or ending the line
 * counts, so "Onlook" never matches "Onlook Studio".
 * @param {Array<string | null>} paths @param {import('./types.js').Proc[] | null | undefined} procs
 * @returns {Map<string, string>}
 */
export function commandUsers(paths, procs) {
  /** @type {Map<string, string>} */
  const found = new Map();
  if (!procs || !procs.length) return found;
  for (const p of paths || []) {
    if (!p) continue;
    for (const pr of procs) {
      const line = pr.line || '';
      let i = line.indexOf(p);
      while (i >= 0) {
        const next = line[i + p.length];
        if (next === undefined || next === '/' || next === '\\') { found.set(p, `${pr.app || 'a program'} (pid ${pr.pid})`); break; }
        i = line.indexOf(p, i + 1);
      }
      if (found.has(p)) break;
    }
  }
  return found;
}

/** Where git worktrees made by t3 and Orca live, inside home. (Repos' own .claude/worktrees are found by the scan.) @param {string} home @param {string} [platform] */
export function worktreeContainers(home, platform = 'darwin') {
  return [joinPath(platform, home, '.t3', 'worktrees'), joinPath(platform, home, 'orca', 'workspaces')];
}

/**
 * Add what src/extras.js found (worktrees, transcripts, tools, your data) to
 * the scan's suggestions. A scan suggestion inside an item extras offers
 * (node_modules in a finished worktree) is dropped: the bigger item holds it.
 * Info groups hide nothing. Returns a new { key: [node…] }, biggest first.
 * @param {Record<string, import('./types.js').Item[]>} found @param {Record<string, import('./types.js').Item[]>} [extras] @param {string} [platform]
 * @returns {Record<string, import('./types.js').Item[]>}
 */
export function mergeExtras(found, extras = {}, platform = 'darwin') {
  const covers = Object.entries(extras).filter(([k]) => !(GROUPS[k] && GROUPS[k].info))
    .flatMap(([, list]) => list).map(n => canon(n.path, platform)).filter(isString);
  /** @type {Record<string, import('./types.js').Item[]>} */
  const out = {};
  for (const k of new Set([...Object.keys(found), ...Object.keys(extras)])) {
    const kept = (found[k] || []).filter(n => { const p = canon(n.path, platform); return !p || !covers.some(c => inside(p, c)); });
    out[k] = [...kept, ...(extras[k] || [])].sort((a, b) => (b.size || 0) - (a.size || 0));
  }
  return out;
}

/** @param {TreeNode} node @param {string} name */
function hasMarker(node, name) {
  return !!(node.markers && node.markers.includes(name));
}

/** Dot-folders in home that hold your own projects (t3's git worktrees), not an app's data. */
const PROJECT_DOT_FOLDERS = ['.t3'];

/** @param {TreeNode} node */
function isNewestSibling(node) {
  return !(node.parent?.children || []).some(c => c !== node && c.path && (c.mtime || 0) > (node.mtime || 0));
}

/** node_modules of a global npm/nvm install (…/lib/node_modules, %APPDATA%\npm\node_modules), not a project's. */
/** @param {string} p */
export function isGlobalInstall(p) {
  return /[\\/]lib[\\/]node_modules$/.test(p) || /[\\/]npm[\\/]node_modules$/i.test(p)
    || /[\\/](\.nvm|nvm|\.volta|\.fnm|\.npm-global|\.npm-packages|\.bun|\.yarn|yarn[\\/]global|pnpm[\\/]global)[\\/]/i.test(p);
}

/**
 * Is this dependency or build folder part of one of your own projects?
 * It must sit beside its project file (package.json for node_modules,
 * Cargo.toml for target…), and not belong to an app or tool: nothing in an
 * editor's extensions, a plugin folder, ~/Library or AppData (except Xcode's
 * DerivedData) or a dot-folder in your home folder.
 * @param {TreeNode} node @param {string} [home] @param {string} [platform]
 */
export function isProjectFolder(node, home = '', platform = 'darwin') {
  const p = node.path;
  if (!p) return false;
  if (node.name === 'DerivedData') return true; // Xcode's own build cache; Xcode remakes it
  if (isGlobalInstall(p)) return false;
  if (/[\\/](extensions|plugins|addons|Library|AppData)[\\/]/.test(p)) return false;
  const sep = osOf(platform).sep;
  if (home && p.startsWith(home + sep + '.') && !PROJECT_DOT_FOLDERS.some(d => p.startsWith(home + sep + d + sep))) return false;
  if (node.name === 'target' && hasMarker(node, 'CACHEDIR.TAG')) return true; // Cargo marks its own target folders
  const needs = NEEDS[node.name];
  const have = node.parent && node.parent.markers;
  return !!(needs && have && needs.some(m => have.includes(m)));
}

/** The command that brings a dependency or build folder back, or ''. @param {TreeNode} node @param {string} [home] @param {string} [platform] */
export function rebuildHint(node, home = '', platform = 'darwin') {
  const have = (node.parent && node.parent.markers) || [];
  if (home && node.parent && node.parent.path === joinPath(platform, home, '.cargo', 'build')) return 'cargo build';
  switch (node.name) {
    case 'node_modules': return 'npm install';
    case 'bower_components': return 'bower install';
    case '.venv': case 'venv': return have.includes('uv.lock') ? 'uv sync' : have.includes('pyproject.toml') ? 'pip install -e .' : 'pip install -r requirements.txt';
    case 'Pods': return 'pod install';
    case 'target': return have.includes('Cargo.toml') ? 'cargo build' : 'mvn package';
    case 'vendor': return 'composer install';
    case '.cxx': case 'build': case '.gradle': return platform === 'win32' ? 'gradlew build' : './gradlew build';
    case 'dist': case 'storybook-static': return 'npm run build';
    case '.dart_tool': return 'flutter pub get';
    case '.build': return 'swift build';
    case 'DerivedData': return 'Xcode remakes it';
    case '.next': case '.nuxt': case '.turbo': case '.parcel-cache': case '.expo': case '.svelte-kit': case '.angular': return 'remade on the next dev run';
    default: return '';
  }
}

/** How long since anything else in a dependency folder's project changed. @param {TreeNode} node @param {number} [now] */
export function projectIdle(node, now = Date.now()) {
  const p = node.parent;
  if (!p || !p.children) return Infinity;
  let newest = 0;
  for (const c of p.children) if (c !== node && c.kind !== 'deps' && (c.mtime || 0) > newest) newest = c.mtime || 0;
  return newest ? now - newest : Infinity;
}

/* ----------------------------------------------------------------- in use */

/** lsof writes bytes it can't print as \xNN; turn those back into UTF-8 text. @param {string} s */
export function decodeLsof(s) {
  if (!s.includes('\\x')) return s;
  /** @type {number[]} */
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const m = s[i] === '\\' && /^x[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 4));
    if (m) { bytes.push(parseInt(s.slice(i + 2, i + 4), 16)); i += 3; } else bytes.push(...new TextEncoder().encode(s[i]));
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); } catch { return s; }
}

/** Parse `lsof -nP -w -Fcn` into [{ path, app }]. @param {string} stdout @returns {import('./types.js').OpenFile[]} */
export function parseLsof(stdout) {
  /** @type {import('./types.js').OpenFile[]} */
  const out = [];
  let app = '';
  for (const line of String(stdout).split('\n')) {
    if (line[0] === 'c') app = line.slice(1);
    else if (line[0] === 'n' && line[1] === '/') out.push({ path: decodeLsof(line.slice(1).replace(/ \((deleted|stat: [^)]*|readlink: [^)]*)\)$/, '')), app });
  }
  return out;
}

/**
 * For each candidate path, the app holding a file inside it (or the path itself), else nothing.
 * @param {string[]} paths @param {import('./types.js').OpenFile[] | null | undefined} open
 * @returns {Map<string, string>}
 */
export function inUseBy(paths, open) {
  /** @type {Map<string, string>} */
  const found = new Map();
  if (!open || !open.length) return found;
  const sorted = open.slice().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const keys = sorted.map(o => o.path);
  for (const p of paths) {
    // binary search for the first open path >= p, then check the prefix run
    let lo = 0, hi = keys.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[mid] < p) lo = mid + 1; else hi = mid; }
    for (let i = lo; i < keys.length && keys[i].startsWith(p); i++) {
      if (keys[i] === p || keys[i][p.length] === '/') { found.set(p, sorted[i].app || 'an app'); break; }
    }
  }
  return found;
}

/* ------------------------------------------------------------ moving */

/**
 * Before a Trash run: the reason nothing at all may move (the open-files
 * check failed or never answered), else null.
 * @param {import('./types.js').OpenFiles | null | undefined} open
 */
export function trashHalt(open) {
  if (!open) return 'could not check which files apps have open, so nothing was moved. Try again in a moment.';
  if (open.failed) return open.reason || 'could not check which files apps have open, so nothing was moved. Try again in a moment.';
  return null;
}

/**
 * Right before one item moves: { st } to go ahead, or { error, why } where
 * why is 'locked' (protected), 'busy' (an app has it open), 'gone' or 'link'.
 * check(node) is the safety check, busy the in-use map for this run,
 * stat(path) an lstat that returns null when nothing is there.
 * @param {TreeNode} node
 * @param {{ check: (n: TreeNode) => { ok: boolean, reason?: string }, busy?: Map<string, string> | null, stat: (p: string) => import('fs').Stats | null }} opts
 * @returns {{ st: import('fs').Stats, error?: undefined, why?: undefined } | { st?: undefined, error: string, why: 'locked' | 'busy' | 'gone' | 'link' }}
 */
export function trashStep(node, { check, busy, stat }) {
  const c = check(node);
  if (!c.ok || !node.path) return { error: c.reason || 'Not a single item.', why: 'locked' };
  if (busy && busy.has(node.path)) return { error: `in use by ${busy.get(node.path)}`, why: 'busy' };
  const st = stat(node.path);
  if (!st) return { error: 'already gone', why: 'gone' };
  if (st.isSymbolicLink()) return { error: 'it is now a link to somewhere else, so it was left alone', why: 'link' };
  return { st };
}

/* ---------------------------------------------------------------- history */

/**
 * The entries this computer made. The history syncs with the vault, so
 * another computer's entries point at a Trash this one can't see; those are
 * neither shown nor checked here. Entries saved before computers were
 * recorded count as this computer's.
 * @param {HistoryEntry[]} history @param {string | null | undefined} device
 */
export function ownHistory(history, device) {
  return history.filter(e => !e.device || !device || e.device === device);
}

/**
 * History entries that can still be put back. probe(trashPath) says whether
 * the Trash copy is 'present', 'missing' (the Trash was emptied) or
 * 'unknown' (no access); only 'missing' drops an entry. Entries with no
 * known Trash copy are kept for 30 days. Another computer's entries
 * (device set and not this one) are kept untouched.
 * @param {HistoryEntry[]} history @param {(trashPath: string) => string} probe @param {number} [now] @param {string | null} [device]
 */
export function liveHistory(history, probe, now = Date.now(), device = null) {
  const mine = new Set(ownHistory(history, device));
  return history.filter(e => !mine.has(e) || (e.trashPath ? probe(e.trashPath) !== 'missing' : now - e.at < 30 * DAY));
}

/** History as saved: no in-flight fields like busy or error. @param {HistoryEntry[]} history @returns {HistoryEntry[]} */
export function storableHistory(history) {
  return history.map(e => {
    /** @type {HistoryEntry} */
    const out = { ...e };
    delete out.busy;
    delete out.error;
    return out;
  });
}

/**
 * Is the thing now at the Trash path the one Purge put there? Compares the
 * file identity saved at trash time; old entries without one pass.
 * @param {HistoryEntry} entry @param {{ ino: number, dev: number } | null | undefined} st
 */
export function sameItem(entry, st) {
  if (!st) return false;
  if (entry.ino == null) return true;
  return st.ino === entry.ino && st.dev === entry.dev;
}

/* ----------------------------------------------------------------- colour */

/* Night-sky palette: brand blue for folders, deep tones in light themes
   (white text), lifted pastels in dark themes (dark text). Index by kind.
   src/styles.css mirrors these as --c-* for swatches and the logo. */
/** @type {{ light: Record<string, string>, dark: Record<string, string> }} */
export const PALETTE = {
  light: { folder: '#0077c0', app: '#6b46c1', deps: '#b45309', build: '#1d3b64', leftovers: '#8a6d00', cache: '#0e7a5f', vm: '#be185d', archive: '#c2410c', media: '#4f46e5', file: '#5a6a81', rest: '#c9d3df', unscanned: '#b3bfcd', staying: '#c9d3df', worktree: '#0369a1', tool: '#475569', kept: '#7c3aed' },
  dark: { folder: '#4aa8e0', app: '#b8a2f2', deps: '#f0b45f', build: '#a9bddb', leftovers: '#e6cf5c', cache: '#5fd0aa', vm: '#f48fb8', archive: '#f59e6b', media: '#a5b4fc', file: '#9fb0c6', rest: '#34404f', unscanned: '#2b3542', staying: '#46536a', worktree: '#7dd3fc', tool: '#cbd5e1', kept: '#c4b5fd' },
};

/** @param {string} kind @param {boolean} dark @returns {string} */
export function colorFor(kind, dark) {
  const p = PALETTE[dark ? 'dark' : 'light'];
  return p[kind] || p.file;
}

/** Text colour that stays readable on a given #rrggbb fill. @param {string} hex */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio of two #rrggbb colours. @param {string} a @param {string} b */
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
/** Text colour that stays readable on a given #rrggbb fill: whichever ink contrasts more. @param {string} hex */
export function inkOn(hex) {
  return contrast(hex, '#10202b') >= contrast(hex, '#ffffff') ? '#10202b' : '#ffffff';
}
/** Mix two #rrggbb colours; t = 0 gives a, 1 gives b. @param {string} a @param {string} b @param {number} t */
export function mix(a, b, t) {
  /** @param {string} h @param {number} i */
  const ch = (h, i) => parseInt(h.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map(i => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t).toString(16).padStart(2, '0')).join('');
}

/* -------------------------------------------------------------------- misc */

/** Parse `mdls -raw -name kMDItemLastUsedDate a b c` output (NUL-separated) into ms or null per path. */
/** @param {string} stdout @param {number} count @returns {Array<number | null>} */
export function parseMdlsDates(stdout, count) {
  const parts = String(stdout).split('\0');
  /** @type {Array<number | null>} */
  const out = [];
  for (let i = 0; i < count; i++) {
    const v = (parts[i] || '').trim();
    if (!v || v === '(null)') { out.push(null); continue; }
    // "2026-03-04 10:11:12 +0000"
    const m = v.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})$/);
    const t = m ? Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`) : NaN;
    out.push(Number.isFinite(t) ? t : null);
  }
  return out;
}

/** "3 days ago" / "8 months ago" from a timestamp. @param {number | null | undefined} ms @param {number} [now] */
export function ago(ms, now = Date.now()) {
  if (!ms) return '';
  const d = Math.floor((now - ms) / DAY);
  if (d < 1) return 'today';
  if (d < 2) return 'yesterday';
  if (d < 60) return `${d} days ago`;
  if (d < 730) return `${Math.round(d / 30.4)} months ago`;
  return `${Math.round(d / 365)} years ago`;
}
