/* Small pieces the screens share. Dynamic values reach CSS only as custom
   properties (vars()), never as inline styles. */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { setIcon } from 'obsidian';
import { formatBytes } from '../core.js';
import { easeOut } from './model.js';
import { Logo } from './Logo.jsx';

export function plural(n, w) { return `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`; }

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A style object holding only CSS custom properties (keys start with --). */
export function vars(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (k.startsWith('--') && v != null) out[k] = String(v);
  return out;
}

/** A lucide icon through Obsidian's setIcon (names checked against the bundled set). */
export function Icon({ name, className = '' }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.empty();
    setIcon(el, name);
  }, [name]);
  return <span ref={ref} className={`purge-icon ${className}`} aria-hidden="true" />;
}

/**
 * Hosts one of the view's long-lived ECharts containers. The container moves
 * between renders instead of being rebuilt, so the chart animates changes.
 */
export function ChartHost({ host }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (ref.current && host.parentElement !== ref.current) ref.current.appendChild(host);
  });
  return <div ref={ref} className="purge-chart-slot" />;
}

/** Checkbox whose indeterminate state follows a prop. */
export function CheckBox({ indeterminate = false, className = '', ...rest }) {
  const ref = useRef(null);
  useLayoutEffect(() => { if (ref.current) ref.current.indeterminate = indeterminate; }, [indeterminate]);
  return <input ref={ref} type="checkbox" className={className} {...rest} />;
}

/** The moving glow and rising sparks behind the dark panels. Decoration only. */
export function Sky() {
  return (
    <>
      <div className="purge-aurora" aria-hidden="true"><i className="purge-aurora-a" /><i className="purge-aurora-b" /></div>
      <div className="purge-sparks" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
    </>
  );
}

/** The top line of a dark panel: the small mark and name, plus whatever goes right. */
export function Brand({ children }) {
  return (
    <div className="purge-topline">
      <span className="purge-brand"><Logo size="sm" />Purge</span>
      <span className="purge-topline-right">{children}</span>
    </div>
  );
}

/** A byte count that counts up to its value (straight to it under reduced motion). */
export function CountUp({ value, ms = 1200 }) {
  const [shown, setShown] = useState(reducedMotion() ? value : 0);
  const from = useRef(shown);
  useEffect(() => {
    if (reducedMotion()) { setShown(value); from.current = value; return undefined; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = now => {
      const v = a + (value - a) * easeOut((now - start) / ms);
      setShown(v);
      from.current = v;
      if (now - start < ms) raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    // Frames stop while the window is hidden; land on the real number anyway.
    const done = window.setTimeout(() => { setShown(value); from.current = value; }, ms + 60);
    return () => { window.cancelAnimationFrame(raf); window.clearTimeout(done); };
  }, [value, ms]);
  return <>{formatBytes(Math.round(shown))}</>;
}
