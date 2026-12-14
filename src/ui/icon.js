/* The ribbon / tab icon, registered with Obsidian's addIcon (a 100×100 box,
   drawn like lucide: round 2px strokes on a 24 grid, scaled up). Lucide's own
   broom is newer than the oldest Obsidian Purge supports, so Purge carries
   its own. */
// Obsidian adds the icon id as a class on the <svg>, so it must not match any
// styled class (`.purge-broom` is the animated logo and made the ribbon bounce).
export const BROOM_ICON = 'purge-ribbon-icon';
export const BROOM_SVG = '<g transform="scale(4.1667)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M20 3 13.4 10.6"/>'
  + '<path d="M10.4 8.6 16 13.4 14.6 15 9 10.2Z"/>'
  + '<path d="M9.4 10.6 3.5 15.5Q5.5 19.5 9.6 21.5L14.4 14.8"/>'
  + '<path d="M7.6 16.6 6 18.4M10.4 17.6 9.2 19.8"/>'
  + '<path d="M19 17h2M20 16v2"/>'
  + '</g>';
