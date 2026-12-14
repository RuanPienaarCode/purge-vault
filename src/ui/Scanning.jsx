/* Scanning: live file count, bytes, time and the folder being read. The
   scanner can't know the total ahead, so the bars say "busy", not percent. */

import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../core.js';
import { tailPath } from './model.js';
import { tilde } from '../platform.js';
import { Logo } from './Logo.jsx';
import { Sky } from './parts.jsx';

const BARS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function elapsed(secs) {
  if (secs < 60) return `${secs} s`;
  return `${Math.floor(secs / 60)} min ${secs % 60} s`;
}

export function Scanning({ view }) {
  const s = view.scanning;
  const p = view.progress || { files: 0, bytes: 0, current: '' };
  const [now, setNow] = useState(() => Date.now());
  // Screen readers hear the count every 10 s, not every tick.
  const [said, setSaid] = useState('Scan started.');
  const ticks = useRef(0);
  useEffect(() => {
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (++ticks.current % 20 === 0) setSaid(`${(view.progress?.files || 0).toLocaleString('en-US')} files counted so far.`);
    }, 500);
    return () => window.clearInterval(t);
  }, [view]);
  const secs = Math.max(0, Math.floor((now - (s?.started || now)) / 1000));

  return (
    <section className="purge-screen purge-scan purge-panel" aria-labelledby="purge-t-scan">
      <Sky />
      <div className="purge-scan-in">
        <Logo size="lg" />
        <h1 id="purge-t-scan" data-screen-title tabIndex={-1}>Scanning {s?.label}</h1>
        <div className="purge-count" aria-hidden="true">{p.files.toLocaleString('en-US')}</div>
        <div className="purge-count-l" aria-hidden="true">files counted</div>
        <p className="purge-sr" role="status">{said}</p>
        <div className="purge-wave" aria-hidden="true">
          {BARS.map(n => <i key={n} className={`purge-n${n}`} />)}
        </div>
        <div className="purge-chips" aria-hidden="true">
          <span className="purge-chip"><b>{formatBytes(p.bytes)}</b> scanned</span>
          <span className="purge-chip"><b>{elapsed(secs)}</b> elapsed</span>
        </div>
        <div className="purge-pathpill" title={p.current ? tilde(p.current) : undefined}>
          {p.current ? `Now in ${tailPath(tilde(p.current))}` : 'Starting'}
        </div>
        <button type="button" className="purge-btn purge-btn-glass" onClick={() => view.stopScan()}>Stop</button>
      </div>
    </section>
  );
}
