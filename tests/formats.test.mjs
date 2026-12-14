import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseTrashInfo, parseRecycleInfo, pickRecord, maybeTrashInfoFor, maybeRecycleInfoFor } from '../src/formats.js';
import { formatTrashInfo, formatRecycleInfo } from './fixtures.mjs';
import { procOpenFiles } from '../src/proc.js';

test('Linux .trashinfo: percent-decoded path and local deletion time', () => {
  const r = parseTrashInfo('[Trash Info]\nPath=/home/me/My%20Dev/app/node_modules\nDeletionDate=2026-12-03T10:11:12\n');
  assert.equal(r.path, '/home/me/My Dev/app/node_modules');
  assert.equal(r.deletedAt, new Date(2026, 11, 3, 10, 11, 12).getTime());
  assert.equal(parseTrashInfo('not a trash info'), null);
  assert.equal(parseTrashInfo('[Trash Info]\nPath=%E0%A4%A\n'), null, 'broken escapes are refused');
  const at = new Date(2026, 0, 2, 3, 4, 5).getTime();
  assert.deepEqual(parseTrashInfo(formatTrashInfo('/home/me/a b#c', at)), { path: '/home/me/a b#c', deletedAt: at });
});

test('Windows $I record, version 2 and version 1', () => {
  const at = Date.parse('2026-12-03T10:11:12Z');
  const v2 = formatRecycleInfo('C:\\Users\\Me\\Downloads\\big.iso', 5 * 1024 ** 3, at);
  assert.deepEqual(parseRecycleInfo(v2), { path: 'C:\\Users\\Me\\Downloads\\big.iso', size: 5 * 1024 ** 3, deletedAt: at });
  // version 1: fixed 520-byte, NUL-padded path field
  const v1 = new Uint8Array(24 + 520);
  const view = new DataView(v1.buffer);
  view.setBigUint64(0, 1n, true); view.setBigUint64(8, 42n, true);
  view.setBigUint64(16, (BigInt(at) + 11644473600000n) * 10000n, true);
  const p = 'D:\\old.zip';
  for (let i = 0; i < p.length; i++) view.setUint16(24 + i * 2, p.charCodeAt(i), true);
  assert.deepEqual(parseRecycleInfo(v1), { path: p, size: 42, deletedAt: at });
  assert.equal(parseRecycleInfo(new Uint8Array(10)), null);
  const bad = formatRecycleInfo('x', 1, at); new DataView(bad.buffer).setBigUint64(0, 7n, true);
  assert.equal(parseRecycleInfo(bad), null, 'unknown version');
});

test('pickRecord takes the newest matching record from this run', () => {
  const since = 1_000_000;
  const recs = [
    { path: 'C:\\a', deletedAt: since - 3_600_000, id: 'yesterday' },
    { path: 'c:\\A', deletedAt: since + 500, id: 'now' },
    { path: 'C:\\b', deletedAt: since + 900, id: 'other' },
  ];
  const same = (x, y) => x.toLowerCase() === y.toLowerCase();
  assert.equal(pickRecord(recs, 'C:\\a', since, same).id, 'now');
  assert.equal(pickRecord(recs, 'C:\\a', since), null, 'exact compare: only yesterday\'s record matches, and it is too old');
  assert.equal(pickRecord(recs, 'C:\\zzz', since), null);
});

test('procOpenFiles reads fd links, cwd and mapped files from a /proc tree', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-proc-'));
  try {
    const p = path.join(root, '123');
    fs.mkdirSync(path.join(p, 'fd'), { recursive: true });
    fs.writeFileSync(path.join(p, 'comm'), 'node\n');
    fs.symlinkSync('/home/me/Dev/app/node_modules/x.js', path.join(p, 'fd', '3'));
    fs.symlinkSync('socket:[123]', path.join(p, 'fd', '4'));
    fs.symlinkSync('/home/me/Dev/app', path.join(p, 'cwd'));
    fs.writeFileSync(path.join(p, 'maps'), '7f00-7f01 r--p 00000000 08:01 42   /home/me/.cache/x/lib.so\n7f01-7f02 rw-p 0 0 0  [heap]\n');
    fs.mkdirSync(path.join(root, 'self')); // not a pid
    const list = await procOpenFiles({ fs, path, root });
    assert.deepEqual(list.map(o => o.path).sort(), ['/home/me/.cache/x/lib.so', '/home/me/Dev/app', '/home/me/Dev/app/node_modules/x.js']);
    assert.ok(list.every(o => o.app === 'node'));
    assert.equal(await procOpenFiles({ fs, path, root: path.join(root, 'missing') }), null, 'no /proc: the check fails, nothing is moved');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('only records that can belong to the item are read', () => {
  assert.equal(maybeTrashInfoFor('node_modules.trashinfo', 'node_modules'), true);
  assert.equal(maybeTrashInfoFor('node_modules.2.trashinfo', 'node_modules'), true, 'name taken: number after');
  assert.equal(maybeTrashInfoFor('big.2.iso.trashinfo', 'big.iso'), true, 'number before the extension');
  assert.equal(maybeTrashInfoFor('.venv.trashinfo', '.venv'), true, 'a dot-folder keeps its whole name');
  assert.equal(maybeTrashInfoFor('other.trashinfo', 'node_modules'), false);
  assert.equal(maybeTrashInfoFor('node_modules', 'node_modules'), false, 'not a record');
  assert.equal(maybeRecycleInfoFor('$IAB12CD.iso', 'big.ISO'), true, 'same extension, any case');
  assert.equal(maybeRecycleInfoFor('$IAB12CD', 'node_modules'), true, 'folders have no extension');
  assert.equal(maybeRecycleInfoFor('$IAB12CD.zip', 'node_modules'), false);
  assert.equal(maybeRecycleInfoFor('$RAB12CD', 'node_modules'), false, 'the item itself, not its record');
});
