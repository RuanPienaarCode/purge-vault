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

/**
 * @typedef {import('./types.js').TreeNode} TreeNode
 * @typedef {typeof import('fs')} Fs
 * @typedef {typeof import('path')} Path
 * @typedef {(cmd: string, args: string[], timeout?: number) => Promise<string>} Run
 * @typedef {(args: string[]) => Promise<string>} Git
 * @typedef {{ label: 'safe' | 'keep', reason: string, repo: string | null, soft?: boolean }} Verdict
 * @typedef {{ worktrees: TreeNode[], worktreesBuildOnly: import('./types.js').Row[], worktreesKept: import('./types.js').Row[],
 *   leftovers: TreeNode[], transcripts: TreeNode[], tools: import('./types.js').Row[], kept: import('./types.js').Row[] }} Extras
 * @typedef {{ fs: Fs, path: Path, run: (cmd: string, args: string[], timeout?: number) => Promise<string>,
 *   measure: ((p: string) => Promise<number>) | null, exists: (p: string) => boolean, canTrash?: (p: string) => boolean,
 *   home: string, platform: string, sep: string, arch: string, root: TreeNode | null, roots: string[], days: number,
 *   list?: (dir: string) => Promise<string[]>, pathHints?: Array<{ entry: string, from: string }> }} ExtrasDeps
 */

const DAY = 86400000, GB = 1024 ** 3;
/** @param {number} n @param {string} w */
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** @param {Promise<unknown>} p */
const ok = p => p.then(() => true, () => false);
/** A JSON field as text: strings and numbers as they are, anything else ''. @param {unknown} v */
const str = v => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
/** A plain object, for reading parsed JSON safely. @param {unknown} v @returns {v is Record<string, unknown>} */
const isObj = v => typeof v === 'object' && v !== null;
/** Bytes actually used on disk (what `du` counts), falling back to the length. @param {import('fs').Stats} st */
const onDisk = st => (typeof st.blocks === 'number' && st.blocks >= 0 ? st.blocks * 512 : st.size);

/* ------------------------------------------------------------ worktrees */

/**
 * Git worktrees inside the given folders: a folder one or two levels down
 * whose `.git` is a file (a worktree's pointer to its repo). A full clone
 * (`.git` folder) is not a worktree, and nothing inside it is looked at.
 * @param {{ fs: Fs, path: Path, containers: string[] }} opts @returns {Promise<string[]>}
 */
export async function findWorktreeDirs({ fs, path, containers }) {
  /** @param {string} d */
  const gitKind = async d => { try { const st = await fs.promises.lstat(path.join(d, '.git')); return st.isFile() ? 'file' : st.isDirectory() ? 'dir' : null; } catch { return null; } };
  /** @param {string} d @returns {Promise<string[]>} */
  const dirs = async d => {
    try { return (await fs.promises.readdir(d, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => path.join(d, e.name)); } catch { return []; }
  };
  /** @type {string[]} */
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

/**
 * Loose files left in the worktree folders after `git worktree remove`
 * (changed.txt, lint.log…). containers (a repo's .claude/worktrees): only
 * files straight inside. nested (~/.t3/worktrees, ~/orca/workspaces, which
 * keep <repo>/<worktree>): files straight inside, and in each <repo> folder
 * that is neither a worktree nor a clone. Never anything inside a worktree,
 * a clone or any other folder, and never a hidden file (.DS_Store, or a
 * .bak that may hold secrets).
 * Each row: { name, path, size, isDir: false, kind: 'file', files: 1, mtime, reason }.
 * @param {{ fs: Fs, path: Path, containers?: string[], nested?: string[] }} opts @returns {Promise<TreeNode[]>}
 */
export async function findStrays({ fs, path, containers = [], nested = [] }) {
  /** @type {TreeNode[]} */
  const out = [];
  const reason = 'A loose file in a worktrees folder, left behind by git worktree remove.';
  /** @param {string} dir @returns {Promise<string[]>} */
  const looseIn = async dir => {
    /** @type {import('fs').Dirent[]} */
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return []; }
    /** @type {string[]} */
    const subs = [];
    for (const e of ents) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { subs.push(full); continue; }
      if (!e.isFile() || e.name.startsWith('.')) continue;
      let st;
      try { st = await fs.promises.lstat(full); } catch { continue; }
      out.push({ name: e.name, path: full, size: onDisk(st), isDir: false, kind: 'file', files: 1, mtime: st.mtimeMs, reason });
    }
    return subs;
  };
  /** @param {string} d */
  const hasGit = async d => { try { await fs.promises.lstat(path.join(d, '.git')); return true; } catch { return false; } };
  for (const c of containers) await looseIn(c);
  for (const c of nested) {
    for (const sub of await looseIn(c)) {
      if (!(await hasGit(sub))) await looseIn(sub);
    }
  }
  return out;
}

/** Every `<repo>/.claude/worktrees` folder the scan saw. @param {TreeNode | null} root @returns {string[]} */
export function claudeWorktreeFolders(root) {
  /** @type {string[]} */
  const out = [];
  /** @param {TreeNode | null | undefined} n */
  const visit = n => {
    if (!n) return;
    if (n.path && n.name === 'worktrees' && n.parent && n.parent.name === '.claude') out.push(n.path);
    if (n.children) n.children.forEach(visit);
  };
  visit(root);
  return out;
}

/* Rebuilt by a build or written by a tool run: folders anywhere in the path, and log/report files by name. */
const ARTIFACT_DIRS = new Set(['dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.turbo', '.svelte-kit', 'target', 'node_modules', '.cache', 'storybook-static', '.output']);
const ARTIFACT_FILES = new Set(['changed.txt', 'flagged.txt']);

/** Is a path from `git status --porcelain` build output or a log, not hand-made work? @param {string} rel */
export function isBuildArtifact(rel) {
  const parts = String(rel || '').replace(/^"|"$/g, '').split('/').filter(Boolean);
  if (!parts.length) return false;
  if (parts.slice(0, -1).some(p => ARTIFACT_DIRS.has(p)) || ARTIFACT_DIRS.has(parts[parts.length - 1])) return true;
  const name = parts[parts.length - 1];
  return /\.log$/i.test(name) || ARTIFACT_FILES.has(name);
}

/** The paths in `git status --porcelain` lines (the new name for a rename). */
/** @param {string[]} lines @returns {string[]} */
const statusPaths = lines => lines.map(l => l.slice(3)).map(p => (p.includes(' -> ') ? p.split(' -> ').pop() || p : p));

/** The first useful line of a failed command's error. @param {unknown} e */
function firstLine(e) {
  let detail = '';
  if (isObj(e) && typeof e.stderr === 'string' && e.stderr) detail = e.stderr;
  else if (e instanceof Error) detail = e.message;
  else if (isObj(e) && typeof e.message === 'string') detail = e.message;
  const text = detail || (typeof e === 'string' && e) || 'unknown error';
  return text.split('\n').map(s => s.trim()).find(s => s && !/^Command failed/.test(s)) || text.trim();
}

/**
 * May this worktree go? `git(args)` runs git inside it and rejects on a
 * non-zero exit. Safe only when nothing is uncommitted or untracked AND its
 * HEAD is on a remote branch, or merged into main/master (an ancestor, or
 * squash-merged: `git cherry` finds no new commit). Anything else, a git
 * error included, keeps it, with the reason in plain words.
 * Returns { label: 'safe' | 'keep', reason, repo, soft? } where repo is the
 * main repo folder (where `git worktree prune` runs), or null when unknown.
 * soft: kept only because build output and logs changed (dist, *.log,
 * changed.txt…), with every commit safe elsewhere. Still never 'safe'.
 * @param {string} dir @param {Git} git @param {Path} path @returns {Promise<Verdict>}
 */
export async function worktreeVerdict(dir, git, path) {
  /** @type {string | null} */
  let repo = null;
  /** @param {string} reason @returns {Verdict} */
  const keep = reason => ({ label: 'keep', reason, repo });
  /** @param {string} reason @returns {Verdict} */
  const safe = reason => ({ label: 'safe', reason: `Nothing uncommitted; ${reason}`, repo });
  try {
    const common = path.resolve(dir, (await git(['rev-parse', '--git-common-dir'])).trim());
    repo = path.basename(common) === '.git' ? path.dirname(common) : common;
    const lines = (await git(['status', '--porcelain'])).split('\n').filter(Boolean);
    const buildOnly = lines.length > 0 && statusPaths(lines).every(isBuildArtifact);
    if (lines.length && !buildOnly) {
      const untracked = lines.filter(l => l.startsWith('??')).length;
      const changed = lines.length - untracked;
      if (!changed) return keep(`${plural(untracked, 'untracked file')} that git does not hold anywhere else.`);
      return keep(`${plural(changed, 'change')} not committed${untracked ? `, and ${plural(untracked, 'untracked file')}` : ''}.`);
    }
    // Only build output changed: judge the commits, then keep it either way, softly when they are safe.
    /** @returns {Promise<Verdict>} */
    const verdict = async () => {
      const head = (await git(['rev-parse', 'HEAD'])).trim();
      const remote = (await git(['branch', '-r', '--contains', head])).split('\n').map(s => s.trim()).filter(s => s && !s.includes(' -> '));
      if (remote.length) return safe(`every commit is on the remote branch ${remote[0]}.`);
      let main = null;
      for (const b of ['main', 'master']) if (await ok(git(['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]))) { main = b; break; }
      const detached = !(await ok(git(['symbolic-ref', '-q', 'HEAD'])));
      if (!main) return keep('Its commits are not on a remote, and the repo has no main or master branch to compare with.');
      if (await ok(git(['merge-base', '--is-ancestor', head, main]))) return safe(`merged into ${main}.`);
      if (!/^\+/m.test(await git(['cherry', main, head]))) return safe(`squash-merged into ${main} (git cherry finds no commit missing from it).`);
      return keep(`${detached ? 'Detached HEAD with commits' : 'Has commits'} that are not on a remote and not merged into ${main}.`);
    };
    const v = await verdict();
    if (!buildOnly || v.label === 'keep') return v;
    const shown = statusPaths(lines).slice(0, 3).join(', ');
    return { label: 'keep', soft: true, repo, reason: `Only build output and logs changed (${plural(lines.length, 'file')}: ${shown}${lines.length > 3 ? '…' : ''}); ${v.reason.replace(/^Nothing uncommitted; /, '')}` };
  } catch (e) {
    return keep(`git could not read it: ${firstLine(e)}`);
  }
}

/* ------------------------------------------------ Claude Code transcripts */

/** The transcript age setting as whole days, at least 1; 30 when unset or not a number. @param {unknown} v */
export function transcriptDays(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : 30;
}

/** Size on disk and newest change of a folder and everything in it (links not followed). @param {Fs} fs @param {Path} path @param {string} dir */
async function tally(fs, path, dir) {
  let size = 0, newest = 0;
  /** @param {string} p @returns {Promise<void>} */
  const walk = async p => {
    let st;
    try { st = await fs.promises.lstat(p); } catch { return; }
    size += onDisk(st);
    if (st.mtimeMs > newest) newest = st.mtimeMs;
    if (!st.isDirectory()) return;
    /** @type {string[]} */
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
 * @param {{ fs: Fs, path: Path, home: string, now?: number, days?: number }} opts @returns {Promise<TreeNode[]>}
 */
export async function findTranscripts({ fs, path, home, now = Date.now(), days = 30 }) {
  const base = path.join(home, '.claude', 'projects');
  const cutoff = now - transcriptDays(days) * DAY;
  /** @type {TreeNode[]} */
  const out = [];
  /** @type {import('fs').Dirent[]} */
  let projects;
  try { projects = await fs.promises.readdir(base, { withFileTypes: true }); } catch { return out; }
  for (const p of projects) {
    if (!p.isDirectory()) continue;
    const dir = path.join(base, p.name);
    /** @type {import('fs').Dirent[]} */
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

/** @type {Record<string, number>} */
const DOCKER_UNITS = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, PB: 1e15 };

/** Docker's sizes ("318.8MB", "2.328GB (52%)", "0B") in bytes. Docker counts in thousands. @param {unknown} s */
export function parseDockerSize(s) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([kKMGTP]?B)\b/.exec(typeof s === 'string' ? s : '');
  if (!m) return 0;
  return Math.round(Number(m[1]) * (DOCKER_UNITS[m[2].toUpperCase()] || 0));
}

/**
 * `docker system df --format '{{json .}}'`: { images, containers, volumes, buildCache } of { size, reclaimable, count }, or null.
 * @param {string} stdout @returns {Record<string, { size: number, reclaimable: number, count: number }> | null}
 */
export function parseDockerDf(stdout) {
  /** @type {Record<string, string>} */
  const KEYS = { Images: 'images', Containers: 'containers', 'Local Volumes': 'volumes', 'Build Cache': 'buildCache' };
  /** @type {Record<string, { size: number, reclaimable: number, count: number }>} */
  const out = {};
  for (const line of String(stdout || '').split('\n')) {
    const row = json(line);
    if (!isObj(row) || typeof row.Type !== 'string') continue;
    const k = KEYS[row.Type];
    if (k) out[k] = { size: parseDockerSize(row.Size), reclaimable: parseDockerSize(row.Reclaimable), count: parseInt(String(row.TotalCount), 10) || 0 };
  }
  return Object.keys(out).length ? out : null;
}

/** Parsed JSON, or null when it is not JSON. @param {string} s @returns {unknown} */
const json = s => { try { return /** @type {unknown} */ (JSON.parse(s)); } catch { return null; } };

/**
 * `docker buildx ls --format json` (one builder a line): [{ name, driver, status, nodes }], status from its first node.
 * @param {string} stdout @returns {Array<{ name: string, driver: string, status: string, nodes: string[] }>}
 */
export function parseBuildxLs(stdout) {
  /** @type {Array<{ name: string, driver: string, status: string, nodes: string[] }>} */
  const out = [];
  for (const line of String(stdout || '').split('\n')) {
    const b = json(line);
    if (!isObj(b) || typeof b.Name !== 'string') continue;
    /** @type {unknown[]} */
    const nodes = Array.isArray(b.Nodes) ? b.Nodes : [];
    const first = nodes[0];
    const status = isObj(first) && first.Status ? str(first.Status) : '';
    /** @type {string[]} */
    const names = [];
    for (const n of nodes) if (isObj(n) && typeof n.Name === 'string' && n.Name) names.push(n.Name);
    out.push({ name: b.Name, driver: str(b.Driver), status: status.toLowerCase(), nodes: names });
  }
  return out;
}

/** The totals at the end of `docker buildx du`: { reclaimable, total } in bytes, or null. @param {string} stdout */
export function parseBuildxDu(stdout) {
  const s = String(stdout || '');
  const t = /^Total:\s*(\S+)/m.exec(s), r = /^Reclaimable:\s*(\S+)/m.exec(s);
  if (!t) return null;
  return { reclaimable: r ? parseDockerSize(r[1]) : 0, total: parseDockerSize(t[1]) };
}

/**
 * `ps -axww -o pid=,comm=` and `ps -axww -o pid=,args=`, joined by pid:
 * [{ pid, app, line }]. app is the program's file name; line is the full
 * command line (paths in it may hold spaces, so it is never split).
 * @param {string} commOut @param {string} argsOut @returns {import('./types.js').Proc[]}
 */
export function parsePs(commOut, argsOut) {
  /** @param {string} text */
  const rows = text => {
    /** @type {Map<number, string>} */
    const m = new Map();
    for (const l of String(text || '').split('\n')) {
      const x = /^\s*(\d+)\s+(.*?)\s*$/.exec(l);
      if (x) m.set(Number(x[1]), x[2]);
    }
    return m;
  };
  const comm = rows(commOut), args = rows(argsOut);
  /** @type {import('./types.js').Proc[]} */
  const out = [];
  for (const [pid, line] of args) {
    const exe = comm.get(pid) || line.split(' ')[0];
    out.push({ pid, app: exe.split('/').pop() || exe, line });
  }
  return out;
}

/**
 * Where the shell's PATH points into Intel Homebrew (/usr/local/opt or
 * /usr/local/Cellar): from Obsidian's own PATH and from shell startup files.
 * Only the matching path is kept from a file, never the rest of its line.
 * envPath: a PATH string; files: [{ name, text }]. Returns [{ entry, from }].
 * @param {{ envPath?: string, files?: Array<{ name: string, text: string }> }} [opts]
 * @returns {Array<{ entry: string, from: string }>}
 */
export function brewPathHints({ envPath = '', files = [] } = {}) {
  const INTEL = /\/usr\/local\/(?:opt|Cellar)\/[^\s:"'$]+/g;
  /** @type {Array<{ entry: string, from: string }>} */
  const out = [];
  for (const e of String(envPath).split(':')) if (/^\/usr\/local\/(opt|Cellar)\//.test(e)) out.push({ entry: e.replace(/\/$/, ''), from: 'PATH' });
  for (const f of files) {
    String(f.text || '').split('\n').forEach((line, i) => {
      if (/^\s*#/.test(line)) return;
      for (const m of line.match(INTEL) || []) out.push({ entry: m.replace(/\/$/, ''), from: `${f.name} line ${i + 1}` });
    });
  }
  return out;
}

/**
 * `xcrun simctl list devices -j`: [{ name, udid, runtime, available, dataPath }].
 * @param {string} stdout @returns {Array<{ name: string, udid: string, runtime: string, available: boolean, dataPath: string | null }>}
 */
export function parseSimDevices(stdout) {
  const d = json(stdout);
  if (!isObj(d) || !isObj(d.devices)) return [];
  /** @type {Array<{ name: string, udid: string, runtime: string, available: boolean, dataPath: string | null }>} */
  const out = [];
  for (const [runtime, list] of Object.entries(d.devices)) {
    if (!Array.isArray(list)) continue;
    for (const x of /** @type {unknown[]} */ (list)) {
      if (!isObj(x)) continue;
      out.push({ name: str(x.name), udid: str(x.udid), runtime, available: x.isAvailable !== false, dataPath: typeof x.dataPath === 'string' && x.dataPath ? x.dataPath : null });
    }
  }
  return out;
}

/** @type {Record<string, string>} */
const SIM_PLATFORMS = { iphonesimulator: 'iOS', watchsimulator: 'watchOS', appletvsimulator: 'tvOS', xrsimulator: 'visionOS' };

/**
 * `xcrun simctl runtime list -j`: the runtimes that can be deleted, [{ name, identifier, size }].
 * @param {string} stdout @returns {Array<{ name: string, identifier: string, size: number }>}
 */
export function parseSimRuntimes(stdout) {
  const d = json(stdout);
  if (!isObj(d)) return [];
  /** @type {Array<{ name: string, identifier: string, size: number }>} */
  const out = [];
  for (const r of Object.values(d)) {
    if (!isObj(r) || !r.identifier || r.deletable === false || !(typeof r.sizeBytes === 'number' && r.sizeBytes > 0)) continue;
    const plat = SIM_PLATFORMS[str(r.platformIdentifier).replace(/^com\.apple\.platform\./, '')] || 'Simulator';
    out.push({ name: `${plat} ${str(r.version)}`.trim(), identifier: str(r.identifier), size: r.sizeBytes });
  }
  return out;
}

/** `rustup toolchain list`: [{ name, isDefault }] where isDefault also covers the active one. @param {string} stdout */
export function parseRustupToolchains(stdout) {
  return String(stdout || '').split('\n').map(l => l.trim()).filter(l => l && !/^(no |info:|error:)/i.test(l))
    .map(l => ({ name: l.split(/\s+/)[0], isDefault: /\((?:[^)]*\b(?:default|active)\b)[^)]*\)/.test(l) }));
}

/** The toolchain a rust-toolchain(.toml) file asks for, or null. @param {string} text */
export function toolchainPin(text) {
  const s = String(text || '');
  const m = /^\s*channel\s*=\s*["']([^"']+)["']/m.exec(s);
  if (m) return m[1].trim();
  const lines = s.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.length === 1 && /^[\w.-]+$/.test(lines[0]) ? lines[0] : null;
}

const INTEL_BREW = ['/usr/local/Cellar', '/usr/local/Homebrew', '/usr/local/Caskroom'];

/** @typedef {import('./types.js').Row} Row */

/**
 * Space only a tool can give back (macOS). Each row: { name, size, command,
 * note, path? }; Purge shows the command and never runs it. Docker volumes
 * go to `kept` instead: they may hold databases.
 * run(cmd, args) resolves to stdout or rejects (missing, failed, timed out);
 * measure(path) resolves to bytes; exists(path) is sync; pins are the
 * toolchains rust-toolchain files in scanned projects ask for; list(dir)
 * resolves to the names in a folder ([] when unreadable); pathHints are
 * brewPathHints() for the Intel Homebrew row.
 * @param {{ run: Run, measure: (p: string) => Promise<number | null>, exists: (p: string) => boolean, home: string, arch: string,
 *   pins?: string[], list?: (dir: string) => Promise<string[]>, pathHints?: Array<{ entry: string, from: string }> }} opts
 * @returns {Promise<{ tools: Row[], kept: Row[] }>}
 */
export async function findTools({ run, measure, exists, home, arch, pins = [], list = () => Promise.resolve([]), pathHints = [] }) {
  /** @type {Row[]} */
  const tools = [];
  /** @type {Row[]} */
  const kept = [];
  /** @param {() => Promise<void>} f */
  const soft = async f => { try { await f(); } catch { /* missing, failing or slow: hidden */ } };
  /** @param {string} p */
  const size = async p => { try { return (await measure(p)) || 0; } catch { return 0; } };

  await soft(async () => {
    const df = parseDockerDf(await run('docker', ['system', 'df', '--format', '{{json .}}']));
    if (!df) return;
    const lazy = 'Docker\'s disk (Docker.raw) gives the space back to macOS slowly; restart Docker Desktop afterwards to get it back sooner.';
    if (df.images && df.images.reclaimable > 0) tools.push({ name: 'Docker images not used by a container', size: df.images.reclaimable, command: 'docker system prune -a', note: `Also removes stopped containers and unused networks. ${lazy}` });
    if (df.buildCache && df.buildCache.reclaimable > 0) tools.push({ name: 'Docker build cache', size: df.buildCache.reclaimable, command: 'docker builder prune -a', note: `The next docker build downloads and builds again. ${lazy}` });
    if (df.volumes && df.volumes.size > 0) kept.push({ name: 'Docker volumes', size: df.volumes.size, note: `${plural(df.volumes.count, 'volume')}. They may hold databases, and Docker deletes them for good, with no Trash.` });
  });

  // Builders with their own BuildKit (docker-container, kubernetes, remote) keep a cache docker system df never counts.
  await soft(async () => {
    for (const b of parseBuildxLs(await run('docker', ['buildx', 'ls', '--format', 'json']))) {
      if (!b.driver || b.driver === 'docker') continue; // shares Docker's own build cache, listed above
      const command = `docker buildx prune --builder ${b.name}`;
      const why = `Its own BuildKit cache, which docker system df does not count (${b.driver} driver).`;
      if (b.status !== 'running') {
        tools.push({ name: `Docker builder ${b.name} cache`, size: null, command, note: `${why} The builder is stopped, so Purge does not start it to measure; its cache sits in the Docker volume buildx_buildkit_${b.nodes[0] || b.name}_state.` });
        continue;
      }
      let du = null;
      try { du = parseBuildxDu(await run('docker', ['buildx', 'du', '--builder', b.name])); } catch { /* unreadable: hidden */ }
      if (du && du.total > 0) tools.push({ name: `Docker builder ${b.name} cache`, size: du.total, command, note: `${why} The next build with this builder starts from nothing.` });
    }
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
    // What would stop working: formulae and casks only the Intel copy has, and PATH entries into it.
    /** @param {string} p @returns {Promise<string[]>} */
    const names = async p => { try { return (await list(p)).filter(n => !n.startsWith('.')); } catch { return []; } };
    /** @param {string} kind */
    const onlyIntel = async kind => { const arm = new Set(await names(`/opt/homebrew/${kind}`)); return (await names(`/usr/local/${kind}`)).filter(n => !arm.has(n)).sort(); };
    const breaks = { formulae: await onlyIntel('Cellar'), casks: await onlyIntel('Caskroom'), path: pathHints };
    /** @type {string[]} */
    const warn = [];
    if (breaks.formulae.length) warn.push(`${breaks.formulae.length} ${breaks.formulae.length === 1 ? 'formula' : 'formulae'} and ${plural(breaks.casks.length, 'cask')} exist only here; reinstall the ones you use with /opt/homebrew/bin/brew first.`);
    else if (breaks.casks.length) warn.push(`${plural(breaks.casks.length, 'cask')} exist only here.`);
    if (breaks.path.length) warn.push(`Your PATH points into it (${breaks.path.map(h => h.entry).join(', ')}); those commands fall back to another copy or stop working.`);
    tools.push({
      name: 'Intel Homebrew in /usr/local', path: '/usr/local/Homebrew', size: total, breaks,
      command: 'arch -x86_64 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/uninstall.sh)" -- --path=/usr/local',
      note: `A second, Intel copy of Homebrew; this Mac's own lives in /opt/homebrew. ${warn.length ? warn.join(' ') + ' ' : ''}Keep /usr/local/var (its databases) and any program in /usr/local/bin that Homebrew did not install.`,
    });
  });

  return { tools, kept };
}

/* ------------------------------------------------------------ your data */

/** @type {Record<string, string>} */
const GAMES = { Steam: 'Steam', 'Battle.net': 'the Battle.net app', 'Epic': 'the Epic Games Launcher', GOG: 'GOG Galaxy' };

/**
 * Real data, listed so you know where the space went and never offered:
 * big app folders in ~/Library/Application Support (games named as such),
 * Battle.net's shared games, Photos libraries, iPhone backups and Intel
 * Homebrew's databases. Rows: { name, path, size (null when it can't be
 * read), note }. exists(path) is sync; measure(path) resolves to bytes.
 * @param {{ fs: Fs, path: Path, home: string, root: TreeNode | null, measure: (p: string) => Promise<number | null>, exists: (p: string) => boolean, min?: number }} opts
 * @returns {Promise<Row[]>}
 */
export async function findKept({ fs, path, home, root, measure, exists, min = GB }) {
  /** @type {Row[]} */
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
    /** @type {number | null} */
    let size = null;
    try { size = await measure(shared); } catch { /* unreadable */ }
    if (size == null || size >= min) out.push({ name: 'Battle.net games', path: shared, size, note: 'Game files: uninstall games in the Battle.net app.' });
  }

  /** @param {TreeNode | null | undefined} n */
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
      /** @type {number | null} */
      let size = null;
      try { size = await measure(backups); } catch { /* no access */ }
      out.push({ name: 'iPhone backups', path: backups, size, note: size == null ? `${fda} ${manage}` : manage });
    }
  } catch (e) {
    if (isObj(e) && (e.code === 'EPERM' || e.code === 'EACCES')) out.push({ name: 'iPhone backups', path: backups, size: null, note: `${fda} ${manage}` });
  }

  if (exists('/usr/local/var')) {
    let size = 0;
    try { size = (await measure('/usr/local/var')) || 0; } catch { /* unreadable */ }
    if (size > 0) out.push({ name: 'Homebrew databases in /usr/local/var', path: '/usr/local/var', size, note: 'Databases and logs of Homebrew services (MySQL, PostgreSQL, Redis…). Keep them even when you remove Intel Homebrew.' });
  }
  return out;
}

/* ------------------------------------------------------------- together */

/** The toolchains rust-toolchain files in the scanned projects ask for (markers the scanner noted). @param {{ fs: Fs, path: Path, root: TreeNode | null }} opts */
export async function rustPins({ fs, path, root }) {
  /** @type {string[]} */
  const files = [];
  /** @param {TreeNode | null | undefined} n */
  const visit = n => {
    if (!n) return;
    const dir = n.path;
    if (dir) for (const m of n.markers || []) if (m === 'rust-toolchain' || m === 'rust-toolchain.toml') files.push(path.join(dir, m));
    if (n.children) n.children.forEach(visit);
  };
  visit(root);
  /** @type {string[]} */
  const pins = [];
  for (const f of files) {
    try { const pin = toolchainPin(await fs.promises.readFile(f, 'utf8')); if (pin) pins.push(pin); } catch { /* gone or unreadable */ }
  }
  return pins;
}

/**
 * Everything past the scan tree, each part only for places the scan covered:
 * { worktrees, worktreesBuildOnly, worktreesKept, leftovers (loose files in
 * worktree folders), transcripts, tools, kept }. Tools and your
 * data are macOS only. Never throws; a part that fails is left empty.
 * deps: fs, path, run(cmd, args, timeout), measure(path) or null, exists(path),
 * canTrash(path) (worktrees Purge would never move are not asked about),
 * home, platform, sep, arch, root (the scan tree), roots, days, and for the
 * Intel Homebrew row list(dir) and pathHints (see findTools).
 * @param {ExtrasDeps} d @returns {Promise<Extras>}
 */
export async function collectExtras(d) {
  const { fs, path, run, measure, exists, canTrash = () => true, home, platform, sep, arch, root, roots, days, list, pathHints } = d;
  /** @type {Extras} */
  const out = { worktrees: [], worktreesBuildOnly: [], worktreesKept: [], leftovers: [], transcripts: [], tools: [], kept: [] };
  /** @param {string} p */
  const covered = p => inScan(roots, p, platform);
  /** @param {string} p @param {TreeNode | null} node */
  const sizeOf = async (p, node) => {
    if (node) return node.size;
    if (!measure) return 0;
    try { return (await measure(p)) || 0; } catch { return 0; }
  };
  try {
    const tools = worktreeContainers(home, platform).filter(covered), inRepos = claudeWorktreeFolders(root);
    const containers = [...tools, ...inRepos];
    for (const dir of await findWorktreeDirs({ fs, path, containers })) {
      if (!canTrash(dir)) continue;
      const v = await worktreeVerdict(dir, args => run('git', ['-C', dir, ...args], 15000), path);
      const node = findByPath(root, dir, sep);
      const size = await sizeOf(dir, node);
      if (v.label === 'safe') {
        /** @type {TreeNode} */
        const item = node || { name: path.basename(dir), path: dir, isDir: true, kind: 'folder', files: 1, mtime: 0, size };
        Object.assign(item, { size, reason: v.reason, repo: v.repo });
        out.worktrees.push(item);
      } else {
        (v.soft ? out.worktreesBuildOnly : out.worktreesKept).push({ name: path.basename(dir), path: dir, size, note: v.reason, repo: v.repo });
      }
    }
    for (const f of await findStrays({ fs, path, containers: inRepos, nested: tools })) if (f.path && canTrash(f.path)) out.leftovers.push(f);
  } catch (e) { console.warn('Purge: could not check git worktrees', e); }
  try {
    if (covered(path.join(home, '.claude', 'projects'))) out.transcripts = await findTranscripts({ fs, path, home, days });
  } catch (e) { console.warn('Purge: could not read Claude Code transcripts', e); }
  if (platform === 'darwin' && covered(home)) {
    try {
      const t = await findTools({ run, measure: measure || (() => Promise.resolve(0)), exists, home, arch, pins: await rustPins({ fs, path, root }), list, pathHints });
      out.tools = t.tools;
      out.kept = [...t.kept, ...await findKept({ fs, path, home, root, measure: measure || (() => Promise.resolve(null)), exists })];
    } catch (e) { console.warn('Purge: could not ask the developer tools', e); }
  }
  return out;
}
