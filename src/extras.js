/* Finders that look past the scan tree: git worktrees (asking git whether
   their work is safe elsewhere), old Claude Code transcripts, space only a
   tool can give back (Docker, simulators, rustup, a second Homebrew), and
   your own data, shown so you know where the space is.

   No Node, Obsidian or Electron imports: fs, path and the command runner
   come in as arguments, so the tests hand in real temp folders, real git and
   fake tools, and src/platform.js hands in the real ones. Nothing here runs
   a shell or moves a file. Every tool call fails soft: a missing, failing or
   slow tool hides its rows, never shows an error. */

import { findByPath, worktreeContainers, inScan } from './core.js';

const DAY = 86400000, GB = 1024 ** 3;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const ok = p => p.then(() => true, () => false);
/** Bytes actually used on disk (what `du` counts), falling back to the length. */
const onDisk = st => (typeof st.blocks === 'number' && st.blocks >= 0 ? st.blocks * 512 : st.size);

/* ------------------------------------------------------------ worktrees */

/**
 * Git worktrees inside the given folders: a folder one or two levels down
 * whose `.git` is a file (a worktree's pointer to its repo). A full clone
 * (`.git` folder) is not a worktree, and nothing inside it is looked at.
 */
export async function findWorktreeDirs({ fs, path, containers }) {
  const gitKind = async d => { try { const st = await fs.promises.lstat(path.join(d, '.git')); return st.isFile() ? 'file' : st.isDirectory() ? 'dir' : null; } catch { return null; } };
  const dirs = async d => {
    try { return (await fs.promises.readdir(d, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => path.join(d, e.name)); } catch { return []; }
  };
  const out = [];
  for (const c of containers) {
    for (const a of await dirs(c)) {
      const k = await gitKind(a);
      if (k === 'file') { out.push(a); continue; }
      if (k === 'dir') continue;
      for (const b of await dirs(a)) if (await gitKind(b) === 'file') out.push(b);
    }
  }
  return out;
}

/** Every `<repo>/.claude/worktrees` folder the scan saw. */
export function claudeWorktreeFolders(root) {
  const out = [];
  const visit = n => {
    if (!n) return;
    if (n.path && n.name === 'worktrees' && n.parent && n.parent.name === '.claude') out.push(n.path);
    if (n.children) n.children.forEach(visit);
  };
  visit(root);
  return out;
}

function firstLine(e) {
  const text = String((e && (e.stderr || e.message)) || e || 'unknown error');
  return text.split('\n').map(s => s.trim()).find(s => s && !/^Command failed/.test(s)) || text.trim();
}

/**
 * May this worktree go? `git(args)` runs git inside it and rejects on a
 * non-zero exit. Safe only when nothing is uncommitted or untracked AND its
 * HEAD is on a remote branch, or merged into main/master (an ancestor, or
 * squash-merged: `git cherry` finds no new commit). Anything else, a git
 * error included, keeps it, with the reason in plain words.
 * Returns { label: 'safe' | 'keep', reason, repo } where repo is the main
 * repo folder (where `git worktree prune` runs), or null when unknown.
 */
export async function worktreeVerdict(dir, git, path) {
  let repo = null;
  const keep = reason => ({ label: 'keep', reason, repo });
  const safe = reason => ({ label: 'safe', reason, repo });
  try {
    const common = path.resolve(dir, (await git(['rev-parse', '--git-common-dir'])).trim());
    repo = path.basename(common) === '.git' ? path.dirname(common) : common;
    const lines = (await git(['status', '--porcelain'])).split('\n').filter(Boolean);
    if (lines.length) {
      const untracked = lines.filter(l => l.startsWith('??')).length;
      const changed = lines.length - untracked;
      if (!changed) return keep(`${plural(untracked, 'untracked file')} that git does not hold anywhere else.`);
      return keep(`${plural(changed, 'change')} not committed${untracked ? `, and ${plural(untracked, 'untracked file')}` : ''}.`);
    }
    const head = (await git(['rev-parse', 'HEAD'])).trim();
    const remote = (await git(['branch', '-r', '--contains', head])).split('\n').map(s => s.trim()).filter(s => s && !s.includes(' -> '));
    if (remote.length) return safe(`Nothing uncommitted; every commit is on the remote branch ${remote[0]}.`);
    let main = null;
    for (const b of ['main', 'master']) if (await ok(git(['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]))) { main = b; break; }
    const detached = !(await ok(git(['symbolic-ref', '-q', 'HEAD'])));
    if (!main) return keep('Its commits are not on a remote, and the repo has no main or master branch to compare with.');
    if (await ok(git(['merge-base', '--is-ancestor', head, main]))) return safe(`Nothing uncommitted; merged into ${main}.`);
    if (!/^\+/m.test(await git(['cherry', main, head]))) return safe(`Nothing uncommitted; squash-merged into ${main} (git cherry finds no commit missing from it).`);
    return keep(`${detached ? 'Detached HEAD with commits' : 'Has commits'} that are not on a remote and not merged into ${main}.`);
  } catch (e) {
    return keep(`git could not read it: ${firstLine(e)}`);
  }
}

/* ------------------------------------------------ Claude Code transcripts */

/** The transcript age setting as whole days, at least 1; 30 when unset or not a number. */
export function transcriptDays(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : 30;
}

/** Size on disk and newest change of a folder and everything in it (links not followed). */
async function tally(fs, path, dir) {
  let size = 0, newest = 0;
  const walk = async p => {
    let st;
    try { st = await fs.promises.lstat(p); } catch { return; }
    size += onDisk(st);
    if (st.mtimeMs > newest) newest = st.mtimeMs;
    if (!st.isDirectory()) return;
    let names = [];
    try { names = await fs.promises.readdir(p); } catch { return; }
    for (const n of names) await walk(path.join(p, n));
  };
  await walk(dir);
  return { size, newest };
}

/**
 * Claude Code session logs in ~/.claude/projects/<project>/ older than
 * `days`: each <session>.jsonl, and each <session>/ folder (subagents, tool
 * results) with nothing inside changed since. A project's memory folder is
 * never listed. One item per file or folder, so each can be put back.
 */
export async function findTranscripts({ fs, path, home, now = Date.now(), days = 30 }) {
  const base = path.join(home, '.claude', 'projects');
  const cutoff = now - transcriptDays(days) * DAY;
  const out = [];
  let projects;
  try { projects = await fs.promises.readdir(base, { withFileTypes: true }); } catch { return out; }
  for (const p of projects) {
    if (!p.isDirectory()) continue;
    const dir = path.join(base, p.name);
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (e.name.toLowerCase() === 'memory') continue;
      const full = path.join(dir, e.name);
      if (e.isFile() && e.name.endsWith('.jsonl')) {
        let st;
        try { st = await fs.promises.lstat(full); } catch { continue; }
        if (st.mtimeMs < cutoff) out.push({ name: e.name, path: full, size: onDisk(st), mtime: st.mtimeMs, isDir: false, kind: 'file', files: 1 });
      } else if (e.isDirectory()) {
        const t = await tally(fs, path, full);
        if (t.newest && t.newest < cutoff) out.push({ name: e.name, path: full, size: t.size, mtime: t.newest, isDir: true, kind: 'folder', files: 1 });
      }
    }
  }
  return out;
}

/* ----------------------------------------------------------------- tools */

const DOCKER_UNITS = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, PB: 1e15 };

/** Docker's sizes ("318.8MB", "2.328GB (52%)", "0B") in bytes. Docker counts in thousands. */
export function parseDockerSize(s) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kKMGTP]?B)\b/.exec(String(s || ''));
  if (!m) return 0;
  return Math.round(Number(m[1]) * DOCKER_UNITS[m[2].toUpperCase()]);
}

/** `docker system df --format '{{json .}}'`: { images, containers, volumes, buildCache } of { size, reclaimable, count }, or null. */
export function parseDockerDf(stdout) {
  const KEYS = { Images: 'images', Containers: 'containers', 'Local Volumes': 'volumes', 'Build Cache': 'buildCache' };
  const out = {};
  for (const line of String(stdout || '').split('\n')) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const k = row && KEYS[row.Type];
    if (k) out[k] = { size: parseDockerSize(row.Size), reclaimable: parseDockerSize(row.Reclaimable), count: parseInt(row.TotalCount, 10) || 0 };
  }
  return Object.keys(out).length ? out : null;
}

const json = s => { try { return JSON.parse(s); } catch { return null; } };

/** `xcrun simctl list devices -j`: [{ name, udid, runtime, available, dataPath }]. */
export function parseSimDevices(stdout) {
  const d = json(stdout);
  if (!d || !d.devices || typeof d.devices !== 'object') return [];
  return Object.entries(d.devices).flatMap(([runtime, list]) => (Array.isArray(list) ? list : [])
    .map(x => ({ name: x.name, udid: x.udid, runtime, available: x.isAvailable !== false, dataPath: x.dataPath || null })));
}

const SIM_PLATFORMS = { iphonesimulator: 'iOS', watchsimulator: 'watchOS', appletvsimulator: 'tvOS', xrsimulator: 'visionOS' };

/** `xcrun simctl runtime list -j`: the runtimes that can be deleted, [{ name, identifier, size }]. */
export function parseSimRuntimes(stdout) {
  const d = json(stdout);
  if (!d || typeof d !== 'object') return [];
  return Object.values(d).filter(r => r && r.identifier && r.deletable !== false && r.sizeBytes > 0).map(r => {
    const plat = SIM_PLATFORMS[String(r.platformIdentifier || '').replace(/^com\.apple\.platform\./, '')] || 'Simulator';
    return { name: `${plat} ${r.version || ''}`.trim(), identifier: r.identifier, size: r.sizeBytes };
  });
}

/** `rustup toolchain list`: [{ name, isDefault }] where isDefault also covers the active one. */
export function parseRustupToolchains(stdout) {
  return String(stdout || '').split('\n').map(l => l.trim()).filter(l => l && !/^(no |info:|error:)/i.test(l))
    .map(l => ({ name: l.split(/\s+/)[0], isDefault: /\((?:[^)]*\b(?:default|active)\b)[^)]*\)/.test(l) }));
}

/** The toolchain a rust-toolchain(.toml) file asks for, or null. */
export function toolchainPin(text) {
  const s = String(text || '');
  const m = /^\s*channel\s*=\s*["']([^"']+)["']/m.exec(s);
  if (m) return m[1].trim();
  const lines = s.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.length === 1 && /^[\w.-]+$/.test(lines[0]) ? lines[0] : null;
}

const INTEL_BREW = ['/usr/local/Cellar', '/usr/local/Homebrew', '/usr/local/Caskroom'];

/**
 * Space only a tool can give back (macOS). Each row: { name, size, command,
 * note, path? }; Purge shows the command and never runs it. Docker volumes
 * go to `kept` instead: they may hold databases.
 * run(cmd, args) resolves to stdout or rejects (missing, failed, timed out);
 * measure(path) resolves to bytes; exists(path) is sync; pins are the
 * toolchains rust-toolchain files in scanned projects ask for.
 */
export async function findTools({ run, measure, exists, home, arch, pins = [] }) {
  const tools = [], kept = [];
  const soft = async f => { try { await f(); } catch { /* missing, failing or slow: hidden */ } };
  const size = async p => { try { return (await measure(p)) || 0; } catch { return 0; } };

  await soft(async () => {
    const df = parseDockerDf(await run('docker', ['system', 'df', '--format', '{{json .}}']));
    if (!df) return;
    const lazy = 'Docker\'s disk (Docker.raw) gives the space back to macOS slowly, not all at once.';
    if (df.images && df.images.reclaimable > 0) tools.push({ name: 'Docker images not used by a container', size: df.images.reclaimable, command: 'docker system prune -a', note: `Also removes stopped containers and unused networks. ${lazy}` });
    if (df.buildCache && df.buildCache.reclaimable > 0) tools.push({ name: 'Docker build cache', size: df.buildCache.reclaimable, command: 'docker builder prune -a', note: `The next docker build downloads and builds again. ${lazy}` });
    if (df.volumes && df.volumes.size > 0) kept.push({ name: 'Docker volumes', size: df.volumes.size, note: `${plural(df.volumes.count, 'volume')}. They may hold databases, and Docker deletes them for good, with no Trash.` });
  });

  await soft(async () => {
    const gone = parseSimDevices(await run('xcrun', ['simctl', 'list', 'devices', '-j'])).filter(d => !d.available);
    if (!gone.length) return;
    let total = 0;
    for (const d of gone) if (d.dataPath) total += await size(d.dataPath.replace(/[\\/]data[\\/]?$/, ''));
    tools.push({ name: `${plural(gone.length, 'unavailable simulator')}`, size: total, command: 'xcrun simctl delete unavailable', note: 'Simulators whose system version is no longer installed. They can\'t start again.' });
  });

  await soft(async () => {
    for (const r of parseSimRuntimes(await run('xcrun', ['simctl', 'runtime', 'list', '-j']))) {
      tools.push({ name: `${r.name} simulator runtime`, size: r.size, command: `xcrun simctl runtime delete ${r.identifier}`, note: 'Delete only versions you no longer test on; Xcode downloads them again when asked.' });
    }
  });

  await soft(async () => {
    const list = parseRustupToolchains(await run('rustup', ['toolchain', 'list']));
    for (const t of list) {
      if (t.isDefault || pins.some(p => t.name === p || t.name.startsWith(p + '-'))) continue;
      const p = `${home}/.rustup/toolchains/${t.name}`;
      tools.push({ name: `Rust toolchain ${t.name}`, path: p, size: await size(p), command: `rustup toolchain uninstall ${t.name}`, note: 'Not the default, and no rust-toolchain file in the scanned projects asks for it.' });
    }
  });

  await soft(async () => {
    if (arch !== 'arm64' || !(exists('/usr/local/Homebrew') || exists('/usr/local/Cellar'))) return;
    let total = 0;
    for (const p of INTEL_BREW) if (exists(p)) total += await size(p);
    if (!total) return;
    tools.push({
      name: 'Intel Homebrew in /usr/local', path: '/usr/local/Homebrew', size: total,
      command: 'arch -x86_64 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/uninstall.sh)" -- --path=/usr/local',
      note: 'A second, Intel copy of Homebrew; this Mac\'s own lives in /opt/homebrew. See what it holds first with arch -x86_64 /usr/local/bin/brew list. Keep /usr/local/var (its databases) and any program in /usr/local/bin that Homebrew did not install.',
    });
  });

  return { tools, kept };
}

/* ------------------------------------------------------------ your data */

const GAMES = { Steam: 'Steam', 'Battle.net': 'the Battle.net app', 'Epic': 'the Epic Games Launcher', GOG: 'GOG Galaxy' };

/**
 * Real data, listed so you know where the space went and never offered:
 * big app folders in ~/Library/Application Support (games named as such),
 * Battle.net's shared games, Photos libraries, iPhone backups and Intel
 * Homebrew's databases. Rows: { name, path, size (null when it can't be
 * read), note }. exists(path) is sync; measure(path) resolves to bytes.
 */
export async function findKept({ fs, path, home, root, measure, exists, min = GB }) {
  const out = [];
  const AS = path.join(home, 'Library', 'Application Support');
  const as = root ? findByPath(root, AS, '/') : null;
  for (const c of (as && as.children) || []) {
    if (!c.path || !(c.size >= min) || c.name === 'MobileSync') continue;
    const game = GAMES[c.name];
    out.push({ name: c.name, path: c.path, size: c.size, note: game ? `Game library: remove games in ${game}.` : 'App data: clear it from inside the app, or uninstall the app.' });
  }

  const shared = '/Users/Shared/Battle.net';
  if (exists(shared)) {
    let size = null;
    try { size = await measure(shared); } catch { /* unreadable */ }
    if (size == null || size >= min) out.push({ name: 'Battle.net games', path: shared, size, note: 'Game files: uninstall games in the Battle.net app.' });
  }

  const visit = n => {
    if (!n) return;
    if (n.path && /\.photoslibrary$/i.test(n.name)) { out.push({ name: n.name.replace(/\.photoslibrary$/i, ''), path: n.path, size: n.size, note: 'Your Photos library: delete photos inside the Photos app.' }); return; }
    if (n.children) n.children.forEach(visit);
  };
  visit(root);

  const backups = path.join(AS, 'MobileSync', 'Backup');
  const fda = 'Purge can\'t read this folder without Full Disk Access, so its size is unknown.';
  const manage = 'Manage them in Finder: pick your iPhone, then Manage Backups.';
  try {
    const names = await fs.promises.readdir(backups);
    if (names.length) {
      let size = null;
      try { size = await measure(backups); } catch { /* no access */ }
      out.push({ name: 'iPhone backups', path: backups, size, note: size == null ? `${fda} ${manage}` : manage });
    }
  } catch (e) {
    if (e && (e.code === 'EPERM' || e.code === 'EACCES')) out.push({ name: 'iPhone backups', path: backups, size: null, note: `${fda} ${manage}` });
  }

  if (exists('/usr/local/var')) {
    let size = 0;
    try { size = await measure('/usr/local/var'); } catch { /* unreadable */ }
    if (size > 0) out.push({ name: 'Homebrew databases in /usr/local/var', path: '/usr/local/var', size, note: 'Databases and logs of Homebrew services (MySQL, PostgreSQL, Redis…). Keep them even when you remove Intel Homebrew.' });
  }
  return out;
}

/* ------------------------------------------------------------- together */

/** The toolchains rust-toolchain files in the scanned projects ask for (markers the scanner noted). */
export async function rustPins({ fs, path, root }) {
  const files = [];
  const visit = n => {
    if (!n) return;
    for (const m of n.markers || []) if (m === 'rust-toolchain' || m === 'rust-toolchain.toml') files.push(path.join(n.path, m));
    if (n.children) n.children.forEach(visit);
  };
  visit(root);
  const pins = [];
  for (const f of files) {
    try { const pin = toolchainPin(await fs.promises.readFile(f, 'utf8')); if (pin) pins.push(pin); } catch { /* gone or unreadable */ }
  }
  return pins;
}

/**
 * Everything past the scan tree, each part only for places the scan covered:
 * { worktrees, worktreesKept, transcripts, tools, kept }. Tools and your
 * data are macOS only. Never throws; a part that fails is left empty.
 * deps: fs, path, run(cmd, args, timeout), measure(path) or null, exists(path),
 * canTrash(path) (worktrees Purge would never move are not asked about),
 * home, platform, sep, arch, root (the scan tree), roots, days.
 */
export async function collectExtras(d) {
  const { fs, path, run, measure, exists, canTrash = () => true, home, platform, sep, arch, root, roots, days } = d;
  const out = { worktrees: [], worktreesKept: [], transcripts: [], tools: [], kept: [] };
  const covered = p => inScan(roots, p, platform);
  const sizeOf = async (p, node) => {
    if (node) return node.size;
    if (!measure) return 0;
    try { return (await measure(p)) || 0; } catch { return 0; }
  };
  try {
    const containers = [...worktreeContainers(home, platform).filter(covered), ...claudeWorktreeFolders(root)];
    for (const dir of await findWorktreeDirs({ fs, path, containers })) {
      if (!canTrash(dir)) continue;
      const v = await worktreeVerdict(dir, args => run('git', ['-C', dir, ...args], 15000), path);
      const node = findByPath(root, dir, sep);
      const size = await sizeOf(dir, node);
      if (v.label === 'safe') {
        const item = node || { name: path.basename(dir), path: dir, isDir: true, kind: 'folder', files: 1, mtime: 0 };
        Object.assign(item, { size, reason: v.reason, repo: v.repo });
        out.worktrees.push(item);
      } else {
        out.worktreesKept.push({ name: path.basename(dir), path: dir, size, note: v.reason });
      }
    }
  } catch (e) { console.warn('Purge: could not check git worktrees', e); }
  try {
    if (covered(path.join(home, '.claude', 'projects'))) out.transcripts = await findTranscripts({ fs, path, home, days });
  } catch (e) { console.warn('Purge: could not read Claude Code transcripts', e); }
  if (platform === 'darwin' && covered(home)) {
    try {
      const t = await findTools({ run, measure: measure || (async () => 0), exists, home, arch, pins: await rustPins({ fs, path, root }) });
      out.tools = t.tools;
      out.kept = [...t.kept, ...await findKept({ fs, path, home, root, measure: measure || (async () => null), exists })];
    } catch (e) { console.warn('Purge: could not ask the developer tools', e); }
  }
  return out;
}
