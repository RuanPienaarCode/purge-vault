/* Splash, first run only: the mark sweeps in, then the onboarding screen
   follows on its own (or straight away with Get started). */

import { useEffect } from 'react';
import { WORDS } from '../platform.js';
import { Logo } from './Logo.jsx';
import { Sky, reducedMotion } from './parts.jsx';

export function Splash({ view }) {
  useEffect(() => {
    const t = window.setTimeout(() => view.dismissSplash(), reducedMotion() ? 1500 : 2800);
    return () => window.clearTimeout(t);
  }, [view]);

  return (
    <section className="purge-screen purge-splash purge-panel" aria-labelledby="purge-t-splash">
      <Sky />
      <div className="purge-splash-in purge-fade">
        <Logo size="xl" launch />
        <h1 id="purge-t-splash" className="purge-splash-word purge-d2" data-screen-title tabIndex={-1}>Purge</h1>
        <p className="purge-splash-tag purge-d3">See what is filling your disk, then clear it.</p>
        <div className="purge-d4">
          <button type="button" className="purge-btn purge-btn-blue" onClick={() => view.dismissSplash()}>Get started</button>
        </div>
        <p className="purge-splash-note purge-d5">Items go to {WORDS.theTrash}. Nothing is deleted outright.</p>
      </div>
    </section>
  );
}
