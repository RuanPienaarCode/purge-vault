/* 0.2.5: ten lessons from a hand clean-up of a real Mac. Each test is named
   after its lesson. Git is real (temporary repos), tools are faked. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import {
  checkTrashable, findSuggestions, linkParents, commandUsers, byRepo, regrows, gainSplit, dockerRawNote, GROUPS,
} from '../src/core.js';
import {
  parseBuildxLs, parseBuildxDu, findTools, worktreeVerdict, isBuildArtifact, findStrays, collectExtras, brewPathHints, parsePs,
} from '../src/extras.js';
import { blindSpot, fdaPlaces } from '../src/drive.js';
import { scan } from '../src/scan.js';
import { procOpenFiles } from '../src/proc.js';

const GB = 1024 ** 3, MB = 1024 ** 2, DAY = 86400000;
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'purge-lessons-')));
const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, stdio: 'pipe' }).toString();
const gitIn = dir => args => new Promise((resolve, reject) => execFile('git', ['-C', dir, ...args], { env: ENV }, (e, out) => (e ? reject(e) : resolve(out))));
const write = (p, text = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const gitRun = (cmd, args) => new Promise((resolve, reject) => {
  if (cmd !== 'git') { reject(Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' })); return; }
  execFile(cmd, args, { env: ENV }, (e, out) => (e ? reject(e) : resolve(out)));
});

/** A fake tool runner: each command prefix maps to its stdout; anything else is a missing tool. */
function fakeRun(outputs, asked = []) {
  return (cmd, args) => {
    const key = [cmd, ...args].join(' ');
    asked.push(key);
    const hit = Object.keys(outputs).sort((a, b) => b.length - a.length).find(k => key.startsWith(k));
    if (!hit) return Promise.reject(Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: 'ENOENT' }));
    const v = outputs[hit];
    return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
  };
}

/* ------------------------------------------- 1. Docker buildx builder caches */

const BUILDX_LS = [
  '{"Driver":"docker-container","Name":"kamal-local-registry-docker-container","Nodes":[{"Name":"kamal-local-registry-docker-container0","Status":"running"}]}',
  '{"Driver":"docker","Name":"default","Nodes":[{"Name":"default","Status":"running"}]}',
  '{"Driver":"docker","Name":"desktop-linux","Nodes":[{"Name":"desktop-linux","Status":"running"}]}',
  '{"Driver":"docker-container","Name":"old-builder","Nodes":[{"Name":"old-builder0","Status":"inactive"}]}',
].join('\n');

test('lesson 1: each buildx builder\'s cache is listed with its prune command, never run', async () => {
  assert.deepEqual(parseBuildxLs(BUILDX_LS).map(b => [b.name, b.driver, b.status]), [
    ['kamal-local-registry-docker-container', 'docker-container', 'running'],
    ['default', 'docker', 'running'],
    ['desktop-linux', 'docker', 'running'],
    ['old-builder', 'docker-container', 'inactive'],
  ]);
  assert.deepEqual(parseBuildxLs('not json'), []);
  assert.deepEqual(parseBuildxDu('ID  RECLAIMABLE  SIZE  LAST ACCESSED\nabc  true  1GB  2 days ago\nReclaimable:\t10.9GB\nTotal:\t\t10.9GB\n'), { reclaimable: 10.9e9, total: 10.9e9 });
  assert.equal(parseBuildxDu('error: no builder'), null);

  const asked = [];
  const run = fakeRun({
    'docker system df': '{"Reclaimable":"0B","Size":"0B","TotalCount":"0","Type":"Build Cache"}',
    'docker buildx ls --format json': BUILDX_LS,
    'docker buildx du --builder kamal-local-registry-docker-container': 'Reclaimable:\t10.9GB\nTotal:\t\t10.9GB\n',
  }, asked);
  const { tools } = await findTools({ run, measure: async () => 0, exists: () => false, home: '/Users/me', arch: 'arm64', pins: [] });
  const kamal = tools.find(t => t.name.includes('kamal-local-registry-docker-container'));
  assert.ok(kamal, 'the kamal builder is listed');
  assert.equal(kamal.size, 10.9e9);
  assert.equal(kamal.command, 'docker buildx prune --builder kamal-local-registry-docker-container');
  assert.match(kamal.note, /docker system df/, 'says why Docker\'s own summary missed it');
  assert.equal(tools.filter(t => /default|desktop-linux/.test(t.name)).length, 0, 'docker-driver builders share Docker\'s own build cache row');
  const stopped = tools.find(t => t.name.includes('old-builder'));
  assert.ok(stopped, 'a stopped builder is still named');
  assert.equal(stopped.size, null, 'not measured: measuring would start it');
  assert.ok(!asked.some(a => a.includes('du --builder old-builder')), 'a stopped builder is never started to measure it');
  assert.ok(!asked.some(a => /prune|rm |stop|create|bootstrap/.test(a)), `only read-only docker commands ran: ${asked.join(' | ')}`);
});

/* ------------------------------------------------- 2. Docker's real size */

test('lesson 2: a sparse disk image counts its allocated blocks, with the apparent size beside it', async () => {
  const dir = tmp();
  const raw = path.join(dir, 'Docker.raw');
  const fd = fs.openSync(raw, 'w');
  fs.writeSync(fd, Buffer.alloc(MB, 1), 0, MB, 0);
  fs.ftruncateSync(fd, 256 * MB); // 1 MB written, 256 MB long
  fs.closeSync(fd);
  const st = fs.statSync(raw);
  if (st.blocks * 512 >= st.size) { fs.rmSync(dir, { recursive: true, force: true }); return; } // this disk does not keep files sparse
  const { tree } = await scan(dir, { fs, path, minSize: 0 });
  const node = tree.children.find(c => c.name === 'Docker.raw');
  assert.equal(node.size, st.blocks * 512, 'size is what the disk holds');
  assert.equal(node.apparent, 256 * MB, 'apparent size kept for the note');
  assert.ok(node.size < 64 * MB);
  const note = dockerRawNote(node);
  assert.match(note, /on disk/);
  assert.match(note, /256 MB/);
  assert.match(note, /[Rr]estart Docker Desktop/);
  assert.equal(dockerRawNote({ name: 'other.raw', size: 1, apparent: 9 }), '');
  fs.rmSync(dir, { recursive: true, force: true });

  const run = fakeRun({ 'docker system df': '{"Reclaimable":"3.1GB (40%)","Size":"8GB","TotalCount":"14","Type":"Images"}' });
  const { tools } = await findTools({ run, measure: async () => 0, exists: () => false, home: '/Users/me', arch: 'arm64', pins: [] });
  assert.match(tools[0].note, /[Rr]estart Docker Desktop/, 'prune rows say how the space comes back');
});

/* ------------------------------------------------- 3. unexplained space */

test('lesson 3: the gap between used space and what was measured is shown, with the Full Disk Access step', () => {
  const home = '/Users/me';
  const places = fdaPlaces(home);
  for (const want of ['iPhone backups', 'Photos', 'Chrome', 'Brave', 'Edge', 'Discord', 'iCloud Drive']) {
    assert.ok(places.some(p => p.name.includes(want)), `lists ${want}`);
  }
  assert.ok(places.every(p => p.path.startsWith(home + '/')));

  const disk = { total: 994 * GB, used: 600 * GB, free: 394 * GB };
  const states = places.map((p, i) => ({ ...p, state: i === 0 ? 'hidden' : i === 1 ? 'seen' : 'absent' }));
  const b = blindSpot({ disk, scanned: 500 * GB, machine: true, fda: false, places: states });
  assert.equal(b.size, 100 * GB);
  assert.equal(b.fda, false);
  assert.deepEqual(b.hidden, [places[0].name], 'only places that exist and could not be read are named');
  assert.match(b.steps, /System Settings/);
  assert.match(b.steps, /Privacy & Security/);
  assert.match(b.steps, /Full Disk Access/);
  assert.match(b.steps, /Obsidian/);

  assert.equal(blindSpot({ disk, scanned: 500 * GB, machine: false, fda: false, places: states }), null, 'a folder scan has no gap to explain');
  assert.equal(blindSpot({ disk, scanned: 599.5 * GB, machine: true, fda: false, places: states }), null, 'under 1 GB is noise');
  assert.equal(blindSpot({ disk: null, scanned: 1, machine: true, fda: false, places: [] }), null);
  const granted = blindSpot({ disk, scanned: 500 * GB, machine: true, fda: true, places: states });
  assert.equal(granted.fda, true, 'with access granted the gap is still shown, without the prompt');
});

/* ------------------------------------------- 4. look-alikes never offered */

const NEVER = [
  ['darwin', '/Users/me', ['.local/share/uv/tools', 'Library/pnpm/nodejs', 'Library/pnpm/bin', '.claude/projects/-Users-me-Dev-app/memory']],
  ['linux', '/home/me', ['.local/share/uv/tools', '.local/share/pnpm/nodejs', '.local/share/pnpm/bin', '.claude/projects/-home-me-app/memory']],
  ['win32', 'C:\\Users\\Me', ['AppData\\Roaming\\uv\\tools', 'AppData\\Local\\pnpm\\nodejs', 'AppData\\Local\\pnpm\\bin', '.claude\\projects\\C--Users-Me-app\\memory']],
];

test('lesson 4: installed CLIs, pnpm\'s Node, Claude memory and /usr/local/var are never offered, nor anything holding them', () => {
  for (const [platform, home, rels] of NEVER) {
    const sep = platform === 'win32' ? '\\' : '/';
    for (const rel of rels) {
      const p = home + sep + rel;
      const ctx = { home, vaultPath: '/nowhere', platform };
      assert.equal(checkTrashable(p, ctx).ok, false, `${platform}: ${rel}`);
      assert.equal(checkTrashable(p + sep + 'inner' + sep + 'cache', ctx).ok, false, `${platform}: a cache inside ${rel}`);
      const parent = p.slice(0, p.lastIndexOf(sep));
      assert.equal(checkTrashable(parent, ctx).ok, false, `${platform}: the folder holding ${rel}`);
    }
  }
  for (const p of ['/usr/local/var', '/usr/local/var/mysql', '/usr/local/var/postgres', '/usr/local']) {
    assert.equal(checkTrashable(p, { home: '/Users/me', vaultPath: '/x', platform: 'darwin' }).ok, false, p);
  }
  // The pnpm store beside them is still a cache.
  assert.equal(checkTrashable('/Users/me/Library/pnpm/store', { home: '/Users/me', vaultPath: '/x', platform: 'darwin' }).ok, true);

  // Even where a parent looks like a cache, the suggestion rules never reach them.
  const home = '/Users/me', now = Date.now(), old = now - 400 * DAY;
  const f = (p, size, kids) => ({ name: p.split('/').pop(), path: p, isDir: true, size, mtime: old, kind: p.endsWith('cache') || p.endsWith('Cache') ? 'cache' : 'folder', files: 1, children: kids || [] });
  const tree = linkParents(f(home, 30 * GB, [
    f(`${home}/.local`, 6 * GB, [f(`${home}/.local/share`, 6 * GB, [f(`${home}/.local/share/uv`, 6 * GB, [
      f(`${home}/.local/share/uv/tools`, 4 * GB, [f(`${home}/.local/share/uv/tools/ruff`, 4 * GB, [f(`${home}/.local/share/uv/tools/ruff/cache`, 4 * GB)])]),
      f(`${home}/.local/share/uv/cache`, 2 * GB),
    ])])]),
    f(`${home}/Library`, 8 * GB, [f(`${home}/Library/pnpm`, 8 * GB, [
      f(`${home}/Library/pnpm/nodejs`, 3 * GB, [f(`${home}/Library/pnpm/nodejs/22.0.0`, 3 * GB, [f(`${home}/Library/pnpm/nodejs/22.0.0/cache`, 3 * GB)])]),
      f(`${home}/Library/pnpm/bin`, 1 * GB, [f(`${home}/Library/pnpm/bin/.cache`, 1 * GB)]),
      f(`${home}/Library/pnpm/store`, 4 * GB),
    ])]),
    f(`${home}/.claude`, 2 * GB, [f(`${home}/.claude/projects`, 2 * GB, [f(`${home}/.claude/projects/p`, 2 * GB, [f(`${home}/.claude/projects/p/memory`, 2 * GB, [f(`${home}/.claude/projects/p/memory/cache`, 2 * GB)])])])]),
  ]));
  const ctx = { home, vaultPath: '/x', platform: 'darwin' };
  const out = findSuggestions(tree, { home, platform: 'darwin', now, canTrash: n => checkTrashable(n.path, ctx).ok });
  const offered = Object.values(out).flat().map(n => n.path);
  assert.ok(offered.includes(`${home}/.local/share/uv/cache`), 'uv\'s real cache is still offered');
  assert.ok(offered.includes(`${home}/Library/pnpm/store`), 'pnpm\'s store is still offered');
  for (const p of offered) {
    assert.doesNotMatch(p, /uv\/tools|pnpm\/nodejs|pnpm\/bin|\/memory/, `${p} must never be offered`);
  }
});

/* -------------------------------------- 5. Intel Homebrew breakage preview */

test('lesson 5: before Intel Homebrew removal, list formulae only it has and PATH entries into it', async () => {
  assert.deepEqual(brewPathHints({
    envPath: '/opt/homebrew/bin:/usr/local/opt/openjdk/bin:/usr/bin:/usr/local/bin',
    files: [
      { name: '~/.zshrc', text: 'export TOKEN=secret\nexport PATH="/usr/local/opt/openjdk/bin:$PATH"\n# ok\nexport PATH=/usr/local/Cellar/foo/1.0/bin:$PATH\n' },
      { name: '~/.zprofile', text: 'eval "$(/opt/homebrew/bin/brew shellenv)"\n' },
    ],
  }), [
    { entry: '/usr/local/opt/openjdk/bin', from: 'PATH' },
    { entry: '/usr/local/opt/openjdk/bin', from: '~/.zshrc line 2' },
    { entry: '/usr/local/Cellar/foo/1.0/bin', from: '~/.zshrc line 4' },
  ], 'only the path is quoted from a file, never the rest of the line');

  const dirs = {
    '/usr/local/Cellar': ['codexbar', 'remindctl', 'libpng', 'git'],
    '/opt/homebrew/Cellar': ['git', 'libpng-other'],
    '/usr/local/Caskroom': ['typewhisper'],
    '/opt/homebrew/Caskroom': [],
  };
  const { tools } = await findTools({
    run: fakeRun({}), measure: async () => 4 * GB, exists: p => ['/usr/local/Homebrew', '/usr/local/Cellar'].includes(p),
    home: '/Users/me', arch: 'arm64', pins: [],
    list: async p => dirs[p] || [],
    pathHints: [{ entry: '/usr/local/opt/openjdk/bin', from: '~/.zshrc line 70' }],
  });
  const brew = tools.find(t => t.name.startsWith('Intel Homebrew'));
  assert.deepEqual(brew.breaks.formulae, ['codexbar', 'libpng', 'remindctl']);
  assert.deepEqual(brew.breaks.casks, ['typewhisper']);
  assert.deepEqual(brew.breaks.path, [{ entry: '/usr/local/opt/openjdk/bin', from: '~/.zshrc line 70' }]);
  assert.match(brew.note, /3 formulae/);
  assert.match(brew.note, /PATH/);
});

/* ------------------------------------------ 6. used by a running process */

test('lesson 6: a folder a running program was started from counts as in use, not only open files', async () => {
  const procs = parsePs(
    '  101 /opt/homebrew/bin/node\n  102 /Applications/Onlook Studio.app/Contents/MacOS/Onlook Studio\n  103 /usr/bin/ssh\n',
    '  101 node /Users/me/Library/Application Support/Onlook Studio/mcp-bridge.mjs --port 3\n  102 /Applications/Onlook Studio.app/Contents/MacOS/Onlook Studio\n  103 ssh host\n',
  );
  assert.deepEqual(procs[0], { pid: 101, app: 'node', line: 'node /Users/me/Library/Application Support/Onlook Studio/mcp-bridge.mjs --port 3' });
  assert.equal(procs[1].app, 'Onlook Studio');
  const AS = '/Users/me/Library/Application Support';
  const busy = commandUsers([`${AS}/Onlook Studio`, `${AS}/Onlook`, `${AS}/Onlook Studio 2`, `${AS}/Onlook Studio/Cache`, '/Applications/Onlook Studio.app'], procs);
  assert.equal(busy.get(`${AS}/Onlook Studio`), 'node (pid 101)');
  assert.equal(busy.has(`${AS}/Onlook`), false, 'a shorter name is a different folder');
  assert.equal(busy.has(`${AS}/Onlook Studio 2`), false, 'a longer name is a different folder');
  assert.equal(busy.has(`${AS}/Onlook Studio/Cache`), false, 'a folder inside is not where it runs from');
  assert.equal(busy.get('/Applications/Onlook Studio.app'), 'Onlook Studio (pid 102)');

  // Linux reads the same from /proc/<pid>/cmdline.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-proc-'));
  try {
    const p = path.join(root, '7');
    fs.mkdirSync(path.join(p, 'fd'), { recursive: true });
    fs.writeFileSync(path.join(p, 'comm'), 'node\n');
    fs.writeFileSync(path.join(p, 'cmdline'), 'node\0/home/me/.config/Onlook Studio/mcp-bridge.mjs\0--port\0');
    const list = await procOpenFiles({ fs, path, root });
    assert.ok(list.some(o => o.path === '/home/me/.config/Onlook Studio/mcp-bridge.mjs' && o.app === 'node'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

/* ---------------------------- 7. only build output changed in a worktree */

function repoWithWorktree(root, name, files) {
  const r = path.join(root, 'repo');
  fs.mkdirSync(r);
  sh(r, 'init', '-q', '-b', 'main');
  for (const [f, t] of Object.entries(files)) write(path.join(r, f), t);
  sh(r, 'add', '.'); sh(r, 'commit', '-qm', 'A');
  const w = path.join(r, '.claude', 'worktrees', name);
  sh(r, 'worktree', 'add', '-q', '-b', name, w);
  return { r, w };
}

test('lesson 7: a worktree whose only changes are build output and logs gets a softer label, still never safe', async () => {
  for (const p of ['dist/app.js', 'public/build/manifest.json', 'lint.log', 'tc.log', 'changed.txt', 'flagged.txt', 'coverage/lcov.info', '.next/cache/x']) assert.equal(isBuildArtifact(p), true, p);
  for (const p of ['src/app.js', 'README.md', 'notes.txt', 'distribution/a.js', 'changed.txt.bak']) assert.equal(isBuildArtifact(p), false, p);

  const root = tmp();
  const { w } = repoWithWorktree(root, 'dist-f-before', { 'dist/app.js': 'a\n', 'src/app.js': 'a\n' });
  write(path.join(w, 'dist', 'app.js'), 'rebuilt\n');
  write(path.join(w, 'lint.log'), 'log\n');
  write(path.join(w, 'changed.txt'), 'x\n');
  const v = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(v.label, 'keep', 'never safe');
  assert.equal(v.soft, true);
  assert.match(v.reason, /[Oo]nly build output/);
  assert.match(v.reason, /3 files/);

  write(path.join(w, 'src', 'app.js'), 'real work\n');
  const real = await worktreeVerdict(w, gitIn(w), path);
  assert.equal(real.label, 'keep');
  assert.ok(!real.soft, 'a real change is real unsaved work');

  const root2 = tmp();
  const two = repoWithWorktree(root2, 'wip', { 'dist/app.js': 'a\n' });
  write(path.join(two.w, 'notes.md'), 'n\n'); sh(two.w, 'add', '.'); sh(two.w, 'commit', '-qm', 'unmerged');
  write(path.join(two.w, 'dist', 'app.js'), 'rebuilt\n');
  const unmerged = await worktreeVerdict(two.w, gitIn(two.w), path);
  assert.ok(!unmerged.soft, 'commits on no remote and not merged are real work too');

  assert.equal(GROUPS.worktreesBuildOnly.info, true, 'shown, never offered');
  assert.notEqual(GROUPS.worktreesBuildOnly.label, 'safe');
  assert.notEqual(GROUPS.worktreesBuildOnly.label, GROUPS.worktreesKept.label, 'a softer label than real unsaved work');
});

/* ------------------------------------------ 8. worktrees grouped by repo */

test('lesson 8: worktrees are grouped by their repo, with a total per repo', async () => {
  const groups = byRepo([
    { name: 'a', path: '/D/JoshGen-2026/.claude/worktrees/a', size: 310 * MB, repo: '/D/JoshGen-2026' },
    { name: 'b', path: '/D/JoshGen-2026/.claude/worktrees/b', size: 320 * MB, repo: '/D/JoshGen-2026' },
    { name: 'c', path: '/U/.t3/worktrees/purge/c', size: 50 * MB, repo: '/D/purge-vault' },
    { name: 'd', path: '/x/d', size: 1 * MB },
  ]);
  assert.deepEqual(groups.map(g => [g.name, g.count, g.size]), [
    ['JoshGen-2026', 2, 630 * MB],
    ['purge-vault', 1, 50 * MB],
    ['Other', 1, 1 * MB],
  ]);
  assert.deepEqual(groups[0].items.map(i => i.name), ['b', 'a'], 'biggest first inside a repo');

  const home = tmp();
  const r = path.join(home, 'Dev', 'JoshGen-2026');
  fs.mkdirSync(r, { recursive: true });
  sh(r, 'init', '-q', '-b', 'main'); write(path.join(r, 'a.txt')); sh(r, 'add', '.'); sh(r, 'commit', '-qm', 'A');
  const busy = path.join(r, '.claude', 'worktrees', 'busy');
  sh(r, 'worktree', 'add', '-q', '-b', 'busy', busy);
  write(path.join(busy, 'wip.txt'));
  const tree = linkParents({ name: 'Dev', path: path.join(home, 'Dev'), isDir: true, size: 0, kind: 'folder', children: [
    { name: 'JoshGen-2026', path: r, isDir: true, size: 0, kind: 'folder', children: [
      { name: '.claude', path: path.join(r, '.claude'), isDir: true, size: 0, kind: 'folder', children: [
        { name: 'worktrees', path: path.join(r, '.claude', 'worktrees'), isDir: true, size: 0, kind: 'folder', children: [] },
      ] },
    ] },
  ] });
  const out = await collectExtras({ fs, path, run: gitRun, measure: async () => 5, exists: () => false, home, sep: path.sep, arch: 'arm64', root: tree, roots: [home], days: 30, platform: 'linux' });
  assert.equal(out.worktreesKept[0].repo, r, 'rows with work in them know their repo too');
});

/* ------------------------------------------------------ 9. stray files */

test('lesson 9: loose files left in a worktrees folder are offered, to the Trash', async () => {
  const root = tmp();
  const { r, w } = repoWithWorktree(root, 'done', { 'a.txt': 'a\n' });
  const c = path.join(r, '.claude', 'worktrees');
  for (const n of ['changed.txt', 'flagged.txt', 'lint.log', 'tc.log', 'test.log', '.DS_Store']) write(path.join(c, n), `${n}\n`);
  fs.mkdirSync(path.join(c, 'empty-left-behind'));
  write(path.join(c, 'dist-f-after', 'index.html'), 'built\n'); // a leftover folder, not loose files: never offered file by file
  write(path.join(c, '.sec.bak'), 'TOKEN=x\n'); // hidden files may be backups of secrets: never offered
  const strays = await findStrays({ fs, path, containers: [c] });
  assert.deepEqual(strays.map(s => s.name).sort(), ['changed.txt', 'flagged.txt', 'lint.log', 'tc.log', 'test.log']);
  assert.ok(strays.every(s => s.isDir === false && s.size > 0 && s.path.startsWith(c + path.sep) && /worktree/.test(s.reason)));
  assert.ok(!strays.some(s => s.path.startsWith(w)), 'nothing inside a live worktree');

  // A t3-style container: <container>/<repo>/<worktree>, strays in the repo folder too; a full clone is never looked into.
  const t3 = path.join(root, 't3');
  write(path.join(t3, 'app', 'test.log'));
  write(path.join(t3, 'clone', '.git', 'HEAD'), 'ref: refs/heads/main\n');
  write(path.join(t3, 'clone', 'notes.txt'));
  write(path.join(t3, 'app', '.sec.bak'), 'TOKEN=x\n');
  const more = await findStrays({ fs, path, containers: [], nested: [t3] });
  assert.deepEqual(more.map(s => path.relative(t3, s.path)), [path.join('app', 'test.log')]);

  const home = tmp();
  const rr = path.join(home, 'Dev', 'app');
  fs.mkdirSync(rr, { recursive: true });
  sh(rr, 'init', '-q', '-b', 'main'); write(path.join(rr, 'a.txt')); sh(rr, 'add', '.'); sh(rr, 'commit', '-qm', 'A');
  write(path.join(home, '.t3', 'worktrees', 'app', 'lint.log'), 'l\n');
  const out = await collectExtras({ fs, path, run: gitRun, measure: async () => 5, exists: () => false, home, sep: path.sep, arch: 'arm64', root: null, roots: [home], days: 30, platform: 'linux' });
  assert.deepEqual(out.leftovers.map(s => s.name), ['lint.log'], 'offered with the developer leftovers');
  assert.notEqual(GROUPS.leftovers.info, true);
});

/* --------------------------------------------------- 10. regrowing caches */

test('lesson 10: caches that refill are tagged, and the lasting gain is shown apart from the one-off gain', () => {
  const home = '/Users/me';
  const n = (p, size, kind = 'folder') => ({ name: p.split('/').pop(), path: p, size, kind, isDir: true });
  const items = [
    n(`${home}/.npm/_cacache`, 1 * GB, 'cache'),
    n(`${home}/Library/Caches/com.spotify.client`, 500 * MB),
    n(`${home}/.cache/uv`, 300 * MB),
    n(`${home}/Library/Application Support/Code/Cache`, 100 * MB, 'cache'),
    n(`${home}/Library/pnpm/store`, 200 * MB),
    n(`${home}/Dev/old/node_modules`, 2 * GB, 'deps'),
    n(`${home}/.claude/projects/p/s.jsonl`, 50 * MB, 'file'),
    n(`${home}/Downloads/x.dmg`, 1 * GB, 'archive'),
  ];
  const tagged = items.filter(i => regrows(i, home, 'darwin')).map(i => i.name);
  assert.deepEqual(tagged, ['_cacache', 'com.spotify.client', 'uv', 'Cache', 'store']);
  const g = gainSplit(items, home, 'darwin');
  assert.equal(g.regrows, 1 * GB + 500 * MB + 300 * MB + 100 * MB + 200 * MB);
  assert.equal(g.lasting, 2 * GB + 50 * MB + 1 * GB);
  assert.equal(regrows(n('C:\\Users\\Me\\AppData\\Local\\Temp\\x', 1), 'C:\\Users\\Me', 'win32'), true);
  assert.equal(regrows(n('/home/me/.cache/pip', 1), '/home/me', 'linux'), true);
  assert.equal(regrows(n('/home/me/Dev/app/dist', 1, 'build'), '/home/me', 'linux'), false);
});
