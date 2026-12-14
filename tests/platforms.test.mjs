import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canon, joinPath, isUnder, checkTrashable, findSuggestions, groupsFor, linkParents, topLevelPaths,
  isProjectFolder, isGlobalInstall, rebuildHint, classify,
} from '../src/core.js';

const GB = 1024 ** 3, MB = 1024 ** 2;
const DAY = 86400000;
const now = Date.parse('2026-12-03T00:00:00Z');

test('canon: one comparable form per platform', () => {
  assert.equal(canon('C:\\Users\\Me\\AppData', 'win32'), 'c:/users/me/appdata');
  assert.equal(canon('c:/Users//Me/./x/', 'win32'), 'c:/users/me/x');
  assert.equal(canon('C:\\', 'win32'), 'c:/');
  assert.equal(canon('\\\\server\\share\\Docs', 'win32'), '//server/share/docs');
  assert.equal(canon('\\\\?\\C:\\x', 'win32'), null, 'device paths are refused');
  assert.equal(canon('Users\\me', 'win32'), null);
  assert.equal(canon('C:\\Users\\me\\..\\other', 'win32'), null);
  assert.equal(canon('/home/Me/Dev', 'linux'), '/home/Me/Dev', 'Linux keeps case');
  assert.equal(canon('/Users/Me/Dev', 'darwin'), '/users/me/dev');
  assert.equal(canon('/', 'linux'), '/');
});

test('joinPath and isUnder use the platform separator', () => {
  assert.equal(joinPath('win32', 'C:\\Users\\me', 'AppData', 'Local'), 'C:\\Users\\me\\AppData\\Local');
  assert.equal(joinPath('linux', '/home/me/', '.cache'), '/home/me/.cache');
  assert.equal(isUnder('C:\\a\\b', 'C:\\a', '\\'), true);
  assert.equal(isUnder('C:\\ab', 'C:\\a', '\\'), false);
  assert.deepEqual(topLevelPaths(['C:\\a\\b', 'C:\\a', 'C:\\ab'], '\\'), ['C:\\a', 'C:\\ab']);
});

/* ------------------------------------------------------------- Windows */

const win = { home: 'C:\\Users\\Me', vaultPath: 'C:\\Users\\Me\\Documents\\Vault', platform: 'win32' };
const winOk = p => checkTrashable(p, win);

test('Windows: system, apps, standard folders, secrets and the vault are protected', () => {
  const no = p => assert.equal(winOk(p).ok, false, p);
  const yes = p => assert.equal(winOk(p).ok, true, p);
  no('C:\\'); no('C:\\Windows\\Temp'); no('C:\\Program Files\\App'); no('C:\\ProgramData\\x'); no('D:\\Games');
  no('C:\\Users\\Other\\x'); no('C:\\Users\\Me'); no('c:\\users\\me\\downloads'); no('C:\\Users\\Me\\AppData\\Local');
  no('C:\\Users\\Me\\AppData\\Local\\Temp'); no('C:\\Users\\Me\\NTUSER.DAT'); no('C:\\Users\\Me\\ntuser.dat.LOG1');
  no('C:\\Users\\Me\\.ssh\\id_ed25519'); no('C:\\Users\\Me\\AppData\\Roaming\\Microsoft\\Credentials\\x');
  no('C:\\Users\\Me\\AppData\\Local\\Microsoft\\Credentials\\x'); no('C:\\Users\\Me\\AppData\\Local\\Microsoft\\Windows\\Explorer');
  no('C:\\Users\\Me\\AppData\\Local\\Programs\\Microsoft VS Code'); no('C:\\Users\\Me\\AppData\\Roaming\\obsidian');
  no('C:\\Users\\Me\\Documents\\Vault\\big.mov'); no('C:\\Users\\Me\\Documents');
  assert.match(winOk('C:\\Users\\Me\\Documents\\Vault\\x').reason, /Inside your Obsidian vault/);
  assert.match(winOk('C:\\Program Files\\App').reason, /Windows Settings/);
  yes('C:\\Users\\Me\\Downloads\\setup.msi'); yes('C:\\Users\\Me\\source\\app\\node_modules');
  yes('C:\\Users\\Me\\AppData\\Local\\Microsoft\\Windows\\INetCache\\IE'); // caches inside a protected folder may go
  yes('C:\\Users\\Me\\AppData\\Local\\Temp\\old-setup');
  assert.match(winOk('C:\\Users\\Me\\AppData\\Local\\Temp\\old-setup').warn, /close your apps/);
  assert.match(winOk('C:\\Users\\Me\\AppData\\Roaming\\Slack').warn, /forgets/);
  assert.equal(winOk('C:\\Users\\Me\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache').warn, undefined, 'a cache carries no app-data warning');
  assert.match(winOk('C:\\Users\\Me\\OneDrive\\old.zip').warn, /other devices/);
});

test('Windows: suggestions find temp files, editor workspaces, Docker disks and installers', () => {
  const H = 'C:\\Users\\Me', T = `${H}\\AppData\\Local\\Temp`, W = `${H}\\AppData\\Roaming\\Code\\User\\workspaceStorage`;
  const t = linkParents({ name: 'This PC', path: null, isDir: true, size: 0, kind: 'folder', children: [
    { name: 'Temp', path: T, isDir: true, size: 0, kind: 'folder', children: [
      { name: 'old', path: `${T}\\old`, isDir: true, size: 300 * MB, kind: 'folder', mtime: now - 20 * DAY, children: [] },
      { name: 'fresh', path: `${T}\\fresh`, isDir: true, size: 300 * MB, kind: 'folder', mtime: now - DAY, children: [] },
    ] },
    { name: 'workspaceStorage', path: W, isDir: true, size: 0, kind: 'folder', children: [
      { name: 'abc', path: `${W}\\abc`, isDir: true, size: 200 * MB, kind: 'folder', mtime: now - 90 * DAY, children: [] },
    ] },
    { name: 'ext4.vhdx', path: `${H}\\AppData\\Local\\Docker\\wsl\\disk\\ext4.vhdx`, isDir: false, size: 20 * GB, kind: classify('ext4.vhdx', false) },
    { name: 'Downloads', path: `${H}\\Downloads`, isDir: true, size: 0, kind: 'folder', children: [
      { name: 'tool.msi', path: `${H}\\Downloads\\tool.msi`, isDir: false, size: 200 * MB, kind: classify('tool.msi', false), mtime: now - 40 * DAY },
    ] },
    { name: 'npm', path: `${H}\\AppData\\Roaming\\npm`, isDir: true, size: 0, kind: 'folder', markers: ['package.json'], children: [
      { name: 'node_modules', path: `${H}\\AppData\\Roaming\\npm\\node_modules`, isDir: true, size: GB, kind: 'deps', children: [] },
    ] },
  ] });
  const canTrash = n => checkTrashable(n.path, win).ok;
  const s = findSuggestions(t, { now, home: H, platform: 'win32', canTrash });
  assert.deepEqual(s.cache.map(n => n.name), ['old'], 'temp files a week old or more');
  assert.deepEqual(s.leftovers.map(n => n.name), ['abc']);
  assert.deepEqual(s.vm.map(n => n.name), ['ext4.vhdx']);
  assert.deepEqual(s.archive.map(n => n.name), ['tool.msi']);
  assert.deepEqual(s.deps, [], 'global npm folder is not a project');
  assert.equal('oldApps' in s, false, 'no last-opened dates on Windows');
  assert.deepEqual(groupsFor('win32').includes('oldApps'), false);
  assert.equal(isGlobalInstall(`${H}\\AppData\\Roaming\\npm\\node_modules`), true);
});

test('Windows: project folders and rebuild hints', () => {
  const H = 'C:\\Users\\Me';
  const mk = (dir, name, markers) => linkParents({ name: 'p', path: dir, isDir: true, size: 0, kind: 'folder', markers, children: [
    { name, path: `${dir}\\${name}`, isDir: true, size: GB, kind: 'build', children: [] }] }).children[0];
  assert.equal(isProjectFolder(mk(`${H}\\source\\app`, 'build', ['build.gradle']), H, 'win32'), true);
  assert.equal(isProjectFolder(mk(`${H}\\.gradle\\x`, 'build', ['build.gradle']), H, 'win32'), false, 'dot-folder in home');
  assert.equal(isProjectFolder(mk(`${H}\\AppData\\Local\\x`, 'build', ['build.gradle']), H, 'win32'), false, 'app data');
  assert.equal(rebuildHint(mk(`${H}\\source\\app`, 'build', ['build.gradle']), H, 'win32'), 'gradlew build');
});

/* --------------------------------------------------------------- Linux */

const lin = { home: '/home/me', vaultPath: '/home/me/Notes', platform: 'linux' };
const linOk = p => checkTrashable(p, lin);

test('Linux: outside home, standard folders, secrets, the Trash and the vault are protected', () => {
  const no = p => assert.equal(linOk(p).ok, false, p);
  const yes = p => assert.equal(linOk(p).ok, true, p);
  no('/'); no('/usr/lib'); no('/tmp/x'); no('/home/other/x'); no('/home/me'); no('/home/me/.cache'); no('/home/me/.local/share');
  no('/home/me/.ssh/id'); no('/home/me/.mozilla/firefox'); no('/home/me/.local/share/keyrings/login.keyring');
  no('/home/me/.local/share/Trash/files/x'); no('/home/me/.config/gh/hosts.yml'); no('/home/me/.config');
  no('/home/me/.var/app/md.obsidian.Obsidian/config'); no('/home/me/Notes/x.md'); no('/home/me/Downloads');
  yes('/home/me/.cache/pip'); yes('/home/me/Downloads/old.iso'); yes('/home/me/Dev/app/node_modules');
  yes('/home/me/.config/Code/Cache'); yes('/home/me/.config/Code/User/workspaceStorage/abc'); // caches inside ~/.config may go
  no('/home/me/.config/Code/User/workspaceStorage'); no('/home/me/.config/Code/User/settings.json');
  assert.equal(linOk('/home/me/DOWNLOADS').ok, true, 'Linux is case-sensitive: DOWNLOADS is not Downloads');
  assert.match(linOk('/home/me/.var/app/org.gimp.GIMP/data').warn, /forgets/);
});

test('Linux: everything in ~/.cache is a cache; editors live in ~/.config', () => {
  const H = '/home/me', W = `${H}/.config/Code/User/workspaceStorage`;
  const t = linkParents({ name: 'me', path: H, isDir: true, size: 0, kind: 'folder', children: [
    { name: '.cache', path: `${H}/.cache`, isDir: true, size: 0, kind: 'cache', children: [
      { name: 'pip', path: `${H}/.cache/pip`, isDir: true, size: GB, kind: 'folder', children: [] },
      { name: 'yarn', path: `${H}/.cache/yarn`, isDir: true, size: 500 * MB, kind: 'folder', children: [] },
    ] },
    { name: 'workspaceStorage', path: W, isDir: true, size: 0, kind: 'folder', children: [
      { name: 'abc', path: `${W}/abc`, isDir: true, size: 200 * MB, kind: 'folder', mtime: now - 90 * DAY, children: [] },
    ] },
  ] });
  const canTrash = n => checkTrashable(n.path, lin).ok;
  const s = findSuggestions(t, { now, home: H, platform: 'linux', canTrash });
  assert.deepEqual(s.cache.map(n => n.name), ['pip', 'yarn']);
  assert.deepEqual(s.leftovers.map(n => n.name), ['abc']);
});

/* ------------------------------------------------- 3 Dec 2026 audit fixes */
import { decodeLsof, parseLsof, inUseBy, inkOn, contrast, mix } from '../src/core.js';

test('a folder holding something protected cannot be picked as a whole', () => {
  const mac = { home: '/Users/r', platform: 'darwin', vaultPath: '' };
  assert.equal(checkTrashable('/Users/r/.cargo', mac).ok, false, '~/.cargo holds credentials.toml');
  assert.match(checkTrashable('/Users/r/.cargo', mac).reason, /Holds something Purge protects/);
  assert.equal(checkTrashable('/Users/r/.cargo/registry', mac).ok, true, 'what is beside the credentials may go');
  assert.equal(checkTrashable('/home/r/.gem', { home: '/home/r', platform: 'linux', vaultPath: '' }).ok, false);
});

test('macOS: either Unicode form of a vault name is the vault', () => {
  const nfc = '/Users/r/Documents/Caf\u00e9 Notes', nfd = '/Users/r/Documents/Cafe\u0301 Notes';
  const ctx = { home: '/Users/r', platform: 'darwin', vaultPath: nfc };
  assert.equal(checkTrashable(`${nfd}/a.mov`, ctx).ok, false);
  assert.equal(checkTrashable(nfd, ctx).ok, false);
});

test('Windows: names ending in a dot or space are refused (Windows would act on their twin)', () => {
  const w = { home: 'C:\\Users\\r', platform: 'win32', vaultPath: '' };
  assert.equal(checkTrashable('C:\\Users\\r\\AppData\\Roaming\\Microsoft.', w).ok, false);
  assert.equal(checkTrashable('C:\\Users\\r\\Downloads\\old ', w).ok, false);
  assert.equal(checkTrashable('C:\\Users\\r\\Downloads\\old.zip', w).ok, true);
});

test('lsof names printed as \\xNN bytes still match', () => {
  assert.equal(decodeLsof('/Users/r/Caf\\xc3\\xa9/db'), '/Users/r/Café/db');
  assert.equal(decodeLsof('/plain/path'), '/plain/path');
  assert.equal(decodeLsof('/bad\\xff'), '/bad\\xff', 'not UTF-8: left as printed');
  const open = parseLsof('p1\ncLightroom\nn/Users/r/Pictures/Fotos \\xe2\\x80\\x93 Kaapstad/cat.lrcat\np2\ncsh\nn/Users/r/Dev/My App (old)\n');
  assert.equal(inUseBy(['/Users/r/Pictures/Fotos – Kaapstad'], open).get('/Users/r/Pictures/Fotos – Kaapstad'), 'Lightroom');
  assert.equal(open[1].path, '/Users/r/Dev/My App (old)', 'a name ending in ")" is kept whole');
  assert.equal(parseLsof('p1\ncx\nn/Users/r/gone.txt (deleted)\n')[0].path, '/Users/r/gone.txt');
});

test('treemap labels take the ink with more contrast; faded tiles stay readable', () => {
  for (const fill of ['#1E88E5', '#F06292', '#78909C', '#8D6E63', '#4CAF50', '#FFD54F']) {
    assert.ok(contrast(fill, inkOn(fill)) >= 3, `${fill} label contrast ${contrast(fill, inkOn(fill)).toFixed(2)}`);
    const faded = mix(fill, '#ffffff', 0.65);
    assert.ok(contrast(faded, inkOn(faded)) >= 4.5, `faded ${fill}`);
  }
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
});

/* ---------------------------------------- the five 0.2.1 rules, per platform */

import { GROUPS } from '../src/core.js';

const HOMES = { darwin: '/Users/me', linux: '/home/me', win32: 'C:\\Users\\Me' };
const NAME = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };
const VAULT = { darwin: '/Users/me/Documents/Vault', linux: '/home/me/Documents/Vault', win32: 'C:\\Users\\Me\\Documents\\Vault' };
const sepOf = pf => (pf === 'win32' ? '\\' : '/');
/** A tree of plain nodes from { path: size | [children…] }, parents made for every path on the way. */
function treeOf(pf, home, files) {
  const sep = sepOf(pf);
  const root = { name: home.split(sep).pop(), path: home, isDir: true, size: 0, kind: 'folder', children: [] };
  for (const f of files) {
    let dir = root;
    const parts = f.path.slice(home.length + 1).split(sep);
    for (let i = 0; i < parts.length - 1; i++) {
      const p = [home, ...parts.slice(0, i + 1)].join(sep);
      let next = dir.children.find(c => c.path === p);
      if (!next) { next = { name: parts[i], path: p, isDir: true, size: 0, kind: classify(parts[i], true), children: [], ...(f.dirs && f.dirs[parts[i]]) }; dir.children.push(next); }
      dir = next;
    }
    const name = parts[parts.length - 1];
    dir.children.push({ name, path: f.path, isDir: !!f.isDir, size: f.size, kind: classify(name, !!f.isDir), mtime: f.mtime, ...(f.isDir ? { children: [] } : {}) });
  }
  return linkParents(root);
}
const suggest = (pf, t, opts = {}) => findSuggestions(t, { now, home: HOMES[pf], platform: pf,
  canTrash: n => checkTrashable(n.path, { home: HOMES[pf], vaultPath: VAULT[pf], platform: pf }).ok, ...opts });

for (const pf of ['darwin', 'linux', 'win32']) {
  const H = HOMES[pf], j = (...p) => joinPath(pf, H, ...p);

  test(`${NAME[pf]}: build output waits until its project is idle 30+ days`, () => {
    const proj = (name, age) => [
      { path: j('Dev', name, 'vendor'), isDir: true, size: 500 * MB, mtime: now, dirs: { [name]: { markers: ['composer.json'] } } },
      { path: j('Dev', name, 'composer.json'), size: MB, mtime: now - age * DAY },
    ];
    const t = treeOf(pf, H, [...proj('active', 3), ...proj('stale', 90)]);
    assert.deepEqual(suggest(pf, t).build.map(n => n.path), [j('Dev', 'stale', 'vendor')]);
  });

  test(`${NAME[pf]}: large files leave out databases and dot-folders in home`, () => {
    const big = p => ({ path: p, size: 2 * GB });
    const t = treeOf(pf, H, [
      big(j('.t3', 'userdata', 'statev2.sqlite')), big(j('.gortex', 'store', 'store.sqlite')), big(j('.t3', 'dump.bin')),
      big(j('Dev', 'data.sqlite3')), big(j('Dev', 'data.sqlite3-wal')), big(j('Dev', 'app.DB')), big(j('Dev', 'app.db-shm')),
      big(j('Dev', 'disk.bin')), big(j('Dev', '.hidden', 'x.bin')),
    ]);
    assert.deepEqual(suggest(pf, t).big.map(n => n.path).sort(), [j('Dev', '.hidden', 'x.bin'), j('Dev', 'disk.bin')].sort());
    // Letter case: the home folder spelt in capitals is the same folder on Windows and macOS, another folder on Linux.
    const shout = { linux: '/home/ME/.t3/dump.bin', win32: 'C:\\USERS\\ME\\.t3\\dump.bin', darwin: '/USERS/ME/.t3/dump.bin' }[pf];
    const s = findSuggestions(linkParents({ name: 'x', path: '/', isDir: true, size: 0, kind: 'folder', children: [
      { name: 'dump.bin', path: shout, isDir: false, size: 2 * GB, kind: 'file' }] }), { now, home: H, platform: pf });
    assert.equal(s.big.length, pf === 'linux' ? 1 : 0, 'case is ignored only where the disk ignores it');
  });

  test(`${NAME[pf]}: an Android emulator is offered whole, never in pieces`, () => {
    const avd = j('.android', 'avd', 'Pixel.avd');
    const t = treeOf(pf, H, [
      { path: joinPath(pf, avd, 'userdata-qemu.img.qcow2'), size: 6 * GB },
      { path: joinPath(pf, avd, 'encryptionkey.img.qcow2'), size: 100 * MB },
      { path: joinPath(pf, avd, 'snapshots', 'default_boot', 'ram.bin'), size: 2 * GB },
    ]);
    const node = t.children[0].children[0].children[0];
    node.size = 8 * GB + 100 * MB;
    const s = suggest(pf, t);
    assert.deepEqual(Object.values(s).flat().map(n => n.path), [avd], 'only the whole device');
    assert.deepEqual(s.vm.map(n => n.path), [avd]);
    assert.deepEqual(Object.values(suggest(pf, t, { canTrash: n => n.path !== avd })).flat(), [], 'blocked whole means not offered at all');
  });

  test(`${NAME[pf]}: Service Worker, Playwright browsers and Codex plugins stay out of the safe group`, () => {
    const sw = { darwin: j('Library', 'Application Support', 'Google', 'Chrome', 'Default', 'Service Worker'),
      linux: j('.config', 'google-chrome', 'Default', 'Service Worker'),
      win32: j('AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Service Worker') }[pf];
    const brave = pf === 'win32' ? j('AppData', 'Local', 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Service Worker')
      : pf === 'linux' ? j('.config', 'BraveSoftware', 'Brave-Browser', 'Default', 'Service Worker') : null;
    const pw = { darwin: j('Library', 'Caches', 'ms-playwright'), linux: j('.cache', 'ms-playwright'), win32: j('AppData', 'Local', 'ms-playwright') }[pf];
    const keepCache = { darwin: j('Library', 'Caches', 'com.x'), linux: j('.cache', 'thumbnails'), win32: j('AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Cache') }[pf];
    const t = treeOf(pf, H, [
      { path: sw, isDir: true, size: GB }, ...(brave ? [{ path: brave, isDir: true, size: GB }] : []),
      { path: joinPath(pf, pw, 'chromium-1200'), isDir: true, size: 2 * GB },
      { path: j('.codex', 'plugins', 'cache'), isDir: true, size: GB },
      { path: keepCache, isDir: true, size: GB },
    ]);
    const s = suggest(pf, t);
    assert.deepEqual(s.cache.map(n => n.path), [keepCache], 'only the real cache is safe to clear');
    assert.deepEqual(Object.values(s).flat().map(n => n.path), [keepCache], 'and none of the others turn up elsewhere');
    if (pf === 'win32') { // matched without regard to letter case
      const t2 = treeOf(pf, H, [{ path: 'C:\\Users\\Me\\APPDATA\\Local\\MS-PLAYWRIGHT\\x\\Cache', isDir: true, size: GB }]);
      assert.deepEqual(Object.values(suggest(pf, t2)).flat(), [], 'MS-PLAYWRIGHT is ms-playwright on Windows');
    }
  });

  test(`${NAME[pf]}: the VM note does not promise Docker's data comes back`, () => {
    assert.ok(groupsFor(pf).includes('vm'));
    assert.doesNotMatch(GROUPS.vm.note, /downloads what it needs again|Mac|Windows|Linux/, 'one wording for every platform');
    assert.match(GROUPS.vm.note, /Docker/);
    assert.match(GROUPS.vm.note, /volumes/);
    const disk = { darwin: j('Library', 'Containers', 'com.docker.docker', 'Data', 'vms', '0', 'data', 'Docker.raw'),
      linux: j('VirtualBox VMs', 'dev', 'dev.vdi'), win32: j('AppData', 'Local', 'Docker', 'wsl', 'disk', 'docker_data.vhdx') }[pf];
    assert.deepEqual(suggest(pf, treeOf(pf, H, [{ path: disk, size: 30 * GB }])).vm.map(n => n.path), [disk]);
    if (pf === 'linux') { // Docker Desktop keeps its disk under ~/.docker, which also holds config.json credentials: protected, never offered
      const dd = j('.docker', 'desktop', 'vms', '0', 'data', 'Docker.raw');
      assert.deepEqual(Object.values(suggest(pf, treeOf(pf, H, [{ path: dd, size: 30 * GB }]))).flat(), []);
    }
  });
}
