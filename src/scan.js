/* The disk walker. Takes Node's fs and path as arguments so tests can run it
   against a temp folder and the plugin can hand it Electron's.

   Bounded by design: a fixed number of folder workers pull from a stack
   (depth-first, so the set of half-finished folders stays small), and each
   folder is summed and pruned the moment its last subfolder finishes. A
   whole-disk scan of over a million files keeps memory flat. */

import { classify, COLLAPSED, MARKERS, pruneChildren, linkParents } from './core.js';

/** Bytes actually used on disk (what `du` counts), falling back to the length. */
function onDisk(st) {
  return typeof st.blocks === 'number' && st.blocks >= 0 ? st.blocks * 512 : st.size;
}

export class ScanAborted extends Error {
  constructor() { super('Scan stopped'); this.name = 'ScanAborted'; }
}

/**
 * Walk `root` and return a size tree:
 *   { name, path, size, kind, isDir, mtime, files, children?, denied?, skipped?, markers?, apparent? }
 * size is what the disk holds (blocks), so a sparse file such as Docker.raw
 * counts what it really takes; apparent is its length when that is more.
 * `markers` lists project files seen in a folder (package.json, Cargo.toml…),
 * kept even when those small files are folded into "smaller items".
 * Stays on root's disk, never follows symlinks, counts hard links once, keeps
 * only the biggest children per folder (see pruneChildren), reports folders
 * macOS would not let it read, and does not descend into `skip` paths
 * (measured by `measure(path)` instead, when given).
 *
 * opts: { fs, path, signal?, onProgress?, keep?, minSize?, workers?, batch?, skip?: Set<string>, measure?: (p) => Promise<number> }
 * Returns { tree, stats: { files, dirs, bytes, denied: string[], deniedCount, ms } }.
 */
export function scan(root, opts) {
  const { fs, path, signal, onProgress, keep = 60, minSize = 1024 * 1024, workers = 12, batch = 64, skip = new Set(), measure } = opts;
  const t0 = Date.now();
  const seen = new Set();
  const stats = { files: 0, dirs: 0, bytes: 0, denied: [], deniedCount: 0, ms: 0 };
  let lastTick = 0;
  const tick = current => {
    if (!onProgress) return;
    const now = Date.now();
    if (now - lastTick < 120) return;
    lastTick = now;
    onProgress({ files: stats.files, dirs: stats.dirs, bytes: stats.bytes, current });
  };

  return new Promise((resolve, reject) => {
    let failed = false;
    const fail = e => { if (!failed) { failed = true; reject(e); } };
    const aborted = () => signal && signal.aborted;

    // The root may be a link to a folder (picked on purpose): follow it. Nothing under it is followed.
    fs.promises.stat(root).then(rootStat => {
      const name0 = path.basename(root) || root;
      if (!rootStat.isDirectory()) {
        const tree = { name: name0, path: root, isDir: false, kind: classify(name0, false), size: onDisk(rootStat), mtime: rootStat.mtimeMs, files: 1 };
        stats.ms = Date.now() - t0;
        return resolve({ tree: linkParents(tree), stats });
      }
      const dev = rootStat.dev;
      const mk = (p, name, st, parent) => ({ name, path: p, isDir: true, kind: classify(name, true), size: onDisk(st), mtime: st.mtimeMs, files: 0, children: [], _kids: [], _pending: 0, _listed: false, _parent: parent });
      const top = mk(root, name0, rootStat, null);
      const stack = [top];
      let active = 0;

      const finish = node => {
        while (node && node._listed && node._pending === 0) {
          for (const k of node._kids) {
            node.size += k.size;
            node.files += k.files || 0;
            if (k.denied || k.hasDenied) node.hasDenied = true;
            if (k.mtime > node.mtime) node.mtime = k.mtime; // newest change anywhere inside
          }
          node.children = COLLAPSED.has(node.kind) ? [] : pruneChildren(node._kids, { keep, minSize });
          const parent = node._parent;
          delete node._kids; delete node._pending; delete node._listed; delete node._parent;
          if (!parent) {
            stats.ms = Date.now() - t0;
            if (onProgress) onProgress({ files: stats.files, dirs: stats.dirs, bytes: stats.bytes, current: null, done: true });
            resolve({ tree: linkParents(node), stats });
            return;
          }
          parent._kids.push(node);
          parent._pending--;
          node = parent;
        }
      };

      const processDir = async node => {
        if (skip.has(node.path)) {
          node.skipped = true;
          if (measure) { try { node.size = await measure(node.path); } catch { /* leave the folder's own size */ } }
          node._listed = true;
          return;
        }
        let ents;
        try {
          ents = await fs.promises.readdir(node.path, { withFileTypes: true });
        } catch {
          node.denied = true;
          stats.deniedCount++;
          if (stats.denied.length < 300) stats.denied.push(node.path);
          node._listed = true;
          return;
        }
        stats.dirs++;
        tick(node.path);
        for (let i = 0; i < ents.length; i += batch) {
          if (aborted()) throw new ScanAborted();
          const slice = ents.slice(i, i + batch);
          const sts = await Promise.all(slice.map(e => fs.promises.lstat(path.join(node.path, e.name)).catch(() => null)));
          sts.forEach((s, j) => {
            if (!s || s.isSymbolicLink()) return;
            const name = slice[j].name;
            const cp = path.join(node.path, name);
            if (s.isDirectory()) {
              if (s.dev !== dev) return; // another disk or volume
              node._pending++;
              stack.push(mk(cp, name, s, node));
              return;
            }
            if (MARKERS.has(name)) (node.markers || (node.markers = [])).push(name);
            if (s.nlink > 1) {
              const id = `${s.dev}:${s.ino}`;
              if (seen.has(id)) return;
              seen.add(id);
            }
            const size = onDisk(s);
            stats.files++;
            stats.bytes += size;
            const kid = { name, path: cp, isDir: false, kind: classify(name, false), size, mtime: s.mtimeMs, files: 1 };
            if (s.size > size) kid.apparent = s.size; // sparse (Docker.raw): the length is more than the disk holds
            node._kids.push(kid);
          });
        }
        node._listed = true;
      };

      const pump = () => {
        if (failed) return;
        if (aborted()) return fail(new ScanAborted());
        while (active < workers && stack.length) {
          const node = stack.pop();
          active++;
          processDir(node).then(() => {
            active--;
            finish(node);
            pump();
          }, fail);
        }
      };
      pump();
    }, fail);
  });
}
