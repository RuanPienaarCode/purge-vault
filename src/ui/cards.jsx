/* Cards both onboarding and results show: disk chips, the note after a
   Trash run, and the restore history. */

import path from 'path';
import { Notice } from 'obsidian';
import { formatBytes, ago } from '../core.js';
import { WORDS, PLATFORM, tilde, openTrash, openPrivacySettings } from '../platform.js';
import { plural } from './parts.jsx';

const HISTORY_LIMIT = 10;

/**
 * Free / used / total chips for the dark panels. Given `found`, they double
 * as the key to the disk meter beneath: a swatch per segment, plus a chip
 * for the part found to review.
 */
export function DiskChips({ disk, used = true, found = null }) {
  if (!disk) return <div className="purge-chips"><span className="purge-chip">Disk size unknown</span></div>;
  const key = found != null;
  const low = disk.total > 0 && disk.free / disk.total < 0.05;
  return (
    <div className={`purge-chips${low ? ' is-low' : ''}`}>
      <span className="purge-chip">{key && <i className="purge-key is-free" />}<b>{formatBytes(disk.free)}</b> free</span>
      {used && <span className="purge-chip">{key && <i className="purge-key is-used" />}<b>{formatBytes(disk.used)}</b> used</span>}
      {key && found > 0 && <span className="purge-chip"><i className="purge-key is-review" /><b>{formatBytes(found)}</b> of it to review</span>}
      <span className="purge-chip">of <b>{formatBytes(disk.total)}</b></span>
    </div>
  );
}

export function LowDisk({ disk }) {
  if (!disk || !(disk.total > 0) || disk.free / disk.total >= 0.05) return null;
  return <p className="purge-low">Your disk is almost full. Below about 5% free, {WORDS.os} slows down and apps can fail to save.</p>;
}

/** What the last Trash run did, with Open and Empty buttons. */
export function TrashNote({ view }) {
  const r = view.result;
  if (!r) return null;
  return (
    <section className="purge-card purge-note" role="status" tabIndex={-1}>
      <p className="purge-note-text">
        {r.moved
          ? `Moved ${plural(r.moved, 'item')} (${formatBytes(r.bytes)}) to ${WORDS.theTrash}. Empty ${WORDS.theTrash} to free the space.`
          : 'Nothing was moved.'}
      </p>
      {r.moved > 0 && (
        <div className="purge-note-btns">
          <button type="button" className="purge-btn purge-btn-sm" onClick={() => { openTrash().catch(() => new Notice(`Could not open ${WORDS.theTrash}.`)); }}>Open {WORDS.trash}</button>
          <button type="button" className="purge-btn purge-btn-sm" onClick={() => view.emptyTrash()}>Empty {WORDS.trash}…</button>
        </div>
      )}
      {r.failed.length > 0 && (
        <ul className="purge-note-failed">
          {r.failed.map(f => <li key={f.path}>Could not move {tilde(f.path)}: {f.error}</li>)}
        </ul>
      )}
    </section>
  );
}

/** How the scan went, and the Full Disk Access hint when macOS hid folders. */
export function ScanNote({ view, boxed = false }) {
  const s = view.stats;
  if (!s) return null;
  return (
    <div className={`purge-scan-note${boxed ? ' purge-card is-boxed' : ''}`}>
      <span>
        {`${s.label}: ${plural(s.files, 'file')} in ${Math.max(1, Math.round(s.ms / 1000))} s.`}
        {s.deniedCount > 0 && ` ${WORDS.os} would not let Obsidian read ${plural(s.deniedCount, 'folder')}, so some sizes are low.`}
      </span>
      {s.deniedCount > 0 && PLATFORM === 'darwin' && (
        <button type="button" className="purge-btn purge-btn-sm" onClick={() => openPrivacySettings()}>Allow Full Disk Access</button>
      )}
    </div>
  );
}

/**
 * After a whole-Mac scan: the used space the scan could not account for,
 * what likely hides in it, and how to give Obsidian Full Disk Access.
 */
export function BlindSpot({ view }) {
  const b = view.blind;
  if (!b) return null;
  return (
    <section className="purge-card purge-blind" aria-labelledby="purge-t-blind">
      <h2 id="purge-t-blind">Can&apos;t see <span className="purge-num">{formatBytes(b.size)}</span></h2>
      <p className="purge-sub">
        {`${WORDS.os} reports ${formatBytes(view.disk.used)} used, but this scan could only measure ${formatBytes(view.disk.used - b.size)}. Part of the gap is ${WORDS.os} itself (the system, swap and local Time Machine snapshots) and folders outside your home.`}
        {b.fda ? ' Obsidian already has Full Disk Access, so no folder in your home was hidden.' : ' The rest is folders macOS hides from Obsidian.'}
      </p>
      {!b.fda && (
        <>
          {b.hidden.length > 0 && <p className="purge-blind-list"><b>Hidden here:</b> {b.hidden.join(', ')}.</p>}
          <p className="purge-blind-list"><b>Often hidden:</b> iPhone backups (MobileSync), the Photos library, Chrome, Brave, Edge and Discord data, and iCloud Drive files kept on this Mac (CloudDocs).</p>
          <div className="purge-blind-do">
            <p>{b.steps}</p>
            {PLATFORM === 'darwin' && <button type="button" className="purge-btn purge-btn-sm" onClick={() => openPrivacySettings()}>Open Full Disk Access</button>}
          </div>
        </>
      )}
    </section>
  );
}

/** Recently moved to the Trash, each with Restore. */
export function History({ view }) {
  const h = view.myHistory;
  if (!h.length) return null;
  const shown = view.historyAll ? h : h.slice(0, HISTORY_LIMIT);
  return (
    <section className="purge-card" aria-labelledby="purge-t-hist">
      <h2 id="purge-t-hist">Recently moved to {WORDS.theTrash}</h2>
      <p className="purge-sub">Put any of these back where they came from. Once {WORDS.theTrash} is emptied they can&apos;t be restored.</p>
      <ul className="purge-hist">
        {shown.map(e => (
          <li key={e.id || e.path + e.at}>
            <span className="purge-hist-tx">
              <b>{path.basename(e.path)}</b>
              <small>{`${tilde(path.dirname(e.path))} · ${ago(e.at)}`}</small>
            </span>
            <b className="purge-num">{formatBytes(e.size)}</b>
            {e.trashPath
              ? <button type="button" className="purge-btn purge-btn-sm" disabled={!!e.busy} aria-label={`Restore ${path.basename(e.path)}`} onClick={() => view.restore(e)}>{e.busy ? 'Restoring…' : 'Restore'}</button>
              : <small className="purge-hist-manual">Put back from {WORDS.theTrash} in {WORDS.fileManager}</small>}
            {e.error && <span className="purge-hist-error" role="alert">{e.error}</span>}
          </li>
        ))}
      </ul>
      {h.length > HISTORY_LIMIT && (
        <button type="button" className="purge-link" onClick={() => { view.historyAll = !view.historyAll; view.render(); }}>
          {view.historyAll ? 'Show fewer' : `Show all ${h.length}`}
        </button>
      )}
    </section>
  );
}
