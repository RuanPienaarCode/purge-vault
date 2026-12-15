/* The Purge mark: a broom inside a dashed orbit ring, sweeping small tiles
   (the same tiles as the disk map) out of the frame. Original artwork. All
   motion is CSS on transform/opacity and stops under prefers-reduced-motion,
   leaving the broom in its resting pose. */

import { h } from './dom.js';

const TILES = [
  { x: 112, y: 124, s: 9, c: 'cache' },
  { x: 124, y: 112, s: 7, c: 'deps' },
  { x: 120, y: 134, s: 6, c: 'vm' },
  { x: 134, y: 124, s: 5, c: 'archive' },
];

/* Bristle tufts, drawn from the band (the head's origin) down. x: where the
   tuft leaves the band; dx, dy: its tip. Each tuft swings on its own. */
const TUFTS = [
  { x: -10, dx: -13, dy: 34 },
  { x: 10, dx: 13, dy: 34 },
  { x: -5, dx: -6.5, dy: 39 },
  { x: 5, dx: 6.5, dy: 39 },
  { x: 0, dx: 0, dy: 41 },
];

/** @param {{ dx: number, dy: number }} t */
function tuft({ dx, dy }) {
  return `M-3.4 -3 L3.4 -3 L${dx + 5} ${dy - 3} Q${dx} ${dy + 3} ${dx - 5} ${dy - 3} Z`;
}

/**
 * size: 'sm' (brand chip, no ring or motion), 'md', 'lg', 'xl'.
 * launch: play the entrance (splash).
 * Decorative: the word "Purge" always sits beside it. (An aria-label here
 * would also trip Obsidian's tooltip code, which expects HTML elements.)
 * @param {{ size?: string, launch?: boolean }} props
 */
export function Logo({ size = 'md', launch = false }) {
  const small = size === 'sm';
  return h('span', { class: `purge-logo purge-logo-${size}${launch ? ' is-launch' : ''}`, 'aria-hidden': 'true' },
    h('svg', { class: 'purge-logo-svg', viewBox: '0 0 160 160', focusable: 'false' },
      !small && [
        h('circle', { class: 'purge-orb-disc', cx: '80', cy: '80', r: '58' }),
        h('g', { class: 'purge-orb-ring' },
          h('circle', { class: 'purge-orb-line', cx: '80', cy: '80', r: '72' }),
          h('circle', { class: 'purge-orb-dot', cx: '152', cy: '80', r: '4.5' })),
        h('circle', { class: 'purge-star', cx: '30', cy: '40', r: '1.6' }),
        h('circle', { class: 'purge-star purge-star-2', cx: '128', cy: '30', r: '1.3' }),
        h('circle', { class: 'purge-star purge-star-3', cx: '36', cy: '124', r: '1.4' }),
      ],
      h('g', { class: 'purge-dust' },
        TILES.map((t, i) => h('rect', { key: i, class: `purge-dust-tile purge-dust-${i} purge-fill-${t.c}`, x: t.x, y: t.y, width: t.s, height: t.s, rx: '1.6' }))),
      h('g', { class: 'purge-broom' },
        h('g', { class: 'purge-broom-sweep' },
          h('g', { transform: 'rotate(-30 80 80)' },
            // The stick is a curve so it can bow mid-sweep (CSS animates its d).
            h('path', { class: 'purge-broom-stick', d: 'M80 18 Q80 55 80 92' }),
            h('path', { class: 'purge-broom-grip', d: 'M80 18 Q80 55 80 92' }),
            h('g', { transform: 'translate(80 100)' },
              h('g', { class: 'purge-broom-head' },
                TUFTS.map((t, i) => h('g', { key: i, transform: `translate(${t.x} 0)` },
                  h('g', { class: `purge-tuft purge-tuft-${i}` },
                    h('path', { class: 'purge-tuft-hair', d: tuft(t) }),
                    h('path', { class: 'purge-tuft-line', d: `M0 2 L${t.dx * 0.9} ${t.dy - 5}` })))))),
            h('rect', { class: 'purge-broom-band', x: '68', y: '90', width: '24', height: '12', rx: '3' }))))));
}
