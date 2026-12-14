/* Writers for the records each desktop keeps beside a trashed item. Tests
   only: Purge reads these records (src/formats.js) and never writes them. */

import { FILETIME_EPOCH_MS } from '../src/formats.js';

/** Text for a new .trashinfo, as file managers write it. */
export function formatTrashInfo(path, at) {
  const d = new Date(at);
  const z = n => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
  const enc = path.split('/').map(encodeURIComponent).join('/');
  return `[Trash Info]\nPath=${enc}\nDeletionDate=${date}\n`;
}

/** Bytes of a version 2 "$I" record. */
export function formatRecycleInfo(path, size, at) {
  const chars = path.length + 1;
  const out = new Uint8Array(28 + chars * 2);
  const view = new DataView(out.buffer);
  view.setBigUint64(0, 2n, true);
  view.setBigUint64(8, BigInt(size), true);
  view.setBigUint64(16, (BigInt(at) + FILETIME_EPOCH_MS) * 10000n, true);
  view.setUint32(24, chars, true);
  for (let i = 0; i < path.length; i++) view.setUint16(28 + i * 2, path.charCodeAt(i), true);
  return out;
}
