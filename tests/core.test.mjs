import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytes, classify, pruneChildren, linkParents, removeNode, findByPath, topLevelPaths,
  checkTrashable, findSuggestions, parseMdlsDates, ago,
} from '../src/core.js';

const GB = 1024 ** 3, MB = 1024 ** 2;
const ctx = { home: '/Users/me', vaultPath: '/Users/me/Library/Mobile Documents/iCloud~md~obsidian/Documents/Vault' };

test('formatBytes', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(-5), '0 B');
  assert.equal(formatBytes(NaN), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.50 KB');
  assert.equal(formatBytes(20 * GB), '20.0 GB');
  assert.equal(formatBytes(460 * GB), '460 GB');
  assert.equal(formatBytes(2 * 1024 * GB), '2.00 TB');
});

test('classify', () => {
  assert.equal(classify('Xcode.app', true), 'app');
  assert.equal(classify('node_modules', true), 'deps');
  assert.equal(classify('Caches', true), 'cache');
  assert.equal(classify('vm_bundles', true), 'vm');
  assert.equal(classify('Docker.raw', false), 'vm');
  assert.equal(classify('Setup.DMG', false), 'archive');
  assert.equal(classify('clip.mov', false), 'media');
  assert.equal(classify('notes.md', false), 'file');
  assert.equal(classify('Projects', true), 'folder');
  assert.equal(classify('.zshrc', false), 'file'); // dotfile is not an extension
});

test('pruneChildren keeps the biggest and folds the tail', () => {
  const kids = [
    { name: 'a', size: 5 * MB, files: 1 }, { name: 'b', size: 100, files: 1 },
    { name: 'c', size: 9 * MB, files: 1 }, { name: 'd', size: 2 * MB, files: 3 },
  ];
  const out = pruneChildren(kids, { keep: 2, minSize: MB });
  assert.deepEqual(out.slice(0, 2).map(c => c.name), ['c', 'a']);
  assert.equal(out[2].kind, 'rest');
  assert.equal(out[2].size, 2 * MB + 100);
  assert.equal(out[2].files, 4);
  assert.equal(out.reduce((s, c) => s + c.size, 0), kids.reduce((s, c) => s + c.size, 0), 'no bytes lost');
  assert.equal(pruneChildren([{ name: 'x', size: 2 * MB }]).length, 1, 'no rest node when nothing folds');
});

function tree() {
  return linkParents({
    name: 'me', path: '/Users/me', isDir: true, size: 30, files: 3, kind: 'folder', children: [
      { name: 'Dev', path: '/Users/me/Dev', isDir: true, size: 20, files: 2, kind: 'folder', children: [
        { name: 'x.bin', path: '/Users/me/Dev/x.bin', isDir: false, size: 15, files: 1, kind: 'file' },
        { name: 'y.bin', path: '/Users/me/Dev/y.bin', isDir: false, size: 5, files: 1, kind: 'file' },
      ] },
      { name: 'Dev2', path: '/Users/me/Dev2', isDir: false, size: 10, files: 1, kind: 'file' },
    ],
  });
}

test('removeNode subtracts from every ancestor', () => {
  const t = tree();
  const x = findByPath(t, '/Users/me/Dev/x.bin');
  assert.ok(x);
  assert.equal(removeNode(x), true);
  assert.equal(t.size, 15);
  assert.equal(t.children[0].size, 5);
  assert.equal(t.files, 2);
  assert.equal(findByPath(t, '/Users/me/Dev/x.bin'), null);
  assert.equal(removeNode(x), false, 'second removal is a no-op');
});

test('findByPath does not confuse sibling prefixes', () => {
  const t = tree();
  assert.equal(findByPath(t, '/Users/me/Dev2').name, 'Dev2');
  assert.equal(findByPath(t, '/Users/me/Dev').name, 'Dev');
});

test('topLevelPaths drops nested picks', () => {
  assert.deepEqual(topLevelPaths(['/a/b/c', '/a/b', '/a/bc', '/d', '/a/b']), ['/a/b', '/a/bc', '/d']);
});

test('checkTrashable blocks system, home, standard folders, secrets and the vault', () => {
  const no = p => assert.equal(checkTrashable(p, ctx).ok, false, p);
  const yes = p => assert.equal(checkTrashable(p, ctx).ok, true, p);
  no('/'); no('/System/Library'); no('/usr/local/bin'); no('/Library/Caches'); no('/private/tmp/x');
  no('/Applications'); no('/Applications/Xcode.app/Contents'); no('/Applications/Obsidian.app');
  no('/Users/me'); no('/Users/me/Downloads'); no('/Users/me/Library'); no('/Users/me/Library/Caches');
  no('/Users/me/.ssh/id_ed25519'); no('/Users/me/Library/Keychains/login.keychain-db');
  no('/Users/me/Library/Mobile Documents/iCloud~md~obsidian'); // holds the vault
  no('/Users/other/file'); no('relative/path'); no('/Users/me/../other'); no('');
  no('/Users/me/Pictures/Photos Library.photoslibrary');
  yes('/Users/me/Downloads/Xcode.xip'); yes('/Users/me/Dev/app/node_modules'); yes('/Users/me/Library/Caches/Dia');
  yes('/Applications/Xcode.app');
  assert.match(checkTrashable('/Applications/Xcode.app', ctx).warn, /Quit/);
  assert.match(checkTrashable('/Users/me/Library/Application Support/Steam', ctx).warn, /forgets/);
  assert.match(checkTrashable('/Users/me/Library/CloudStorage/OneDrive/x', ctx).warn, /other devices/);
  assert.equal(checkTrashable('/Users/me//Dev/./x', ctx).ok, true, 'normalises doubled slashes');
});

test('findSuggestions groups clean-ups without double counting', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  const old = now - 200 * 86400000;
  const t = linkParents({
    name: 'me', path: '/Users/me', isDir: true, size: 0, kind: 'folder', children: [
      { name: 'Downloads', path: '/Users/me/Downloads', isDir: true, size: 0, kind: 'folder', children: [
        { name: 'old.zip', path: '/Users/me/Downloads/old.zip', isDir: false, size: 300 * MB, kind: 'archive', mtime: old },
        { name: 'new.dmg', path: '/Users/me/Downloads/new.dmg', isDir: false, size: 300 * MB, kind: 'archive', mtime: now },
        { name: 'mid.dmg', path: '/Users/me/Downloads/mid.dmg', isDir: false, size: 300 * MB, kind: 'archive', mtime: now - 40 * 86400000 },
        { name: 'tiny.pdf', path: '/Users/me/Downloads/tiny.pdf', isDir: false, size: MB, kind: 'file', mtime: old },
      ] },
      { name: 'Dev', path: '/Users/me/Dev', isDir: true, size: 0, kind: 'folder', markers: ['package.json'], children: [
        { name: 'node_modules', path: '/Users/me/Dev/node_modules', isDir: true, size: 900 * MB, kind: 'deps', children: [] },
        { name: 'small', path: '/Users/me/Dev/small/node_modules', isDir: true, size: MB, kind: 'deps', children: [] },
        { name: 'Cache', path: '/Users/me/Dev/Cache', isDir: true, size: 2 * GB, kind: 'cache', children: [
          { name: 'huge.bin', path: '/Users/me/Dev/Cache/huge.bin', isDir: false, size: 2 * GB, kind: 'file' },
        ] },
        { name: 'movie.mkv', path: '/Users/me/Dev/movie.mkv', isDir: false, size: 3 * GB, kind: 'media' },
      ] },
      { name: 'r', path: null, size: 5 * GB, kind: 'rest', isDir: false },
    ],
  });
  const s = findSuggestions(t, { now, home: '/Users/me' });
  assert.deepEqual(s.oldDownloads.map(n => n.name), ['old.zip']);
  assert.deepEqual(s.archive.map(n => n.name), ['mid.dmg'], 'archives under 30 days old are left alone');
  assert.deepEqual(s.deps.map(n => n.name), ['node_modules']);
  assert.deepEqual(s.cache.map(n => n.name), ['Cache']);
  assert.deepEqual(s.big.map(n => n.name), ['movie.mkv'], 'huge.bin is inside a suggested cache: not listed twice');
});

test('findSuggestions: old apps only with a last-used date', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  const t = linkParents({ name: 'Applications', path: '/Applications', isDir: true, size: 0, kind: 'folder', children: [
    { name: 'Old.app', path: '/Applications/Old.app', isDir: true, size: GB, kind: 'app', lastUsed: now - 400 * 86400000 },
    { name: 'New.app', path: '/Applications/New.app', isDir: true, size: GB, kind: 'app', lastUsed: now - 86400000 },
    { name: 'Never.app', path: '/Applications/Never.app', isDir: true, size: GB, kind: 'app', lastUsed: null },
  ] });
  assert.deepEqual(findSuggestions(t, { now }).oldApps.map(n => n.name), ['Old.app']);
});

test('parseMdlsDates', () => {
  const out = parseMdlsDates('2026-03-04 10:11:12 +0000\0(null)\0garbage', 4);
  assert.equal(out[0], Date.parse('2026-03-04T10:11:12Z'));
  assert.deepEqual(out.slice(1), [null, null, null]);
});

test('ago', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  assert.equal(ago(0, now), '');
  assert.equal(ago(now - 3 * 86400000, now), '3 days ago');
  assert.equal(ago(now - 300 * 86400000, now), '10 months ago');
  assert.equal(ago(now - 1000 * 86400000, now), '3 years ago');
});


import { projectIdle, parseLsof, inUseBy, inkOn, colorFor } from '../src/core.js';

test('dependencies of a project touched recently are not suggested', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  const mk = (name, srcAge) => ({ name, path: `/Users/me/Dev/${name}`, isDir: true, size: 0, kind: 'folder', markers: ['package.json'], children: [
    { name: 'node_modules', path: `/Users/me/Dev/${name}/node_modules`, isDir: true, size: 500 * MB, kind: 'deps', children: [], mtime: now },
    { name: 'src', path: `/Users/me/Dev/${name}/src`, isDir: true, size: MB, kind: 'folder', children: [], mtime: now - srcAge * 86400000 },
  ] });
  const t = linkParents({ name: 'Dev', path: '/Users/me/Dev', isDir: true, size: 0, kind: 'folder', children: [mk('active', 3), mk('stale', 90)] });
  const s = findSuggestions(t, { now });
  assert.deepEqual(s.deps.map(n => n.path), ['/Users/me/Dev/stale/node_modules']);
  assert.ok(projectIdle(t.children[0].children[0], now) < 4 * 86400000);
});

test('parseLsof and inUseBy', () => {
  const open = parseLsof('p1\ncDocker\nn/Users/me/Library/Containers/com.docker.docker/Data/vms/0/Docker.raw\np2\ncnode\nn/Users/me/Dev/app/node_modules/x.js\nn/dev/null\nnTCP 1.2.3.4\n');
  assert.equal(open.length, 3, "TCP lines are not paths");
  const hits = inUseBy(['/Users/me/Dev/app/node_modules', '/Users/me/Dev/ap', '/Users/me/Library/Containers/com.docker.docker', '/Users/me/Downloads'], open);
  assert.equal(hits.get('/Users/me/Dev/app/node_modules'), 'node');
  assert.equal(hits.get('/Users/me/Library/Containers/com.docker.docker'), 'Docker');
  assert.equal(hits.has('/Users/me/Dev/ap'), false, 'prefix of a name is not inside it');
  assert.equal(hits.has('/Users/me/Downloads'), false);
  assert.equal(inUseBy(['/x'], null).size, 0);
});

test('inkOn picks readable text', () => {
  assert.equal(inkOn('#ffffff'), '#10202b');
  assert.equal(inkOn('#000000'), '#ffffff');
  assert.equal(inkOn(colorFor('folder', false)), '#ffffff');
  assert.equal(inkOn(colorFor('deps', true)), '#10202b');
});

test('findSuggestions looks inside a virtual root with no path', () => {
  const t = linkParents({ name: 'This Mac', path: null, isDir: true, size: 0, kind: 'folder', children: [
    { name: 'me', path: '/Users/me', isDir: true, size: 0, kind: 'folder', children: [
      { name: 'Caches', path: '/Users/me/Caches', isDir: true, size: GB, kind: 'cache', children: [] },
    ] },
    { name: 'macOS', path: null, isDir: false, size: 9 * GB, kind: 'unscanned' },
  ] });
  assert.deepEqual(findSuggestions(t, {}).cache.map(n => n.name), ['Caches']);
});

import { isGlobalInstall } from '../src/core.js';
test('global npm installs are never project dependencies', () => {
  assert.equal(isGlobalInstall('/Users/me/Library/Application Support/Herd/config/nvm/versions/node/v24/lib/node_modules'), true);
  assert.equal(isGlobalInstall('/opt/homebrew/lib/node_modules'), true);
  assert.equal(isGlobalInstall('/Users/me/.nvm/versions/node/v20/lib/node_modules/x/node_modules'), true);
  assert.equal(isGlobalInstall('/Users/me/Dev/app/node_modules'), false);
  assert.equal(isGlobalInstall('/Users/me/Dev/lib/app/node_modules'), false);
});

import { isProjectFolder, rebuildHint, liveHistory, storableHistory, sameItem, ownHistory, trashHalt, trashStep, cloudSkips } from '../src/core.js';

test('checkTrashable: inside the vault, any case, more secrets, Obsidian anywhere, iCloud Drive root', () => {
  const v = ctx.vaultPath;
  const no = (p, c = ctx) => assert.equal(checkTrashable(p, c).ok, false, p);
  no(`${v}/Attachments`); no(`${v}/.obsidian`); no(`${v}/big.mov`);
  assert.match(checkTrashable(`${v}/x`, ctx).reason, /Inside your Obsidian vault/);
  no('/Users/me/Notes/a', { home: '/Users/me', vaultPath: ['/Users/me/Link', '/Users/me/Notes'] }); // real path of a linked vault
  no('/users/ME/library/caches'); no('/Users/me/LIBRARY'); no('/Users/me/.SSH/id');
  for (const s of ['.kube/config', '.docker/config.json', '.npmrc', '.netrc', '.claude/settings.json', '.config/yarn/global/node_modules',
    'Library/Safari/History.db', 'Library/Calendars/x', 'Library/Application Support/AddressBook/x', 'Library/Application Support/MobileSync/Backup',
    'Library/Group Containers/2BUA8C4S2C.com.1password/x', '.cargo/credentials.toml']) no(`/Users/me/${s}`);
  no('/Users/me/Applications/Obsidian.app'); no('/Applications/obsidian.app');
  no('/Users/me/Library/Mobile Documents/com~apple~CloudDocs');
  assert.equal(checkTrashable('/Users/me/Library/Mobile Documents/com~apple~CloudDocs/old.zip', ctx).ok, true);
  assert.equal(checkTrashable('/Users/me/.cargo/build/proj', ctx).ok, true);
});

test('classify: camera raw and disk images are not VMs', () => {
  assert.equal(classify('IMG_1.raw', false), 'media');
  assert.equal(classify('dump.img', false), 'file');
  assert.equal(classify('Backup.sparsebundle', true), 'folder');
  assert.equal(classify('ubuntu.qcow2', false), 'vm');
  assert.equal(classify('target', true), 'build');
});

function proj(parentPath, markers, kids) {
  return linkParents({ name: parentPath.split('/').pop(), path: parentPath, isDir: true, size: 0, kind: 'folder', markers, children: kids });
}

test('dependencies must belong to one of your projects, not an app or tool', () => {
  const nm = (dir, markers = ['package.json']) => proj(dir, markers, [{ name: 'node_modules', path: `${dir}/node_modules`, isDir: true, size: GB, kind: 'deps' }]).children[0];
  const home = '/Users/me';
  assert.equal(isProjectFolder(nm('/Users/me/Dev/app'), home), true);
  assert.equal(isProjectFolder(nm('/Users/me/Dev/app', null), home), false, 'no package.json beside it');
  assert.equal(isProjectFolder(nm('/Users/me/Dev/app', ['Cargo.toml']), home), false, 'wrong manifest');
  for (const d of ['/Users/me/Library/Application Support/Zed/languages/vtsls', '/Users/me/.vscode/extensions/x', '/Users/me/Dev/x/extensions/y',
    '/Users/me/.local/share/opencode/bin', '/Users/me/.config/yarn/global', '/Users/me/.bun/install/global', '/Users/me/.claude/plugins/p',
    '/Users/me/Library/Application Support/Local/addons/a']) {
    assert.equal(isProjectFolder(nm(d), home), false, d);
  }
  const dd = proj('/Users/me/Library/Developer/Xcode', null, [{ name: 'DerivedData', path: '/Users/me/Library/Developer/Xcode/DerivedData', isDir: true, size: GB, kind: 'deps' }]);
  assert.equal(isProjectFolder(dd.children[0], home), true, 'Xcode DerivedData');
});

test('build output: project build folders and the shared Cargo target folder', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  const t = linkParents({ name: 'me', path: '/Users/me', isDir: true, size: 0, kind: 'folder', children: [
    { name: 'rs', path: '/Users/me/Dev/rs', isDir: true, size: 0, kind: 'folder', markers: ['Cargo.toml'], children: [
      { name: 'target', path: '/Users/me/Dev/rs/target', isDir: true, size: 2 * GB, kind: 'build', mtime: now, children: [] },
    ] },
    { name: 'electron', path: '/Users/me/Dev/electron', isDir: true, size: 0, kind: 'folder', markers: ['package.json'], children: [
      { name: 'build', path: '/Users/me/Dev/electron/build', isDir: true, size: GB, kind: 'build', children: [] },
      { name: 'dist', path: '/Users/me/Dev/electron/dist', isDir: true, size: GB, kind: 'build', children: [] },
    ] },
    { name: 'docs', path: '/Users/me/Documents/target', isDir: true, size: GB, kind: 'build', children: [] },
    { name: 'build', path: '/Users/me/.cargo/build', isDir: true, size: 0, kind: 'build', children: [
      { name: 'laravel-rust', path: '/Users/me/.cargo/build/laravel-rust', isDir: true, size: 37 * GB, kind: 'folder', mtime: now, children: [] },
    ] },
  ] });
  const s = findSuggestions(t, { now, home: '/Users/me' });
  assert.deepEqual(s.build.map(n => n.path), ['/Users/me/.cargo/build/laravel-rust', '/Users/me/Dev/rs/target', '/Users/me/Dev/electron/dist'],
    'electron build/ holds icons (no Gradle file), Documents/target is not a project');
  assert.equal(rebuildHint(s.build[0], '/Users/me'), 'cargo build');
  assert.equal(rebuildHint(s.build[1]), 'cargo build');
  assert.equal(rebuildHint(s.build[2]), 'npm run build');
});

test('developer leftovers: old Claude Code versions, idle editor workspaces, big logs', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  const d = n => now - n * 86400000;
  const V = '/Users/me/.local/share/claude/versions', W = '/Users/me/Library/Application Support/Code/User/workspaceStorage', L = '/Users/me/Library/Logs';
  const t = linkParents({ name: 'This Mac', path: null, isDir: true, size: 0, kind: 'folder', children: [
    { name: 'versions', path: V, isDir: true, size: 0, kind: 'folder', children: [
      { name: '2.1.1', path: `${V}/2.1.1`, isDir: false, size: 300 * MB, kind: 'file', mtime: d(9) },
      { name: '2.1.2', path: `${V}/2.1.2`, isDir: false, size: 300 * MB, kind: 'file', mtime: d(5) },
      { name: '2.1.3', path: `${V}/2.1.3`, isDir: false, size: 300 * MB, kind: 'file', mtime: d(1) },
    ] },
    { name: 'workspaceStorage', path: W, isDir: true, size: 0, kind: 'folder', children: [
      { name: 'aaa', path: `${W}/aaa`, isDir: true, size: 200 * MB, kind: 'folder', mtime: d(90), children: [] },
      { name: 'bbb', path: `${W}/bbb`, isDir: true, size: 200 * MB, kind: 'folder', mtime: d(2), children: [] },
    ] },
    { name: 'Logs', path: L, isDir: true, size: 0, kind: 'folder', children: [
      { name: 'OneDrive', path: `${L}/OneDrive`, isDir: true, size: 400 * MB, kind: 'folder', children: [] },
      { name: 'tiny', path: `${L}/tiny`, isDir: true, size: MB, kind: 'folder', children: [] },
    ] },
  ] });
  const s = findSuggestions(t, { now, home: '/Users/me', keep: new Set([`${V}/2.1.2`]) });
  assert.deepEqual(s.leftovers.map(n => n.name).sort(), ['2.1.1', 'OneDrive', 'aaa'],
    'newest version and the one in use stay; recent workspace stays; tiny log stays');
});

test('history: emptied Trash drops entries, unknown access keeps them, transient fields are not saved', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  const h = [
    { path: '/a', trashPath: '/T/a', at: now }, { path: '/b', trashPath: '/T/b', at: now },
    { path: '/c', trashPath: '/T/c', at: now }, { path: '/d', trashPath: null, at: now - 40 * 86400000 },
    { path: '/e', trashPath: null, at: now - 86400000, busy: true, error: 'x' },
  ];
  const probe = p => ({ '/T/a': 'present', '/T/b': 'missing', '/T/c': 'unknown' })[p];
  assert.deepEqual(liveHistory(h, probe, now).map(e => e.path), ['/a', '/c', '/e']);
  assert.deepEqual(storableHistory([h[4]]), [{ path: '/e', trashPath: null, at: h[4].at }]);
  assert.equal(sameItem({ ino: 5, dev: 1 }, { ino: 5, dev: 1 }), true);
  assert.equal(sameItem({ ino: 5, dev: 1 }, { ino: 6, dev: 1 }), false, 'a different item took the name');
  assert.equal(sameItem({}, { ino: 6, dev: 1 }), true, 'old entries without an identity');
  assert.equal(sameItem({ ino: 5, dev: 1 }, null), false);
});

test('a protected folder is looked inside, not offered', () => {
  const t = linkParents({ name: 'Library', path: '/Users/me/Library', isDir: true, size: 0, kind: 'folder', children: [
    { name: 'Caches', path: '/Users/me/Library/Caches', isDir: true, size: 3 * GB, kind: 'cache', children: [
      { name: 'com.x', path: '/Users/me/Library/Caches/com.x', isDir: true, size: 2 * GB, kind: 'folder', children: [] },
      { name: 'Homebrew', path: '/Users/me/Library/Caches/Homebrew', isDir: true, size: GB, kind: 'folder', children: [
        { name: 'cache', path: '/Users/me/Library/Caches/Homebrew/cache', isDir: true, size: GB, kind: 'cache', children: [] },
      ] },
    ] },
  ] });
  const canTrash = n => checkTrashable(n.path, ctx).ok;
  assert.deepEqual(findSuggestions(t, { home: '/Users/me', canTrash }).cache.map(n => n.path), ['/Users/me/Library/Caches/com.x', '/Users/me/Library/Caches/Homebrew'],
    'everything directly in ~/Library/Caches is a cache');
  assert.equal(checkTrashable('/Users/me/Library/Application Support/FileProvider/x/db', ctx).ok, false);
});

test('history synced from another computer is neither shown nor dropped here', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  const h = [
    { path: '/a', trashPath: '/T/a', at: now, device: 'here' },
    { path: '/b', trashPath: '/T/b', at: now, device: 'there' },
    { path: '/c', trashPath: '/T/c', at: now },
  ];
  const probe = () => 'missing';
  assert.deepEqual(liveHistory(h, probe, now, 'here').map(e => e.path), ['/b'], 'only this computer\'s entries are checked');
  assert.deepEqual(ownHistory(h, 'here').map(e => e.path), ['/a', '/c'], 'old entries without a computer count as this one\'s');
  assert.deepEqual(ownHistory(h, null).map(e => e.path), ['/a', '/b', '/c'], 'no id here: show everything, as before');
});

test('a Trash run moves nothing when the open-files check fails', () => {
  assert.match(trashHalt({ failed: true }), /nothing was moved/);
  assert.equal(trashHalt({ failed: true, reason: 'Flatpak' }), 'Flatpak');
  assert.match(trashHalt(undefined), /nothing was moved/);
  assert.equal(trashHalt({ list: [] }), null);
  assert.equal(trashHalt({ unsupported: true }), null, 'Windows: Windows itself refuses open files');
});

test('each item is checked right before it moves', () => {
  const dir = { isSymbolicLink: () => false, ino: 7 };
  const link = { isSymbolicLink: () => true };
  const ok = () => ({ ok: true });
  const stat = p => ({ '/x': dir, '/link': link })[p] || null;
  const n = p => ({ path: p });
  assert.deepEqual(trashStep(n('/x'), { check: ok, busy: new Map(), stat }), { st: dir });
  assert.deepEqual(trashStep(n('/x'), { check: () => ({ ok: false, reason: 'Inside your Obsidian vault.' }), busy: new Map(), stat }),
    { error: 'Inside your Obsidian vault.', why: 'locked' }, 'the safety check comes first');
  assert.deepEqual(trashStep(n('/x'), { check: ok, busy: new Map([['/x', 'Code']]), stat }), { error: 'in use by Code', why: 'busy' });
  assert.equal(trashStep(n('/gone'), { check: ok, busy: new Map(), stat }).why, 'gone');
  assert.equal(trashStep(n('/link'), { check: ok, busy: new Map(), stat }).why, 'link', 'swapped for a link since the scan');
  assert.deepEqual(trashStep(n('/x'), { check: ok, busy: undefined, stat }), { st: dir }, 'no in-use list (Windows)');
});

test('a scan root inside a cloud folder is measured, not walked', () => {
  const clouds = ['/Users/me/Library/Mobile Documents', '/Users/me/Library/CloudStorage'];
  const inside = '/Users/me/Library/Mobile Documents/com~apple~CloudDocs';
  assert.deepEqual([...cloudSkips([inside], clouds, 'darwin')].sort(), [...clouds, inside].sort());
  assert.deepEqual([...cloudSkips(['/Users/me/Downloads'], clouds, 'darwin')].sort(), [...clouds].sort());
  assert.equal(cloudSkips(['/users/ME/library/cloudstorage/Dropbox'], clouds, 'darwin').has('/users/ME/library/cloudstorage/Dropbox'), true, 'case does not matter on macOS');
  assert.equal(cloudSkips(['C:\\Users\\me\\OneDrive\\Pictures'], ['C:\\Users\\me\\OneDrive'], 'win32').size, 2);
  assert.equal(cloudSkips(['/Users/me/Library/Mobile Documents Backup'], clouds, 'darwin').size, 2, 'a name that only starts the same is not inside');
});

import { GROUPS } from '../src/core.js';

test('build output of a project touched recently is not suggested', () => {
  const now = Date.parse('2026-12-14T00:00:00Z');
  const mk = (name, srcAge) => ({ name, path: `/Users/me/Dev/${name}`, isDir: true, size: 0, kind: 'folder', markers: ['composer.json'], children: [
    { name: 'vendor', path: `/Users/me/Dev/${name}/vendor`, isDir: true, size: 500 * MB, kind: 'build', mtime: now, children: [] },
    { name: 'app', path: `/Users/me/Dev/${name}/app`, isDir: true, size: MB, kind: 'folder', children: [], mtime: now - srcAge * 86400000 },
  ] });
  const t = linkParents({ name: 'Dev', path: '/Users/me/Dev', isDir: true, size: 0, kind: 'folder', children: [mk('active', 3), mk('stale', 90)] });
  assert.deepEqual(findSuggestions(t, { now, home: '/Users/me' }).build.map(n => n.path), ['/Users/me/Dev/stale/vendor']);
  assert.match(GROUPS.build.note, /30\+ days/);
});

test('large files: no live databases, nothing in a dot-folder in home', () => {
  const f = (p, size = 2 * GB) => ({ name: p.split('/').pop(), path: p, isDir: false, size, kind: 'file' });
  const t = linkParents({ name: 'me', path: '/Users/me', isDir: true, size: 0, kind: 'folder', children: [
    { name: '.t3', path: '/Users/me/.t3', isDir: true, size: 0, kind: 'folder', children: [f('/Users/me/.t3/userdata/statev2.sqlite'), f('/Users/me/.t3/dump.bin')] },
    { name: 'Dev', path: '/Users/me/Dev', isDir: true, size: 0, kind: 'folder', children: [
      f('/Users/me/Dev/store.sqlite'), f('/Users/me/Dev/store.sqlite-wal'), f('/Users/me/Dev/a.sqlite3'), f('/Users/me/Dev/b.DB'),
      f('/Users/me/Dev/c.db-shm'), f('/Users/me/Dev/disk.bin'),
      { name: '.hidden', path: '/Users/me/Dev/.hidden', isDir: true, size: 0, kind: 'folder', children: [f('/Users/me/Dev/.hidden/x.bin')] },
    ] },
  ] });
  assert.deepEqual(findSuggestions(t, { home: '/Users/me' }).big.map(n => n.path).sort(), ['/Users/me/Dev/.hidden/x.bin', '/Users/me/Dev/disk.bin'],
    'a dot-folder deeper down is fine; only one directly in home is an app\'s own store');
});

test('an Android emulator is offered whole, never in pieces', () => {
  assert.equal(classify('Pixel_8.avd', true), 'vm');
  const A = '/Users/me/.android/avd';
  const t = linkParents({ name: 'avd', path: A, isDir: true, size: 0, kind: 'folder', children: [
    { name: 'Pixel_8.avd', path: `${A}/Pixel_8.avd`, isDir: true, size: 12 * GB, kind: 'vm', children: [
      { name: 'userdata-qemu.img.qcow2', path: `${A}/Pixel_8.avd/userdata-qemu.img.qcow2`, isDir: false, size: 6 * GB, kind: 'vm' },
      { name: 'snapshots', path: `${A}/Pixel_8.avd/snapshots`, isDir: true, size: 4 * GB, kind: 'folder', children: [
        { name: 'ram.bin', path: `${A}/Pixel_8.avd/snapshots/default_boot/ram.bin`, isDir: false, size: 4 * GB, kind: 'file' },
      ] },
    ] },
    { name: 'Old.avd', path: `${A}/Old.avd`, isDir: true, size: 3 * GB, kind: 'vm', children: [
      { name: 'encryptionkey.img.qcow2', path: `${A}/Old.avd/encryptionkey.img.qcow2`, isDir: false, size: 3 * GB, kind: 'vm' },
    ] },
  ] });
  const s = findSuggestions(t, { home: '/Users/me' });
  assert.deepEqual(s.vm.map(n => n.name), ['Pixel_8.avd', 'Old.avd']);
  const blocked = findSuggestions(t, { home: '/Users/me', canTrash: n => !n.path.endsWith('.avd') });
  assert.deepEqual(Object.values(blocked).flat(), [], 'a blocked emulator is not offered piece by piece instead');
  assert.match(GROUPS.vm.note, /emulator/i);
  assert.match(GROUPS.vm.note, /wipes/);
});

test('safe-to-clear caches leave out offline web data and reinstall-only downloads', () => {
  assert.equal(classify('Service Worker', true), 'folder');
  const H = '/Users/me';
  const t = linkParents({ name: 'me', path: H, isDir: true, size: 0, kind: 'folder', children: [
    { name: 'Service Worker', path: `${H}/Library/Application Support/Arc/Default/Service Worker`, isDir: true, size: GB, kind: 'folder', children: [] },
    { name: 'cache', path: `${H}/.codex/plugins/cache`, isDir: true, size: GB, kind: 'cache', children: [] },
    { name: 'Caches', path: `${H}/Library/Caches`, isDir: true, size: 0, kind: 'cache', children: [
      { name: 'ms-playwright', path: `${H}/Library/Caches/ms-playwright`, isDir: true, size: 2 * GB, kind: 'folder', children: [
        { name: 'chromium-1200', path: `${H}/Library/Caches/ms-playwright/chromium-1200`, isDir: true, size: 2 * GB, kind: 'folder', children: [] },
      ] },
      { name: 'com.x', path: `${H}/Library/Caches/com.x`, isDir: true, size: GB, kind: 'folder', children: [] },
    ] },
  ] });
  const canTrash = n => checkTrashable(n.path, ctx).ok;
  const s = findSuggestions(t, { home: H, canTrash });
  assert.deepEqual(s.cache.map(n => n.path), [`${H}/Library/Caches/com.x`]);
  assert.deepEqual(Object.values(s).flat().map(n => n.path), [`${H}/Library/Caches/com.x`], 'not offered in any other group either');
  assert.match(checkTrashable(`${H}/Library/Application Support/Arc/Default/Service Worker`, ctx).warn, /forgets/, 'app data, not a cache');
});

test('the VM note does not promise Docker volumes come back', () => {
  assert.doesNotMatch(GROUPS.vm.note, /downloads what it needs again/);
  assert.match(GROUPS.vm.note, /Docker/);
  assert.match(GROUPS.vm.note, /volumes/);
});
