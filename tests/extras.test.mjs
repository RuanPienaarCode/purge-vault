/* 0.2.3: finders that read the disk or ask a tool (src/extras.js). Git
   worktrees are judged against real temporary repos, never mocked output. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import {
  findWorktreeDirs, claudeWorktreeFolders, worktreeVerdict, findTranscripts, transcriptDays,
  parseDockerSize, parseDockerDf, parseSimDevices, parseSimRuntimes, parseRustupToolchains, toolchainPin, findTools, findKept,
} from '../src/extras.js';
import { linkParents } from '../src/core.js';

const GB = 1024 ** 3, MB = 1024 ** 2, DAY = 86400000;
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'purge-extras-')));
const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, stdio: 'pipe' }).toString();
/** The runner Purge hands worktreeVerdict: git in one folder, rejecting on any non-zero exit. */
const gitIn = dir => args => new Promise((resolve, reject) => execFile('git', ['-C', dir, ...args], { env: ENV }, (e, out) => (e ? reject(e) : resolve(out))));
const write = (p, text = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };

/** A repo with one commit on `main` (or the name given), optionally with a bare remote it pushed to. */
function repo(root, { branch = 'main', remote = false } = {}) {
  const r = path.join(root, 'repo');
  fs.mkdirSync(r);
  sh(r, 'init', '-q', '-b', branch);
  write(path.join(r, 'a.txt'), 'a\n');
  sh(r, 'add', '.'); sh(r, 'commit', '-qm', 'A');
  if (remote) {
    sh(root, 'init', '-q', '--bare', 'remote.git');
    sh(r, 'remote', 'add', 'origin', path.join(root, 'remote.git'));
    sh(r, 'push', '-q', 'origin', branch);
  }
  return r;
}
/** A worktree of r on a new branch with one commit of its own (file f). */
function worktree(r, name, { commit = true, from } = {}) {
  const w = path.join(path.dirname(r), 'wts', name);
  sh(r, 'worktree', 'add', '-q', '-b', name, w, ...(from ? [from] : []));
  if (commit) { write(path.join(w, `${name}.txt`), `${name}\n`); sh(w, 'add', '.'); sh(w, 'commit', '-qm', name); }
  return w;
}

/* --------------------------------------------------------- git worktrees */

test('worktree: clean and pushed to a remote branch is safe', async () => {
  const root = tmp(), r = repo(root, { remote: true });
  const w = worktree(r, 'feat');
  sh(w, 'push', '-q', 'origin', 'feat');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'safe');
  assert.match(v.reason, /remote/);
  assert.equal(v.repo, r, 'its main repo, where git worktree prune runs');
});

test('worktree: clean and an ancestor of main is safe', async () => {
  const root = tmp(), r = repo(root);
  const w = worktree(r, 'feat');
  sh(r, 'merge', '-q', '--ff-only', 'feat');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'safe');
  assert.match(v.reason, /merged into main/);
});

test('worktree: clean and squash-merged (git cherry shows no +) is safe', async () => {
  const root = tmp(), r = repo(root);
  const w = worktree(r, 'feat');
  write(path.join(r, 'other.txt'), 'main moved on\n'); sh(r, 'add', '.'); sh(r, 'commit', '-qm', 'other');
  sh(r, 'merge', '-q', '--squash', 'feat'); sh(r, 'commit', '-qm', 'squash feat');
  assert.doesNotMatch(sh(w, 'cherry', 'main', 'HEAD'), /^\+/m);
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'safe');
  assert.match(v.reason, /squash/);
});

test('worktree: uncommitted changes are kept', async () => {
  const root = tmp(), r = repo(root, { remote: true });
  const w = worktree(r, 'feat', { commit: false });
  write(path.join(w, 'a.txt'), 'changed\n');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'keep');
  assert.match(v.reason, /not committed/);
});

test('worktree: untracked files alone are kept', async () => {
  const root = tmp(), r = repo(root, { remote: true });
  const w = worktree(r, 'feat', { commit: false });
  write(path.join(w, 'notes.md'), 'mine\n');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'keep');
  assert.match(v.reason, /untracked/);
});

test('worktree: a commit neither pushed nor merged is kept', async () => {
  const root = tmp(), r = repo(root, { remote: true });
  const w = worktree(r, 'feat');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'keep');
  assert.match(v.reason, /not on a remote/);
});

test('worktree: a detached HEAD with its own commits is kept', async () => {
  const root = tmp(), r = repo(root);
  const w = worktree(r, 'feat', { commit: false });
  sh(w, 'checkout', '-q', '--detach');
  write(path.join(w, 'd.txt')); sh(w, 'add', '.'); sh(w, 'commit', '-qm', 'detached work');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'keep');
  assert.match(v.reason, /detached/i);
});

test('worktree: when git fails the worktree is kept, with the reason', async () => {
  const root = tmp();
  const w = path.join(root, 'broken');
  write(path.join(w, '.git'), 'gitdir: /nowhere/at/all\n');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'keep');
  assert.match(v.reason, /git could not read it/);
  const thrown = await worktreeVerdict(w, () => Promise.reject(new Error('spawn git ENOENT')), path);
  assert.equal(thrown.label, 'keep', 'no git at all');
});

test('worktree: a main branch called master works; no main at all keeps it', async () => {
  const root = tmp(), r = repo(root, { branch: 'master' });
  const w = worktree(r, 'feat');
  sh(r, 'merge', '-q', '--ff-only', 'feat');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'safe');
  assert.match(v.reason, /merged into master/);

  const root2 = tmp(), r2 = repo(root2, { branch: 'trunk' });
  const w2 = worktree(r2, 'feat');
  const v2 = await worktreeVerdict(w2, gitIn(w2), path);
  assert.equal(v2.label, 'keep');
  assert.match(v2.reason, /no main or master/);
});

test('worktree folders: a .git file one or two levels down marks a worktree; a full clone does not', async () => {
  const root = tmp();
  const t3 = path.join(root, '.t3', 'worktrees'), orca = path.join(root, 'orca', 'workspaces');
  write(path.join(t3, 'repo', 'wt-a', '.git'), 'gitdir: x');
  write(path.join(t3, 'repo', 'wt-b', '.git'), 'gitdir: x');
  write(path.join(orca, 'repo', 'clone', '.git', 'HEAD'), 'ref: refs/heads/main');
  write(path.join(root, 'proj', '.claude', 'worktrees', 'wt-c', '.git'), 'gitdir: x');
  const found = await findWorktreeDirs({ fs, path, containers: [t3, orca, path.join(root, 'proj', '.claude', 'worktrees'), path.join(root, 'missing')] });
  assert.deepEqual(found.sort(), [path.join(root, 'proj', '.claude', 'worktrees', 'wt-c'), path.join(t3, 'repo', 'wt-a'), path.join(t3, 'repo', 'wt-b')].sort());
});

test('a repo\'s .claude/worktrees folder is found in the scan tree', () => {
  const t = linkParents({ name: 'Dev', path: '/u/Dev', isDir: true, size: 0, kind: 'folder', children: [
    { name: 'app', path: '/u/Dev/app', isDir: true, size: 0, kind: 'folder', children: [
      { name: '.claude', path: '/u/Dev/app/.claude', isDir: true, size: 0, kind: 'folder', children: [
        { name: 'worktrees', path: '/u/Dev/app/.claude/worktrees', isDir: true, size: 0, kind: 'folder', children: [] },
      ] },
      { name: 'worktrees', path: '/u/Dev/app/worktrees', isDir: true, size: 0, kind: 'folder', children: [] },
    ] },
  ] });
  assert.deepEqual(claudeWorktreeFolders(t), ['/u/Dev/app/.claude/worktrees']);
});

/* ------------------------------------------------- Claude Code transcripts */

test('transcripts older than the setting go; memory and recent sessions stay', async () => {
  const home = tmp(), now = Date.now();
  const P = path.join(home, '.claude', 'projects', '-Users-me-Dev-x');
  const age = (p, days) => { const t = new Date(now - days * DAY); fs.utimesSync(p, t, t); };
  write(path.join(P, 'old.jsonl'), 'x'.repeat(5000)); age(path.join(P, 'old.jsonl'), 40);
  write(path.join(P, 'new.jsonl')); age(path.join(P, 'new.jsonl'), 2);
  write(path.join(P, 'old', 'subagents', 'a.jsonl'), 'y'.repeat(3000)); age(path.join(P, 'old', 'subagents', 'a.jsonl'), 45); age(path.join(P, 'old', 'subagents'), 45); age(path.join(P, 'old'), 45);
  write(path.join(P, 'mixed', 'a.jsonl')); age(path.join(P, 'mixed', 'a.jsonl'), 1); age(path.join(P, 'mixed'), 60);
  write(path.join(P, 'memory', 'MEMORY.md')); age(path.join(P, 'memory', 'MEMORY.md'), 400); age(path.join(P, 'memory'), 400);
  const items = await findTranscripts({ fs, path, home, now, days: 30 });
  assert.deepEqual(items.map(i => path.relative(P, i.path)).sort(), ['old', 'old.jsonl']);
  assert.ok(items.every(i => i.size > 0));
  assert.equal((await findTranscripts({ fs, path, home, now, days: 50 })).length, 0, 'a longer setting keeps them');
  assert.deepEqual(await findTranscripts({ fs, path, home: path.join(home, 'nobody'), now, days: 30 }), [], 'no Claude Code: nothing');
});

test('the transcript age setting is a whole number of days, 30 by default', () => {
  assert.equal(transcriptDays(undefined), 30);
  assert.equal(transcriptDays('14'), 14);
  assert.equal(transcriptDays(0), 30);
  assert.equal(transcriptDays(-3), 30);
  assert.equal(transcriptDays('abc'), 30);
  assert.equal(transcriptDays(7.6), 8);
});

/* ------------------------------------------------- tools: parse, fail soft */

test('docker sizes and system df', () => {
  assert.equal(parseDockerSize('0B'), 0);
  assert.equal(parseDockerSize('318.8MB'), 318.8e6);
  assert.equal(parseDockerSize('2.328GB (52%)'), 2.328e9);
  assert.equal(parseDockerSize('12kB'), 12000);
  assert.equal(parseDockerSize('nonsense'), 0);
  const df = parseDockerDf([
    '{"Active":"11","Reclaimable":"3.1GB (40%)","Size":"8.049GB","TotalCount":"14","Type":"Images"}',
    '{"Active":"12","Reclaimable":"0B (0%)","Size":"318.8MB","TotalCount":"12","Type":"Containers"}',
    '{"Active":"7","Reclaimable":"2.328GB (52%)","Size":"4.42GB","TotalCount":"18","Type":"Local Volumes"}',
    '{"Active":"0","Reclaimable":"1.5GB","Size":"1.5GB","TotalCount":"40","Type":"Build Cache"}',
  ].join('\n'));
  assert.deepEqual(df.images, { size: 8.049e9, reclaimable: 3.1e9, count: 14 });
  assert.deepEqual(df.volumes, { size: 4.42e9, reclaimable: 2.328e9, count: 18 });
  assert.equal(df.buildCache.reclaimable, 1.5e9);
  assert.equal(parseDockerDf('Cannot connect to the Docker daemon'), null);
});

const SIM_DEVICES = JSON.stringify({ devices: {
  'com.apple.CoreSimulator.SimRuntime.iOS-16-4': [
    { name: 'iPhone 14', udid: 'A1', isAvailable: false, dataPath: '/S/Devices/A1/data', availabilityError: 'runtime profile not found' },
  ],
  'com.apple.CoreSimulator.SimRuntime.iOS-18-0': [
    { name: 'iPhone 16', udid: 'B1', isAvailable: true, dataPath: '/S/Devices/B1/data' },
    { name: 'iPad', udid: 'B2', isAvailable: false, dataPath: '/S/Devices/B2/data' },
  ],
} });
const SIM_RUNTIMES = JSON.stringify({
  'R1': { identifier: 'R1', version: '17.0', platformIdentifier: 'com.apple.platform.iphonesimulator', sizeBytes: 7 * GB, deletable: true, state: 'Ready' },
  'R2': { identifier: 'R2', version: '10.0', platformIdentifier: 'com.apple.platform.watchsimulator', sizeBytes: 3 * GB, deletable: true },
  'R3': { identifier: 'R3', version: '18.0', platformIdentifier: 'com.apple.platform.iphonesimulator', sizeBytes: 8 * GB, deletable: false },
});

test('simulator devices and runtimes', () => {
  const d = parseSimDevices(SIM_DEVICES);
  assert.deepEqual(d.filter(x => !x.available).map(x => x.udid), ['A1', 'B2']);
  const r = parseSimRuntimes(SIM_RUNTIMES);
  assert.deepEqual(r.map(x => [x.name, x.identifier, x.size]), [['iOS 17.0', 'R1', 7 * GB], ['watchOS 10.0', 'R2', 3 * GB]], 'not deletable: not listed');
  assert.deepEqual(parseSimDevices('{}'), []);
  assert.deepEqual(parseSimRuntimes('not json'), []);
});

test('rustup toolchains and the pins in rust-toolchain files', () => {
  assert.deepEqual(parseRustupToolchains('stable-aarch64-apple-darwin (active, default)\n1.75.0-aarch64-apple-darwin\nnightly-2024-01-01-aarch64-apple-darwin\n'),
    [{ name: 'stable-aarch64-apple-darwin', isDefault: true }, { name: '1.75.0-aarch64-apple-darwin', isDefault: false }, { name: 'nightly-2024-01-01-aarch64-apple-darwin', isDefault: false }]);
  assert.equal(toolchainPin('[toolchain]\nchannel = "1.75.0"\ncomponents = ["clippy"]\n'), '1.75.0');
  assert.equal(toolchainPin("[toolchain]\nchannel='nightly-2024-01-01'\n"), 'nightly-2024-01-01');
  assert.equal(toolchainPin('1.80.0\n'), '1.80.0', 'the old one-line file');
  assert.equal(toolchainPin('[toolchain]\nprofile = "minimal"\n'), null);
});

/** A fake tool runner: each command name maps to its stdout, or is missing (ENOENT) like a tool that is not installed. */
function fakeRun(outputs) {
  return (cmd, args) => {
    const key = [cmd, ...args].join(' ');
    const hit = Object.keys(outputs).find(k => key.startsWith(k));
    if (!hit) return Promise.reject(Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' }));
    const v = outputs[hit];
    return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
  };
}
const exists = set => p => set.includes(p);

test('tools: each is listed with its size and command, never run; missing ones are hidden', async () => {
  const home = '/Users/me';
  const run = fakeRun({
    'docker system df': '{"Reclaimable":"3.1GB (40%)","Size":"8GB","TotalCount":"14","Type":"Images"}\n{"Reclaimable":"2GB","Size":"4GB","TotalCount":"3","Type":"Local Volumes"}\n{"Reclaimable":"1.5GB","Size":"1.5GB","TotalCount":"40","Type":"Build Cache"}',
    'xcrun simctl list devices': SIM_DEVICES,
    'xcrun simctl runtime list': SIM_RUNTIMES,
    'rustup toolchain list': 'stable-aarch64-apple-darwin (active, default)\n1.75.0-aarch64-apple-darwin\n1.70.0-aarch64-apple-darwin\n',
  });
  const measure = async p => (p.includes('/Devices/') ? 500 * MB : p.includes('toolchains') ? 1.2 * GB : p.includes('/usr/local/') ? 4 * GB : 0);
  const { tools, kept } = await findTools({ run, measure, exists: exists(['/usr/local/Homebrew', '/usr/local/Cellar']), home, arch: 'arm64', pins: ['1.75.0'] });
  const by = n => tools.find(t => t.name.startsWith(n));
  assert.equal(by('Docker images').size, 3.1e9);
  assert.equal(by('Docker images').command, 'docker system prune -a');
  assert.match(by('Docker images').note, /Docker\.raw/);
  assert.equal(by('Docker build cache').command, 'docker builder prune -a');
  assert.equal(by('2 unavailable simulators').size, 1000 * MB);
  assert.equal(by('2 unavailable simulators').command, 'xcrun simctl delete unavailable');
  assert.equal(by('iOS 17.0 simulator runtime').command, 'xcrun simctl runtime delete R1');
  assert.deepEqual(tools.filter(t => t.name.startsWith('Rust')).map(t => t.command), ['rustup toolchain uninstall 1.70.0-aarch64-apple-darwin'], 'default and pinned toolchains stay');
  const brew = by('Intel Homebrew');
  assert.equal(brew.size, 8 * GB);
  assert.match(brew.note, /\/usr\/local\/var/);
  assert.ok(tools.every(t => t.path == null || typeof t.path === 'string'));
  assert.ok(tools.every(t => typeof t.command === 'string' && t.command.length > 0));
  assert.deepEqual(kept.map(k => k.name), ['Docker volumes']);
  assert.match(kept[0].note, /databases/);

  const none = await findTools({ run: fakeRun({}), measure, exists: () => false, home, arch: 'arm64', pins: [] });
  assert.deepEqual(none, { tools: [], kept: [] }, 'no tools installed: nothing, and no error');
  const broken = await findTools({ run: fakeRun({ 'docker system df': new Error('Cannot connect to the Docker daemon'), 'xcrun simctl list devices': 'garbage', 'rustup toolchain list': new Error('timed out') }), measure, exists: () => false, home, arch: 'x64', pins: [] });
  assert.deepEqual(broken, { tools: [], kept: [] }, 'a tool that fails or times out is hidden');
  const intel = await findTools({ run: fakeRun({}), measure, exists: () => true, home, arch: 'x64', pins: [] });
  assert.equal(intel.tools.length, 0, 'on an Intel Mac /usr/local is the only Homebrew');
});

/* ---------------------------------------------------------------- kept */

test('your data: app data, games, Photos, iPhone backups and Homebrew databases are shown, never offered', async () => {
  const home = '/Users/me', AS = `${home}/Library/Application Support`;
  const t = linkParents({ name: 'me', path: home, isDir: true, size: 0, kind: 'folder', children: [
    { name: 'Application Support', path: AS, isDir: true, size: 0, kind: 'folder', children: [
      { name: 'Steam', path: `${AS}/Steam`, isDir: true, size: 40 * GB, kind: 'folder', children: [] },
      { name: 'Slack', path: `${AS}/Slack`, isDir: true, size: 2 * GB, kind: 'folder', children: [] },
      { name: 'Tiny', path: `${AS}/Tiny`, isDir: true, size: 10 * MB, kind: 'folder', children: [] },
      { name: 'MobileSync', path: `${AS}/MobileSync`, isDir: true, size: 0, kind: 'folder', denied: true, children: [] },
    ] },
    { name: 'Photos Library.photoslibrary', path: `${home}/Pictures/Photos Library.photoslibrary`, isDir: true, size: 30 * GB, kind: 'folder', children: [] },
  ] });
  const denied = Object.assign(new Error('EPERM'), { code: 'EPERM' });
  const fsDenied = { promises: { readdir: async p => { if (p.endsWith('MobileSync/Backup')) throw denied; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); } } };
  const measure = async p => (p === '/usr/local/var' ? 3 * GB : p === '/Users/Shared/Battle.net' ? 20 * GB : 0);
  const kept = await findKept({ fs: fsDenied, path: path.posix, home, root: t, measure, exists: p => ['/usr/local/var', '/Users/Shared/Battle.net'].includes(p) });
  const by = n => kept.find(k => k.name.startsWith(n));
  assert.match(by('Steam').note, /game/i);
  assert.ok(by('Slack'));
  assert.equal(by('Tiny'), undefined, 'small app data is not listed');
  assert.match(by('Battle.net').note, /game/i);
  assert.equal(by('Photos').size, 30 * GB);
  const phone = by('iPhone backups');
  assert.equal(phone.size, null, 'unreadable: no made-up 0 B');
  assert.match(phone.note, /Full Disk Access/);
  assert.match(by('Homebrew databases').note, /databases/i);
  assert.equal(kept.filter(k => k.name.startsWith('MobileSync')).length, 0, 'MobileSync is listed once, as iPhone backups');

  const fsOk = { promises: { readdir: async () => ['abc'] } };
  const readable = await findKept({ fs: fsOk, path: path.posix, home, root: t, measure: async p => (p.endsWith('Backup') ? 64 * GB : 0), exists: () => false });
  assert.equal(readable.find(k => k.name.startsWith('iPhone backups')).size, 64 * GB);
});

/* ------------------------------------------------------------- together */
import { collectExtras } from '../src/extras.js';

test('collectExtras: worktrees in ~/.t3 judged by git, transcripts by age, tools only on a Mac scan of home', async () => {
  const home = tmp();
  const r = path.join(home, 'Dev', 'app');
  fs.mkdirSync(r, { recursive: true });
  sh(r, 'init', '-q', '-b', 'main'); write(path.join(r, 'a.txt')); sh(r, 'add', '.'); sh(r, 'commit', '-qm', 'A');
  const done = path.join(home, '.t3', 'worktrees', 'app', 'done'), busy = path.join(home, '.t3', 'worktrees', 'app', 'busy');
  sh(r, 'worktree', 'add', '-q', '-b', 'done', done); sh(r, 'worktree', 'add', '-q', '-b', 'busy', busy);
  write(path.join(busy, 'wip.txt'));
  const run = (cmd, args) => new Promise((resolve, reject) => {
    if (cmd !== 'git') { reject(new Error(`asked ${cmd}`)); return; }
    execFile(cmd, args, { env: ENV }, (e, out) => (e ? reject(e) : resolve(out)));
  });
  const asked = [];
  const base = { fs, path, run, measure: async () => 123, exists: () => false, home, sep: path.sep, arch: 'arm64', root: null, roots: [home], days: 30 };
  const linux = await collectExtras({ ...base, platform: 'linux' });
  assert.deepEqual(linux.worktrees.map(w => [w.path, w.repo]), [[done, r]]);
  assert.match(linux.worktrees[0].reason, /merged into main/);
  assert.deepEqual(linux.worktreesKept.map(w => w.path), [busy]);
  assert.match(linux.worktreesKept[0].note, /untracked/);
  assert.deepEqual([linux.tools, linux.kept], [[], []], 'tools are macOS only');

  const blocked = await collectExtras({ ...base, platform: 'linux', canTrash: p => p !== done });
  assert.deepEqual(blocked.worktrees, [], 'a worktree Purge would never move is not offered');

  const narrow = await collectExtras({ ...base, platform: 'darwin', roots: [path.join(home, 'Downloads')], run: (cmd, args) => { asked.push(cmd); return run(cmd, args); } });
  assert.deepEqual(narrow, { worktrees: [], worktreesBuildOnly: [], worktreesKept: [], leftovers: [], transcripts: [], tools: [], kept: [] }, 'a Downloads scan looks nowhere else');
  assert.deepEqual(asked, [], 'and asks no tool');
});
