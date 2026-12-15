/* What running apps have open on Linux, read straight from /proc: each
   process's open files (fd/), working folder (cwd), mapped files (maps) and
   the files named on its command line (cmdline).
   Takes fs and path as arguments so tests can point it at a fake /proc.
   Only your own processes are readable, the same as lsof without sudo. */

/**
 * Resolves to [{ path, app }] or null when /proc can't be read at all (then
 * Purge moves nothing rather than guess).
 * @param {{ fs: typeof import('fs'), path: typeof import('path'), root?: string }} opts
 * @returns {Promise<import('./types.js').OpenFile[] | null>}
 */
export async function procOpenFiles({ fs, path, root = '/proc' }) {
  /** @type {string[]} */
  let pids;
  try {
    pids = (await fs.promises.readdir(root)).filter(n => /^\d+$/.test(n));
  } catch {
    return null;
  }
  if (!pids.length) return null;
  /** @type {import('./types.js').OpenFile[]} */
  const out = [];
  /** @param {string} p @param {string} app */
  const add = (p, app) => { if (typeof p === 'string' && p.startsWith('/')) out.push({ path: p.replace(/ \(deleted\)$/, ''), app }); };
  await Promise.all(pids.map(async pid => {
    const dir = path.join(root, pid);
    let app = '';
    try { app = (await fs.promises.readFile(path.join(dir, 'comm'), 'utf8')).trim(); } catch { return; } // gone, or not ours
    try { add(await fs.promises.readlink(path.join(dir, 'cwd')), app); } catch { /* not readable */ }
    try {
      for (const fd of await fs.promises.readdir(path.join(dir, 'fd'))) {
        try { add(await fs.promises.readlink(path.join(dir, 'fd', fd)), app); } catch { /* closed meanwhile */ }
      }
    } catch { /* not ours */ }
    try {
      // The command line, argument by argument: a program started on a file (node …/app/server.mjs) uses that folder.
      const cmd = await fs.promises.readFile(path.join(dir, 'cmdline'), 'utf8');
      for (const arg of cmd.split('\0')) add(arg, app);
    } catch { /* gone, or not ours */ }
    try {
      const maps = await fs.promises.readFile(path.join(dir, 'maps'), 'utf8');
      const seen = new Set();
      for (const line of maps.split('\n')) {
        const i = line.indexOf(' /');
        if (i < 0) continue;
        const p = line.slice(i + 1).trim();
        if (!seen.has(p)) { seen.add(p); add(p, app); }
      }
    } catch { /* not ours */ }
  }));
  return out;
}
