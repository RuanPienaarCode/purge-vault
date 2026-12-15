/* Everything that talks to the operating system, one place per platform:
   macOS (Finder, lsof, mdls), Windows (Recycle Bin through PowerShell) and
   Linux (freedesktop Trash, /proc). The view asks this module; it never runs
   a command itself. Desktop only: Obsidian on phones and tablets has no
   access to files outside the vault, so Purge is marked isDesktopOnly. */

import { Platform } from 'obsidian';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { shell } from 'electron';
import { parseLsof, parseMdlsDates, canon, checkTrashable, isString } from './core.js';
import { collectExtras, brewPathHints, parsePs } from './extras.js';
import { fdaPlaces } from './drive.js';
import { parseTrashInfo, parseRecycleInfo, pickRecord, maybeTrashInfoFor, maybeRecycleInfoFor } from './formats.js';
import { procOpenFiles } from './proc.js';

/**
 * @typedef {import('./types.js').TreeNode} TreeNode
 * @typedef {import('./types.js').Place} Place
 * @typedef {import('./types.js').HistoryEntry} HistoryEntry
 * @typedef {{ trashPath: string | null, info: string | null }} Landing
 * @typedef {import('child_process').ExecFileOptions} ExecOptions
 */

/** @type {import('./types.js').PlatformName} */
export const PLATFORM = Platform.isWin ? 'win32' : Platform.isMacOS ? 'darwin' : 'linux';
export const HOME = os.homedir();
export const SEP = path.sep;

/** Words that change per platform. */
export const WORDS = {
  darwin: { trash: 'Trash', theTrash: 'the Trash', fileManager: 'Finder', machine: 'Whole Mac', root: 'This Mac', hidden: 'macOS, system & hidden data', os: 'macOS' },
  win32: { trash: 'Recycle Bin', theTrash: 'the Recycle Bin', fileManager: 'File Explorer', machine: 'Whole PC', root: 'This PC', hidden: 'Windows, apps & hidden data', os: 'Windows' },
  linux: { trash: 'Trash', theTrash: 'the Trash', fileManager: 'your file manager', machine: 'Whole computer', root: 'This computer', hidden: 'System & other data on this disk', os: 'Linux' },
}[PLATFORM];

/** Run a command with an argument list; resolves to stdout. @param {string} cmd @param {string[]} args @param {ExecOptions} [opts] @returns {Promise<string>} */
export function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 60000, windowsHide: true, encoding: 'utf8', ...opts }, (err, stdout, stderr) => {
      if (err && !stdout) reject(withStderr(err, stderr)); else resolve(String(stdout));
    });
  });
}

/** @param {string[]} lines @param {string[]} args @param {number} [timeout] */
const osa = (lines, args, timeout = 120000) => run('osascript', [...lines.flatMap(l => ['-e', l]), ...args], { timeout });

/** PowerShell with the script fixed and every value passed through the environment, never pasted into the script. @param {string} script @param {Record<string, string>} [env] @param {number} [timeout] */
function powershell(script, env = {}, timeout = 600000) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout, env: { ...process.env, ...env } });
}

/** @param {string} p */
export function exists(p) { try { fs.lstatSync(p); return true; } catch { return false; } }
/** @param {string} p @returns {import('fs').Stats | null} */
export function lstat(p) { try { return fs.lstatSync(p); } catch { return null; } }
/** @param {string} p */
export function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
/** Where a path really is: its folder's links resolved, the item itself not followed. @param {string} p @returns {string | null} */
export function realPath(p) { try { return path.join(fs.realpathSync.native(path.dirname(p)), path.basename(p)); } catch { return null; } }
/** Where a path really is, every link resolved, the item itself too. @param {string} p @returns {string | null} */
export function fullRealPath(p) { try { return fs.realpathSync.native(p); } catch { return null; } }

/* Obsidian installed as a Flatpak sees only its own processes in /proc and a
   private XDG data folder, so open files and the Trash can't be judged. */
const FLATPAK = PLATFORM === 'linux' && (!!process.env.FLATPAK_ID || exists('/.flatpak-info'));
/** @param {string | null | undefined} p */
export function tilde(p) { return p && p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p || ''; }
/** @param {string} a @param {string} b */
const same = (a, b) => canon(a, PLATFORM) === canon(b, PLATFORM);

/* --------------------------------------------------------------- places */

/** Folders that sync with a cloud: walking them can download files. Measured (or skipped), never opened. */
export function cloudFolders() {
  // ~/Dropbox: the older Dropbox app syncs there instead of CloudStorage.
  if (PLATFORM === 'darwin') return [path.join(HOME, 'Library/Mobile Documents'), path.join(HOME, 'Library/CloudStorage'), path.join(HOME, 'Dropbox')];
  if (PLATFORM === 'win32') {
    const env = [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter(isString);
    /** @type {string[]} */
    let named = [];
    try { named = fs.readdirSync(HOME).filter(n => /^OneDrive( - .+)?$|^iCloudDrive$|^Dropbox( \(.+\))?$/.test(n)).map(n => path.join(HOME, n)); } catch { /* none */ }
    return [...new Set([...env, ...named])];
  }
  return [];
}

/** The scan buttons for this computer. Each { label, roots, hint? }; only folders that exist. @returns {Place[]} */
export function locations() {
  /** @param {...string} p */
  const j = (...p) => path.join(HOME, ...p);
  /** @type {Place[]} */
  let list;
  if (PLATFORM === 'darwin') {
    list = [
      { label: WORDS.machine, machine: true, roots: [HOME, '/Applications'], hint: 'Your home folder and Applications, plus what macOS keeps to itself' },
      { label: 'Home', roots: [HOME] },
      { label: 'Downloads', roots: [j('Downloads')] },
      { label: 'Applications', roots: ['/Applications'] },
      { label: 'Library', roots: [j('Library')], hint: 'App data and caches' },
      { label: 'Desktop', roots: [j('Desktop')] },
      { label: 'Documents', roots: [j('Documents')] },
    ];
  } else if (PLATFORM === 'win32') {
    list = [
      { label: WORDS.machine, machine: true, roots: [HOME], hint: 'Your user folder, plus what Windows and your apps keep on the same drive' },
      { label: 'Downloads', roots: [j('Downloads')] },
      { label: 'AppData', roots: [j('AppData')], hint: 'App data, caches and temporary files' },
      { label: 'Desktop', roots: [j('Desktop')] },
      { label: 'Documents', roots: [j('Documents')] },
      { label: 'Videos', roots: [j('Videos')] },
    ];
  } else {
    list = [
      { label: WORDS.machine, machine: true, roots: [HOME], hint: 'Your home folder, plus everything else on the same disk' },
      { label: 'Downloads', roots: [j('Downloads')] },
      { label: 'Caches', roots: [j('.cache')], hint: 'The ~/.cache folder apps rebuild on their own' },
      { label: 'Desktop', roots: [j('Desktop')] },
      { label: 'Documents', roots: [j('Documents')] },
      { label: 'Videos', roots: [j('Videos')] },
    ];
  }
  for (const name of ['Dev', 'Developer', 'Projects', 'Herd', 'Code', 'Sites', 'source', 'repos', 'src']) {
    const p = j(name);
    if (isDir(p) && !list.some(l => l.roots.includes(p))) list.push({ label: name, roots: [p], hint: 'Code projects: node_modules and build files', code: true });
  }
  return list.filter(l => l.roots.every(isDir));
}

/** The disk the home folder is on: { total, free, used }. @returns {Promise<import('./types.js').DiskInfo>} */
export async function diskInfo() {
  const where = PLATFORM === 'darwin' ? '/' : PLATFORM === 'win32' ? path.parse(HOME).root : HOME;
  try {
    const s = await fs.promises.statfs(where);
    const total = s.blocks * s.bsize;
    return { total, free: s.bavail * s.bsize, used: total - s.bavail * s.bsize };
  } catch (e) {
    if (PLATFORM === 'win32') throw e;
    const cols = ((await run('df', ['-k', where])).trim().split('\n').pop() || '').split(/\s+/);
    const total = +cols[1] * 1024, free = +cols[3] * 1024;
    return { total, free, used: total - free };
  }
}

/** Size of a cloud folder without opening its files (`du`), or nothing on Windows, which has no safe way. */
/** @type {((p: string) => Promise<number>) | null} */
export const measure = PLATFORM === 'win32' ? null : async p => {
  const out = await run('du', ['-sk', p], { timeout: 20000 });
  return parseInt(out, 10) * 1024 || 0;
};

/** The Claude Code build the `claude` command runs now, so its version folder is never suggested. */
export function keepPaths() {
  /** @type {Set<string>} */
  const keep = new Set();
  for (const bin of ['.local/bin/claude', '.local/bin/claude.exe']) {
    try { keep.add(fs.realpathSync(path.join(HOME, bin))); } catch { /* not installed this way */ }
  }
  return keep;
}

/** macOS only: when each app was last opened, from Spotlight. Sets node.lastUsed. @param {TreeNode[]} apps */
export async function loadAppDates(apps) {
  if (PLATFORM !== 'darwin' || !apps.length) return false;
  for (let i = 0; i < apps.length; i += 40) {
    const chunk = apps.slice(i, i + 40);
    const out = await run('mdls', ['-raw', '-name', 'kMDItemLastUsedDate', ...chunk.map(a => a.path || '')]);
    parseMdlsDates(out, chunk.length).forEach((t, j) => { chunk[j].lastUsed = t ?? undefined; });
  }
  return true;
}

/* -------------------------------------------------------------- in use */

/**
 * What running apps have open: { list: [{ path, app }], procs? } where procs
 * (macOS, from ps) are running programs' command lines, so a folder a
 * program was started from counts as in use too; { failed: true }
 * when the check could not finish (then nothing is moved), or
 * { unsupported: true } on Windows, where Windows itself refuses to move a
 * file that is open and says which app has it.
 * @returns {Promise<import('./types.js').OpenFiles>}
 */
export function openFiles() {
  if (PLATFORM === 'win32') return Promise.resolve({ unsupported: true });
  if (FLATPAK) return Promise.resolve({ failed: true, reason: 'Obsidian runs as a Flatpak here, so Purge can\'t see which files other apps have open, and moves nothing.' });
  if (PLATFORM === 'linux') return procOpenFiles({ fs, path }).then(list => (list ? { list } : { failed: true }));
  return Promise.all([lsofList(), psList()]).then(([list, procs]) => {
    if (!list) return { failed: true };
    if (!procs) return { failed: true, reason: 'could not list the running programs, so nothing was moved. Try again in a moment.' };
    return { list, procs };
  });
}

/** Running programs and their command lines (macOS): [{ pid, app, line }], or null when ps fails. Read-only. */
function psList() {
  return Promise.all([
    run('ps', ['-axww', '-o', 'pid=,comm='], { timeout: 30000 }),
    run('ps', ['-axww', '-o', 'pid=,args='], { timeout: 30000 }),
  ]).then(([comm, args]) => parsePs(comm, args), () => null);
}

/** lsof's list of open files, or null when it could not finish. @returns {Promise<import('./types.js').OpenFile[] | null>} */
function lsofList() {
  return new Promise(resolve => {
    // lsof exits 1 when a few processes can't be read; that list is still whole.
    // A UTF-8 locale makes it print names like "Café" as text, not \xNN bytes.
    execFile('lsof', ['-nP', '-w', '-Fcn'], { maxBuffer: 512 * 1024 * 1024, timeout: 90000, encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }, (err, stdout) => {
      if (err && (err.killed || err.signal || typeof err.code !== 'number' || err.code > 1 || !stdout)) { resolve(null); return; }
      resolve(parseLsof(String(stdout)));
    });
  });
}

/* --------------------------------------------------------------- trash */

function linuxTrashDir() {
  if (FLATPAK) return path.join(HOME, '.local/share', 'Trash'); // the sandbox's XDG_DATA_HOME is not the desktop's Trash
  return path.join(process.env.XDG_DATA_HOME || path.join(HOME, '.local/share'), 'Trash');
}

/** Find where an item just went in the Linux Trash: { trashPath, info } or null. @param {string} p @param {number} since @returns {Promise<Landing | null>} */
async function locateLinux(p, since) {
  const dir = linuxTrashDir();
  /** @type {string[]} */
  let names;
  const base = path.basename(p);
  try { names = (await fs.promises.readdir(path.join(dir, 'info'))).filter(n => maybeTrashInfoFor(n, base)); } catch { return null; }
  const records = await Promise.all(names.map(async n => {
    try {
      const r = parseTrashInfo(await fs.promises.readFile(path.join(dir, 'info', n), 'utf8'));
      return r && { ...r, name: n.slice(0, -'.trashinfo'.length), file: n };
    } catch { return null; }
  }));
  const hit = pickRecord(records, p, since, same);
  return hit ? { trashPath: path.join(dir, 'files', hit.name), info: path.join(dir, 'info', hit.file) } : null;
}

/** Find where an item just went in the Windows Recycle Bin: { trashPath ($R…), info ($I…) } or null. @param {string} p @param {number} since @returns {Promise<Landing | null>} */
async function locateWindows(p, since) {
  const bin = path.join(path.parse(p).root, '$Recycle.Bin');
  const base = path.basename(p);
  /** @type {string[]} */
  let sids;
  try { sids = await fs.promises.readdir(bin); } catch { return null; }
  /** @type {{ path: string, size: number, deletedAt: number, dir: string, name: string } | null} */
  let best = null;
  for (const sid of sids) {
    const dir = path.join(bin, sid);
    /** @type {string[]} */
    let names;
    try { names = (await fs.promises.readdir(dir)).filter(n => maybeRecycleInfoFor(n, base)); } catch { continue; } // another user's
    const records = await Promise.all(names.map(async n => {
      try { const r = parseRecycleInfo(await fs.promises.readFile(path.join(dir, n))); return r && { ...r, dir, name: n }; } catch { return null; }
    }));
    const hit = pickRecord(records, p, since, same);
    if (hit && (!best || hit.deletedAt > best.deletedAt)) best = hit;
  }
  return best ? { trashPath: path.join(best.dir, '$R' + best.name.slice(2)), info: path.join(best.dir, best.name) } : null;
}

/**
 * Move one item to the Trash or Recycle Bin. Resolves to { trashPath, info }
 * (either may be null when the landing place can't be found) or throws.
 * macOS: Finder, so Put Back works. Windows: the Recycle Bin with Windows'
 * own dialogs on, so Windows asks before deleting anything too big for the
 * Recycle Bin outright, and says when a file is open. Linux: the desktop's
 * Trash through Electron, which never deletes outright.
 * @param {string} p @returns {Promise<Landing>}
 */
export async function trashItem(p) {
  const since = Date.now();
  if (PLATFORM === 'darwin') {
    try {
      const out = await osa([
        'on run argv',
        'tell application "Finder" to set t to (move (POSIX file (item 1 of argv) as alias) to trash)',
        'return POSIX path of (t as alias)',
        'end run',
      ], [p]);
      return { trashPath: out.trim() || null, info: null };
    } catch {
      await shell.trashItem(p);
      return { trashPath: null, info: null };
    }
  }
  if (PLATFORM === 'win32') {
    await powershell([
      'Add-Type -AssemblyName Microsoft.VisualBasic',
      '$p = $env:PURGE_TARGET',
      "if (Test-Path -LiteralPath $p -PathType Container) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'AllDialogs', 'SendToRecycleBin') } else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'AllDialogs', 'SendToRecycleBin') }",
    ].join('; '), { PURGE_TARGET: p }).catch(() => { /* judged by whether it is still there */ });
    if (exists(p)) throw new Error('Windows did not move all of it (cancelled, or a file inside is open). Anything it did move is in the Recycle Bin.');
    return (await locateWindows(p, since)) || { trashPath: null, info: null };
  }
  await shell.trashItem(p);
  return (await locateLinux(p, since)) || { trashPath: null, info: null };
}

/** Is a Trash copy still there? 'unknown' when the system will not say (no access to the Trash). @param {string} p */
export function probeTrash(p) {
  try { fs.lstatSync(p.replace(/[\\/]$/, '')); return 'present'; } catch (e) { return errorCode(e) === 'ENOENT' ? 'missing' : 'unknown'; }
}

/** Move a trashed item back to entry.path. The caller has checked nothing is in the way. @param {HistoryEntry} entry @param {string} from */
export async function restoreItem(entry, from) {
  const dir = path.dirname(entry.path);
  if (!isDir(dir)) await fs.promises.mkdir(dir, { recursive: true });
  try {
    await fs.promises.rename(from, entry.path);
  } catch (err) {
    if (PLATFORM !== 'darwin') throw err;
    // No direct access to ~/.Trash: let Finder move it back, then fix the name.
    const out = await osa([
      'on run argv',
      'tell application "Finder" to set t to (move (POSIX file (item 1 of argv) as alias) to (POSIX file (item 2 of argv) as alias))',
      'return POSIX path of (t as alias)',
      'end run',
    ], [from, dir]);
    const landed = out.trim().replace(/\/$/, '');
    if (landed && landed !== entry.path && !exists(entry.path)) await fs.promises.rename(landed, entry.path);
  }
  // The record beside it (Linux .trashinfo, Windows $I) would otherwise show a ghost in the Trash.
  if (entry.info) await fs.promises.rm(entry.info, { force: true }).catch(() => {});
}

/** Open the Trash or Recycle Bin in the file manager. */
export async function openTrash() {
  if (PLATFORM === 'darwin') return run('open', [path.join(HOME, '.Trash')]);
  if (PLATFORM === 'win32') return run('explorer.exe', ['shell:RecycleBinFolder']).catch(() => {}); // explorer exits 1 even when it opens
  try { await run('gio', ['open', 'trash:///']); } catch {
    const err = await shell.openPath(path.join(linuxTrashDir(), 'files'));
    if (err) throw new Error(err);
  }
}

/** Empty the whole Trash or Recycle Bin, for good. */
export async function emptyTrash() {
  if (PLATFORM === 'darwin') return osa(['tell application "Finder" to empty trash'], [], 600000);
  if (PLATFORM === 'win32') return powershell('Clear-RecycleBin -Force -ErrorAction Stop');
  try { await run('gio', ['trash', '--empty'], { timeout: 600000 }); return; } catch (e) { if (FLATPAK) throw e; /* no gio: do what file managers do */ }
  const dir = linuxTrashDir();
  for (const sub of ['files', 'info']) {
    /** @type {string[]} */
    let names = [];
    try { names = await fs.promises.readdir(path.join(dir, sub)); } catch { continue; }
    for (const n of names) await fs.promises.rm(path.join(dir, sub, n), { recursive: true, force: true });
  }
  await fs.promises.rm(path.join(dir, 'directorysizes'), { force: true });
}

/** Show an item in Finder / File Explorer / the file manager. @param {string} p */
export function reveal(p) { shell.showItemInFolder(p); }

/** macOS only: the Full Disk Access pane, so Purge can see more. */
export function openPrivacySettings() {
  if (PLATFORM === 'darwin') shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles').catch(() => { /* nothing to open */ });
}

/* --------------------------------------------------- 0.2.3: past the scan */

/* Obsidian opened from the Dock gets a short PATH; the tools live in these too. */
const TOOL_PATH = PLATFORM === 'win32' ? process.env.PATH
  : [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin', path.join(HOME, '.cargo', 'bin'), '/usr/bin', '/bin'].filter(Boolean).join(':');

/**
 * Run a tool with an argument list (never a shell string). Resolves to
 * stdout, rejects on any non-zero exit, a missing tool or the timeout. Git
 * takes no optional locks, so asking it never blocks your own git.
 * @param {string} cmd @param {string[]} args @param {number} [timeout] @returns {Promise<string>}
 */
export function runTool(cmd, args, timeout = 20000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, timeout, windowsHide: true, encoding: 'utf8', env: { ...process.env, PATH: TOOL_PATH, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
      if (err) reject(withStderr(err, stderr)); else resolve(String(stdout));
    });
  });
}

/** After a worktree went to the Trash: let its repo forget it. Never --force. @param {string} repo */
export function pruneWorktrees(repo) {
  return runTool('git', ['-C', repo, 'worktree', 'prune'], 30000);
}

/* Shell startup files read for PATH entries into Intel Homebrew; only the matching paths are kept. */
const SHELL_FILES = ['.zshrc', '.zprofile', '.zshenv', '.bash_profile', '.bashrc', '.profile'];

/** Where PATH points into /usr/local/opt or /usr/local/Cellar (macOS): Obsidian's PATH and the shell startup files. */
async function intelPathHints() {
  if (PLATFORM !== 'darwin' || !(exists('/usr/local/Cellar') || exists('/usr/local/Homebrew'))) return [];
  /** @type {Array<{ name: string, text: string }>} */
  const files = [];
  for (const n of SHELL_FILES) {
    try { files.push({ name: `~/${n}`, text: await fs.promises.readFile(path.join(HOME, n), 'utf8') }); } catch { /* none */ }
  }
  return brewPathHints({ envPath: process.env.PATH || '', files });
}

/**
 * Does Obsidian have Full Disk Access (macOS)? ~/Library/Safari can only be
 * listed with it. true, false, or null when that can't be told.
 */
export async function hasFullDiskAccess() {
  if (PLATFORM !== 'darwin') return null;
  try { await fs.promises.readdir(path.join(HOME, 'Library', 'Safari')); return true; } catch (e) {
    const code = errorCode(e);
    return code === 'EPERM' || code === 'EACCES' ? false : null;
  }
}

/** fdaPlaces() with what this Mac says of each: 'absent', 'seen' (readable) or 'hidden' (there, but macOS will not list it). */
export async function blindPlaces() {
  if (PLATFORM !== 'darwin') return [];
  return Promise.all(fdaPlaces(HOME).map(async p => {
    if (!exists(p.path)) return { ...p, state: 'absent' };
    try { await fs.promises.readdir(p.path); return { ...p, state: 'seen' }; } catch { return { ...p, state: 'hidden' }; }
  }));
}

/**
 * What the scan tree can't show (see collectExtras in src/extras.js), with
 * this computer's fs, git, tools and du. Never throws.
 * @param {{ root: TreeNode | null, roots: string[], days: number, vaultPaths?: string[] }} opts
 */
export async function loadExtras({ root, roots, days, vaultPaths = [] }) {
  return collectExtras({
    fs, path, home: HOME, platform: PLATFORM, sep: SEP, arch: os.arch(), root, roots, days,
    run: runTool, measure: measure || null, exists,
    list: p => fs.promises.readdir(p), pathHints: await intelPathHints().catch(() => []),
    canTrash: p => checkTrashable(p, { home: HOME, vaultPath: vaultPaths, platform: PLATFORM }).ok,
  });
}

/** A failed command's error, with what it printed on stderr. @param {unknown} err @param {string | Buffer} stderr */
function withStderr(err, stderr) {
  return Object.assign(err instanceof Error ? err : new Error(String(err)), { stderr: String(stderr) });
}

/** The code of a Node error ('ENOENT', 'EPERM'…), or ''. @param {unknown} e */
function errorCode(e) {
  return typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : '';
}
