import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { scan, ScanAborted } from '../src/scan.js';
import { findByPath } from '../src/core.js';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-scan-'));
  const w = (rel, bytes) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(bytes, 1)); return p; };
  w('big/a.bin', 3 * 1024 * 1024);
  w('big/b.bin', 2 * 1024 * 1024);
  w('proj/node_modules/pkg/index.js', 2 * 1024 * 1024);
  w('proj/package.json', 20);
  for (let i = 0; i < 5; i++) w(`small/f${i}.txt`, 100);
  const hard = w('links/orig.bin', 2 * 1024 * 1024);
  fs.linkSync(hard, path.join(root, 'links/hard.bin'));
  fs.symlinkSync(path.join(root, 'big'), path.join(root, 'links/sym'));
  fs.mkdirSync(path.join(root, 'locked'));
  w('locked/secret.bin', 1024);
  fs.chmodSync(path.join(root, 'locked'), 0o000);
  return root;
}

test('scan sizes, prunes, collapses, skips symlinks and counts hard links once', async () => {
  const root = fixture();
  try {
    const progress = [];
    const { tree, stats } = await scan(root, { fs, path, onProgress: p => progress.push(p), minSize: 16 * 1024 });
    const big = findByPath(tree, path.join(root, 'big'));
    assert.ok(big.size >= 5 * 1024 * 1024);
    assert.deepEqual(big.children.map(c => c.name), ['a.bin', 'b.bin'], 'biggest first');
    assert.equal(big.children[0].parent, big);

    const nm = findByPath(tree, path.join(root, 'proj/node_modules'));
    assert.equal(nm.kind, 'deps');
    assert.deepEqual(nm.children, [], 'node_modules collapsed');
    assert.ok(nm.size >= 2 * 1024 * 1024);
    assert.deepEqual(findByPath(tree, path.join(root, 'proj')).markers, ['package.json'], 'project file noted even though it is folded away');

    const small = findByPath(tree, path.join(root, 'small'));
    assert.equal(small.children.length, 1);
    assert.equal(small.children[0].kind, 'rest');
    assert.equal(small.children[0].files, 5);

    const links = findByPath(tree, path.join(root, 'links'));
    const linked = links.children.filter(c => c.kind !== 'rest');
    assert.equal(linked.length, 1, 'hard link counted once, symlink ignored');

    const sum = n => (n.children && n.children.length ? n.children.reduce((s, c) => s + sum(c), 0) : 0);
    assert.ok(tree.size >= sum(tree), 'folder size covers its children');

    if (process.getuid && process.getuid() !== 0) {
      assert.equal(stats.deniedCount, 1);
      assert.ok(stats.denied[0].endsWith('locked'));
      assert.equal(tree.hasDenied, true);
    }
    assert.equal(progress.at(-1).done, true);
    assert.ok(stats.files >= 9);
  } finally {
    fs.chmodSync(path.join(root, 'locked'), 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scan stops when aborted', async () => {
  const root = fixture();
  try {
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(scan(root, { fs, path, signal: ac.signal }), ScanAborted);
  } finally {
    fs.chmodSync(path.join(root, 'locked'), 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scan of a single file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-one-'));
  try {
    const f = path.join(root, 'x.dmg');
    fs.writeFileSync(f, Buffer.alloc(4096));
    const { tree } = await scan(f, { fs, path });
    assert.equal(tree.isDir, false);
    assert.equal(tree.kind, 'archive');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('scan does not walk into skipped folders and measures them instead', async () => {
  const root = fixture();
  try {
    const skipped = path.join(root, 'big');
    const { tree } = await scan(root, { fs, path, skip: new Set([skipped]), measure: async () => 42, minSize: 0 });
    const big = findByPath(tree, skipped);
    assert.equal(big.skipped, true);
    assert.equal(big.size, 42);
    assert.deepEqual(big.children, []);
  } finally {
    fs.chmodSync(path.join(root, 'locked'), 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scan keeps memory bounded on a wide, deep tree', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-wide-'));
  try {
    for (let a = 0; a < 30; a++) for (let b = 0; b < 30; b++) {
      const d = path.join(root, `a${a}`, `b${b}`);
      fs.mkdirSync(d, { recursive: true });
      for (let f = 0; f < 5; f++) fs.writeFileSync(path.join(d, `f${f}`), 'x');
    }
    const { tree, stats } = await scan(root, { fs, path });
    assert.equal(stats.files, 4500);
    assert.equal(tree.files, 4500, 'every file counted up the tree');
    assert.ok(tree.children.length <= 61);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a root that is a link to a folder is scanned through the link', async () => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-real-'));
  const link = real + '-link';
  try {
    fs.writeFileSync(path.join(real, 'a.bin'), Buffer.alloc(2 * 1024 * 1024));
    fs.symlinkSync(real, link);
    const { tree } = await scan(link, { fs, path });
    assert.equal(tree.isDir, true);
    assert.ok(tree.size >= 2 * 1024 * 1024);
    assert.equal(tree.children[0].path, path.join(link, 'a.bin'));
  } finally {
    fs.rmSync(link, { force: true });
    fs.rmSync(real, { recursive: true, force: true });
  }
});
