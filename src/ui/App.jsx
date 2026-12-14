/* The React tree behind the Purge view. The view (src/view.js) owns all
   state and actions; render() passes it in and these components read it.
   Four screens: splash, onboarding, scanning, results. */

import { useLayoutEffect, useRef, useState } from 'react';
import { screenFor } from './model.js';
import { Splash } from './Splash.jsx';
import { Onboard } from './Onboard.jsx';
import { Scanning } from './Scanning.jsx';
import { Results } from './Results.jsx';

function widthClass(w) {
  if (w > 0 && w < 430) return 'is-narrow is-tight';
  if (w > 0 && w < 560) return 'is-narrow';
  return '';
}

export function App({ view }) {
  const screen = screenFor(view);
  const [size, setSize] = useState(() => widthClass(view.contentEl.clientWidth));

  // Pane width, not window width: Obsidian panes are often narrow on a wide screen.
  useLayoutEffect(() => {
    const el = view.contentEl;
    const ro = new ResizeObserver(() => setSize(widthClass(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);

  // A new screen starts at the top, with focus on its heading so keyboard and
  // screen-reader users land on it too. Not on first open: the pane may be
  // restoring in the background, and focus belongs where the user left it.
  const last = useRef(screen);
  useLayoutEffect(() => {
    view.contentEl.scrollTop = 0;
    if (last.current === screen) return;
    last.current = screen;
    view.contentEl.querySelector('[data-screen-title]')?.focus({ preventScroll: true });
  }, [view, screen]);

  // One-off focus a view action asked for (the note after a Trash run).
  useLayoutEffect(() => {
    if (!view.focusNext) return;
    const el = view.contentEl.querySelector(view.focusNext);
    view.focusNext = null;
    el?.focus({ preventScroll: true });
  });

  // After every commit the chart hosts are in place: let ECharts draw into them.
  useLayoutEffect(() => { view.drawCharts(); });

  return (
    <div className={`purge-app purge-on-${screen} ${size}`}>
      {screen === 'splash' && <Splash view={view} />}
      {screen === 'onboard' && <Onboard view={view} />}
      {screen === 'scan' && <Scanning view={view} />}
      {screen === 'results' && <Results view={view} narrow={size !== ''} />}
    </div>
  );
}
