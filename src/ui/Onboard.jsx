/* Onboarding: "What do you want to scan?" One click on a place starts the
   scan. The whole-machine scan gets the big tile; code folders get their own
   group; "Other folder" opens a path box. */

import { useMemo, useState } from 'react';
import path from 'path';
import { HOME, PLATFORM, WORDS, locations, isDir, fullRealPath, tilde } from '../platform.js';
import { splitPlaces, iconFor, folderInput } from './model.js';
import { Logo } from './Logo.jsx';
import { Brand, Icon, Sky } from './parts.jsx';
import { DiskChips, LowDisk, TrashNote, History } from './cards.jsx';

function Tile({ loc, onPick, disabled }) {
  return (
    <button type="button" className="purge-tile" disabled={disabled} onClick={() => onPick(loc)}>
      <span className="purge-tile-ico"><Icon name={iconFor(loc)} /></span>
      <span>
        <b>{loc.label}</b>
        <small>{loc.code ? tilde(loc.roots[0]) : loc.hint || loc.roots.map(tilde).join(', ')}</small>
      </span>
    </button>
  );
}

export function Onboard({ view }) {
  const { main, places, code } = useMemo(() => splitPlaces(locations()), []);
  const [other, setOther] = useState(false);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const busy = view.trashing;
  const pick = loc => view.startScan(loc);

  const scanOther = () => {
    const p = folderInput(text, HOME, path);
    if (!p || !isDir(p)) { setErr('That folder does not exist.'); return; }
    setErr('');
    // Its real location: links resolved, the disk's own spelling and case, no trailing slash.
    const real = fullRealPath(p) || p.replace(/(.)[\\/]+$/, '$1');
    pick({ label: tilde(real), roots: [real] });
  };

  return (
    <section className="purge-screen purge-onboard" aria-labelledby="purge-t-onboard">
      <header className="purge-panel purge-hero purge-hero-sm">
        <Sky />
        <Brand>
          {view.root && <button type="button" className="purge-btn purge-btn-glass purge-btn-sm" onClick={() => view.backToResults()}>Back to results</button>}
        </Brand>
        <div className="purge-hero-in purge-fade">
          <div className="purge-hero-tx">
            <p className="purge-kicker purge-d0">Choose a place</p>
            <h1 id="purge-t-onboard" className="purge-d1" data-screen-title tabIndex={-1}>What do you want to scan?</h1>
            <p className="purge-lead purge-d2">Choose a place and Purge starts mapping it. You choose what moves to {WORDS.theTrash}.</p>
            <div className="purge-d3"><DiskChips disk={view.disk} used={false} /></div>
            <LowDisk disk={view.disk} />
          </div>
          <div className="purge-hero-mark purge-d3"><Logo size="md" /></div>
        </div>
      </header>

      <main className="purge-wrap purge-lift">
        <div className="purge-enter">
          <TrashNote view={view} />
          {main && (
            <button type="button" className="purge-tile-main purge-d0" disabled={busy} onClick={() => pick(main)}>
              <span className="purge-tile-ico"><Icon name={iconFor(main)} /></span>
              <span className="purge-tile-main-tx"><b>{main.label}</b><small>{main.hint}</small></span>
              <span className="purge-btn purge-btn-blue purge-go">Scan now</span>
            </button>
          )}
          <div className="purge-tiles purge-d1">
            {places.map(loc => <Tile key={loc.label} loc={loc} onPick={pick} disabled={busy} />)}
          </div>
          {code.length > 0 && (
            <>
              <h2 className="purge-grp purge-d2">Code projects <small>node_modules and build files</small></h2>
              <div className="purge-tiles purge-d2">
                {code.map(loc => <Tile key={loc.label} loc={loc} onPick={pick} disabled={busy} />)}
              </div>
            </>
          )}
          <div className="purge-tiles purge-d3">
            <button type="button" className={`purge-tile purge-tile-other${other ? ' is-open' : ''}`} disabled={busy} aria-expanded={other} onClick={() => setOther(!other)}>
              <span className="purge-tile-ico"><Icon name="folder-open" /></span>
              <span><b>Other folder…</b><small>Scan any folder you choose</small></span>
            </button>
          </div>
          {other && (
            <div className="purge-card purge-other">
              <label htmlFor="purge-other-path"><b>Scan a folder</b><span className="purge-sub">Paste a folder path, or drag a folder in from {WORDS.fileManager}.</span></label>
              <div className="purge-other-row">
                <input
                  id="purge-other-path" type="text" autoFocus autoComplete="off" spellCheck={false}
                  placeholder={PLATFORM === 'win32' ? '~\\Videos' : '~/Videos'}
                  value={text}
                  onChange={e => { setText(e.target.value); setErr(''); }}
                  onKeyDown={e => { if (e.key === 'Enter') scanOther(); }}
                  aria-invalid={err ? true : undefined}
                  aria-describedby={err ? 'purge-other-err' : undefined}
                />
                <button type="button" className="purge-btn purge-btn-blue" disabled={busy} onClick={scanOther}>Scan this folder</button>
              </div>
              {err && <p id="purge-other-err" className="purge-err" role="alert">{err}</p>}
            </div>
          )}
          <History view={view} />
          <p className="purge-foot-note">Items go to {WORDS.theTrash}. Nothing is deleted outright.</p>
        </div>
      </main>
    </section>
  );
}
