/* 0.2.3: the kinds of things Clean Mac Bot cleared by hand, found by the
   scan-tree rules in src/core.js. Every rule runs on macOS, Linux and
   Windows paths where it applies to all three. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GROUPS, groupsFor, findSuggestions, checkTrashable, linkParents, classify, joinPath,
  worktreeContainers, mergeExtras, isTranscriptPath,
} from '../src/core.js';

const GB = 1024 ** 3, MB = 1024 ** 2, DAY = 86400000;
const now = Date.parse('2026-12-14T00:00:00Z');
const HOMES = { darwin: '/Users/me', linux: '/home/me', win32: 'C:\\Users\\Me' };
const NAME = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };
const VAULT = { darwin: '/Users/me/Documents/Vault', linux: '/home/me/Documents/Vault', win32: 'C:\\Users\\Me\\Documents\\Vault' };
const sepOf = pf => (pf === 'win32' ? '\\' : '/');

/** A tree from [{ path, size, isDir?, mtime?, markers?, dirs? }], parent folders made on the way and sized like the scanner sizes them. */
function treeOf(pf, home, files) {
  const sep = sepOf(pf);
  const root = { name: home.split(sep).pop(), path: home, isDir: true, size: 0, kind: 'folder', children: [] };
  for (const f of files) {
    let dir = root;
    root.size += f.size;
    const parts = f.path.slice(home.length + 1).split(sep);
    for (let i = 0; i < parts.length - 1; i++) {
      const p = [home, ...parts.slice(0, i + 1)].join(sep);
      let next = dir.children.find(c => c.path === p);
      if (!next) { next = { name: parts[i], path: p, isDir: true, size: 0, kind: classify(parts[i], true), children: [], ...(f.dirs && f.dirs[parts[i]]) }; dir.children.push(next); }
      dir = next;
      dir.size += f.size;
    }
    const name = parts[parts.length - 1];
    const kid = { name, path: f.path, isDir: !!f.isDir, size: f.size, kind: classify(name, !!f.isDir), mtime: f.mtime, ...(f.isDir ? { children: [] } : {}) };
    if (f.markers) kid.markers = f.markers;
    dir.children.push(kid);
  }
  return linkParents(root);
}
const suggest = (pf, t, opts = {}) => findSuggestions(t, { now, home: HOMES[pf], platform: pf,
  canTrash: n => checkTrashable(n.path, { home: HOMES[pf], vaultPath: VAULT[pf], platform: pf }).ok, ...opts });
const offered = s => Object.values(s).flat().map(n => n.path).sort();

/* ------------------------------------------------------------ labels */

test('every group carries a label: safe, check or keep', () => {
  for (const [k, g] of Object.entries(GROUPS)) {
    assert.ok(['safe', 'check', 'keep'].includes(g.label), k);
    assert.equal(g.safe, g.label === 'safe', `${k}: safe follows the label`);
  }
  for (const k of ['cache', 'deps', 'rustTargets', 'transcripts', 'worktrees']) assert.equal(GROUPS[k].label, 'safe', k);
  for (const k of ['build', 'leftovers', 'vm', 'archive', 'oldDownloads', 'big', 'oldApps', 'tools']) assert.equal(GROUPS[k].label, 'check', k);
  for (const k of ['worktreesKept', 'kept']) assert.equal(GROUPS[k].label, 'keep', k);
  for (const k of ['tools', 'worktreesKept', 'kept']) assert.equal(GROUPS[k].info, true, `${k} is shown, never picked`);
  assert.match(GROUPS.deps.note, /30\+ days/);
});

test('macOS-only groups never appear on Windows or Linux', () => {
  for (const pf of ['linux', 'win32']) {
    assert.equal(groupsFor(pf).includes('tools'), false, pf);
    assert.equal(groupsFor(pf).includes('kept'), false, pf);
    for (const k of ['worktrees', 'worktreesKept', 'transcripts', 'rustTargets', 'deps', 'cache']) assert.ok(groupsFor(pf).includes(k), `${pf} ${k}`);
  }
  assert.ok(groupsFor('darwin').includes('tools'));
  assert.ok(groupsFor('darwin').includes('kept'));
});

/* ------------------------------------------- per platform: caches and builds */

for (const pf of ['darwin', 'linux', 'win32']) {
  const H = HOMES[pf], j = (...p) => joinPath(pf, H, ...p);

  test(`${NAME[pf]}: ~/.cache is offered tool by tool, never whole; uv's installed tools never`, () => {
    const t = treeOf(pf, H, [
      { path: j('.cache', 'uv', 'archive-v0'), isDir: true, size: 3 * GB },
      { path: j('.cache', 'huggingface', 'hub'), isDir: true, size: 2 * GB },
      { path: j('.local', 'share', 'uv', 'tools', 'ruff', 'bin.bin'), size: 2 * GB },
    ]);
    const s = suggest(pf, t);
    assert.deepEqual(s.cache.map(n => n.path).sort(), [j('.cache', 'huggingface'), j('.cache', 'uv')].sort());
    assert.deepEqual(offered(s), [j('.cache', 'huggingface'), j('.cache', 'uv')].sort(), 'nothing from ~/.local/share/uv/tools');
  });

  test(`${NAME[pf]}: npm's download cache is offered, the rest of ~/.npm is not`, () => {
    const t = treeOf(pf, H, [
      { path: j('.npm', '_cacache', 'content-v2'), isDir: true, size: 4 * GB },
      { path: j('.npm', '_npx', 'abc'), isDir: true, size: GB },
      { path: j('.npm-cache', '_cacache'), isDir: true, size: GB },
    ]);
    const s = suggest(pf, t);
    assert.deepEqual(s.cache.map(n => n.path).sort(), [j('.npm', '_cacache'), j('.npm-cache')].sort());
    assert.equal(offered(s).includes(j('.npm')), false);
  });

  test(`${NAME[pf]}: Cargo's downloaded crates and git checkouts are caches; its index and credentials are not`, () => {
    const t = treeOf(pf, H, [
      { path: j('.cargo', 'registry', 'cache', 'index.crates.io-1', 'serde.crate'), size: 2 * GB },
      { path: j('.cargo', 'registry', 'src', 'index.crates.io-1', 'serde', 'lib.rs'), size: 3 * GB },
      { path: j('.cargo', 'registry', 'index', 'index.crates.io-1', 'x'), size: GB },
      { path: j('.cargo', 'git', 'checkouts', 'repo-1', 'x'), size: GB },
      { path: j('.cargo', 'git', 'db', 'repo-1', 'x'), size: GB },
    ]);
    const s = suggest(pf, t);
    assert.deepEqual(s.cache.map(n => n.path).sort(),
      [j('.cargo', 'git', 'checkouts'), j('.cargo', 'registry', 'cache'), j('.cargo', 'registry', 'src')].sort());
    assert.equal(offered(s).includes(j('.cargo')), false);
  });

  test(`${NAME[pf]}: pnpm's package store is a cache; its own Node and bin are not`, () => {
    const base = { darwin: ['Library', 'pnpm'], linux: ['.local', 'share', 'pnpm'], win32: ['AppData', 'Local', 'pnpm'] }[pf];
    const t = treeOf(pf, H, [
      { path: j(...base, 'store', 'v10', 'files'), isDir: true, size: 6 * GB },
      { path: j(...base, 'nodejs', '22.0.0', 'node.bin'), size: 100 * MB },
      { path: j(...base, 'bin', 'pnpm.bin'), size: 100 * MB },
    ]);
    const s = suggest(pf, t);
    assert.deepEqual(s.cache.map(n => n.path), [j(...base, 'store')]);
    assert.deepEqual(offered(s), [j(...base, 'store')]);
  });

  test(`${NAME[pf]}: a Rust target with CACHEDIR.TAG is safe once its project is idle 30+ days`, () => {
    const crate = (name, age, tag = true) => [
      { path: j('Dev', name, 'target'), isDir: true, size: 4 * GB, mtime: now, markers: tag ? ['CACHEDIR.TAG'] : undefined, dirs: { [name]: { markers: ['Cargo.toml'] } } },
      { path: j('Dev', name, 'Cargo.lock'), size: MB, mtime: now - age * DAY },
    ];
    const t = treeOf(pf, H, [...crate('old', 90), ...crate('busy', 2), ...crate('untagged', 90, false)]);
    const s = suggest(pf, t);
    assert.deepEqual(s.rustTargets.map(n => n.path), [j('Dev', 'old', 'target')]);
    assert.deepEqual(s.build.map(n => n.path), [j('Dev', 'untagged', 'target')], 'no tag: the 0.2.1 build rule, Review first');
    assert.equal(offered(s).includes(j('Dev', 'busy', 'target')), false, 'project changed 2 days ago: not offered');
    const lib = treeOf(pf, H, [{ path: j('.rustup', 'x', 'target'), isDir: true, size: 4 * GB, markers: ['CACHEDIR.TAG'] }]);
    assert.deepEqual(offered(suggest(pf, lib)), [], 'a tool\'s own folder in home is not a project');
  });

  test(`${NAME[pf]}: node_modules in ~/Dev, ~/Herd, ~/.t3 and ~/orca projects idle 30+ days are safe`, () => {
    const nm = (...dir) => [
      { path: j(...dir, 'node_modules'), isDir: true, size: GB, mtime: now, dirs: { [dir[dir.length - 1]]: { markers: ['package.json'] } } },
      { path: j(...dir, 'index.js'), size: MB, mtime: now - 60 * DAY },
    ];
    const t = treeOf(pf, H, [...nm('Dev', 'a'), ...nm('Herd', 'b'), ...nm('.t3', 'worktrees', 'repo', 'wt1'), ...nm('orca', 'workspaces', 'repo', 'wt2'), ...nm('.vscode', 'ext')]);
    const s = suggest(pf, t);
    assert.deepEqual(s.deps.map(n => n.path).sort(), [j('Dev', 'a', 'node_modules'), j('Herd', 'b', 'node_modules'),
      j('.t3', 'worktrees', 'repo', 'wt1', 'node_modules'), j('orca', 'workspaces', 'repo', 'wt2', 'node_modules')].sort());
    assert.equal(GROUPS.deps.label, 'safe');
  });

  test(`${NAME[pf]}: Claude Code transcripts may go, their memory and the rest of ~/.claude never`, () => {
    const ctx = { home: H, vaultPath: VAULT[pf], platform: pf };
    const P = (...p) => j('.claude', 'projects', ...p);
    assert.equal(checkTrashable(P('-Users-me-Dev-x', 'a1b2.jsonl'), ctx).ok, true);
    assert.equal(checkTrashable(P('-Users-me-Dev-x', 'a1b2'), ctx).ok, true, 'a session\'s folder of subagents and tool results');
    assert.equal(checkTrashable(P('-Users-me-Dev-x', 'memory'), ctx).ok, false);
    assert.equal(checkTrashable(P('-Users-me-Dev-x', 'memory', 'MEMORY.md'), ctx).ok, false);
    assert.equal(checkTrashable(P('-Users-me-Dev-x'), ctx).ok, false, 'a whole project folder holds its memory');
    assert.equal(checkTrashable(P(), ctx).ok, false);
    assert.equal(checkTrashable(j('.claude', 'settings.json'), ctx).ok, false);
    assert.equal(checkTrashable(j('.claude', 'projects2', 'x', 'y.jsonl'), ctx).ok, false, 'a name that only starts the same');
    assert.equal(isTranscriptPath(P('x', 'y.jsonl'), H, pf), true);
    assert.equal(isTranscriptPath(P('x', 'memory'), H, pf), false);
  });

  test(`${NAME[pf]}: worktree folders are ~/.t3/worktrees and ~/orca/workspaces`, () => {
    assert.deepEqual(worktreeContainers(H, pf), [j('.t3', 'worktrees'), j('orca', 'workspaces')]);
  });
}

/* ------------------------------------------------------------ merging */

test('a finished worktree covers the dependencies inside it; info groups never count', () => {
  const H = '/Users/me';
  const wt = { name: 'wt', path: `${H}/.t3/worktrees/repo/wt`, size: 3 * GB, isDir: true, kind: 'folder' };
  const nm = { name: 'node_modules', path: `${H}/.t3/worktrees/repo/wt/node_modules`, size: GB, isDir: true, kind: 'deps' };
  const other = { name: 'node_modules', path: `${H}/.t3/worktrees/repo/wt2/node_modules`, size: GB, isDir: true, kind: 'deps' };
  const kept = { name: 'wt2', path: `${H}/.t3/worktrees/repo/wt2`, size: 2 * GB, reason: 'Has changes not committed.' };
  const out = mergeExtras({ deps: [nm, other], cache: [] }, { worktrees: [wt], worktreesKept: [kept], tools: [{ name: 'Docker images', path: null, size: 9 * GB }] }, 'darwin');
  assert.deepEqual(out.deps.map(n => n.path), [other.path], 'inside the worktree: the worktree already holds it');
  assert.deepEqual(out.worktrees, [wt]);
  assert.deepEqual(out.worktreesKept, [kept], 'a kept worktree hides nothing');
  assert.equal(out.tools.length, 1);
  assert.deepEqual(mergeExtras({ cache: [wt] }, { worktrees: [wt] }, 'darwin').cache, [], 'the same item is never listed twice');
  assert.deepEqual(mergeExtras({ deps: [{ ...nm, path: nm.path.toUpperCase() }] }, { worktrees: [wt] }, 'darwin').deps, [], 'macOS ignores case');
});

import { inScan } from '../src/core.js';
test('extras only look where the scan looked', () => {
  assert.equal(inScan(['/Users/me'], '/Users/me/.claude/projects', 'darwin'), true);
  assert.equal(inScan(['/Users/me/Downloads'], '/Users/me/.claude/projects', 'darwin'), false);
  assert.equal(inScan(['/Users/me', '/Applications'], '/Users/me', 'darwin'), true);
  assert.equal(inScan(['/Users/me/Dev'], '/Users/me/Development/x', 'darwin'), false, 'a name that only starts the same');
  assert.equal(inScan(['C:\\Users\\Me'], 'c:\\users\\me\\.t3\\worktrees', 'win32'), true);
  assert.equal(inScan(['/home/me'], '/home/ME/.cache', 'linux'), false, 'Linux keeps case');
});
