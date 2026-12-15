/* The record each desktop keeps beside a trashed item, so Purge can find
   where an item landed and put it back. Pure: bytes and text in, plain
   objects out. Covered by tests/formats.test.mjs. */

/**
 * A freedesktop.org .trashinfo file (Linux Trash):
 *   [Trash Info]
 *   Path=/home/me/Dev/app/node_modules     (percent-encoded)
 *   DeletionDate=2026-12-03T10:11:12        (local time, no zone)
 * Returns { path, deletedAt } or null when it is not one.
 * @param {string} text
 * @returns {{ path: string, deletedAt: number | null } | null}
 */
export function parseTrashInfo(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim());
  if (lines[0] !== '[Trash Info]') return null;
  let raw = null, date = null;
  for (const l of lines.slice(1)) {
    if (l.startsWith('Path=')) raw = l.slice(5);
    else if (l.startsWith('DeletionDate=')) date = l.slice(13);
  }
  if (raw == null) return null;
  let path;
  try { path = decodeURIComponent(raw); } catch { return null; }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(date || '');
  const deletedAt = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null;
  return { path, deletedAt };
}

export const FILETIME_EPOCH_MS = 11644473600000n; // 1601-01-01 to 1970-01-01

/**
 * A Windows Recycle Bin "$I" record (the "$R" file beside it holds the item):
 *   version 1 (Vista–8.1): u64 version, u64 size, u64 FILETIME, 520 bytes path (UTF-16LE, NUL-padded)
 *   version 2 (Windows 10+): u64 version, u64 size, u64 FILETIME, u32 length in chars, UTF-16LE path
 * Takes a Uint8Array (a Node Buffer is one). Returns { path, size, deletedAt } or null.
 * @param {Uint8Array | null | undefined} bytes
 * @returns {{ path: string, size: number, deletedAt: number } | null}
 */
export function parseRecycleInfo(bytes) {
  if (!bytes || bytes.byteLength < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = Number(view.getBigUint64(0, true));
  const size = Number(view.getBigUint64(8, true));
  const ft = view.getBigUint64(16, true);
  const deletedAt = Number(ft / 10000n - FILETIME_EPOCH_MS);
  let start, end;
  if (version === 1) { start = 24; end = Math.min(bytes.byteLength, 24 + 520); }
  else if (version === 2) {
    if (bytes.byteLength < 28) return null;
    const chars = view.getUint32(24, true);
    start = 28; end = Math.min(bytes.byteLength, 28 + chars * 2);
  } else return null;
  let text = new TextDecoder('utf-16le').decode(bytes.subarray(start, end - ((end - start) % 2)));
  const nul = text.indexOf('\0');
  if (nul >= 0) text = text.slice(0, nul);
  if (!text) return null;
  return { path: text, size, deletedAt };
}

/**
 * Of several trash records, the newest one for `path` written at or after
 * `since` (a minute's slack for clock rounding). same(a, b) compares paths the
 * platform's way. records: [{ path, deletedAt, ...anything }].
 * @template {{ path: string, deletedAt: number | null }} R
 * @param {Array<R | null>} records @param {string} path @param {number} since
 * @param {(a: string, b: string) => boolean} [same]
 * @returns {R | null}
 */
export function pickRecord(records, path, since, same = (a, b) => a === b) {
  /** @type {R | null} */
  let best = null;
  for (const r of records) {
    if (!r || !same(r.path, path)) continue;
    if (r.deletedAt != null && r.deletedAt < since - 60000) continue;
    if (!best || (r.deletedAt || 0) > (best.deletedAt || 0)) best = r;
  }
  return best;
}

/**
 * Could this .trashinfo file be the record for an item named `base`? The
 * desktop names it after the item, adding a number when the name is taken
 * (before or after the extension), so it starts with the name's stem.
 * Lets Purge read a handful of records instead of the whole Trash.
 * @param {string} file @param {string} base
 */
export function maybeTrashInfoFor(file, base) {
  const stem = base.replace(/(.)\.[^.]*$/, '$1');
  return file.endsWith('.trashinfo') && file.startsWith(stem);
}

/**
 * Could this Recycle Bin entry be the "$I" record for an item named `base`?
 * Windows names it $I plus six random characters plus the item's own
 * extension, so only records with the same extension need reading.
 * @param {string} file @param {string} base
 */
export function maybeRecycleInfoFor(file, base) {
  if (!file.startsWith('$I')) return false;
  /** @param {string} n */
  const ext = n => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i).toLowerCase() : ''; };
  return ext(file) === ext(base);
}
