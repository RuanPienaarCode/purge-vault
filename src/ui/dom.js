/* A tiny element builder for the screens, in place of React. h() describes
   elements; render() brings a container's DOM in line with a description,
   reusing the elements already there (matched by key, else by position) so
   focus, scroll, entrance animations and checkbox state survive a redraw.

   Props: `class`, `style` (custom properties only: { '--x': v }), `on<Event>`
   handlers, `checked` / `value` / `indeterminate` (set as properties), any
   other attribute. `key` matches an element across redraws. Hooks:
   `$mount(el)` after the element is first in place, `$update(el)` after each
   later redraw, `$unmount(el)` when it goes; `$keep: true` leaves its
   children to the hooks. A real Node as a child is placed as it is. */

const SVG_NS = 'http://www.w3.org/2000/svg';
const ALIASES = { className: 'class', htmlFor: 'for', tabIndex: 'tabindex', autoComplete: 'autocomplete', spellCheck: 'spellcheck', viewBox: 'viewBox' };
const PROPS = new Set(['checked', 'value', 'indeterminate']);

function flatten(list, out = []) {
  for (const c of list) {
    if (Array.isArray(c)) flatten(c, out);
    else out.push(c == null || c === false || c === true ? null : c);
  }
  return out;
}

export function h(tag, props, ...children) {
  const p = props || {};
  return { tag, props: p, key: p.key == null ? null : String(p.key), children: flatten(children) };
}

const isText = v => typeof v === 'string' || typeof v === 'number';
const isNode = v => v != null && typeof v === 'object' && typeof v.nodeType === 'number';

function make(tag, svg) {
  // Obsidian's global helpers: they create in the main window's document.
  return svg ? createSvg(tag) : createEl(tag);
}

function setAttr(el, name, v) {
  if (v == null || (v === false && !/^(aria|data)-/.test(name))) el.removeAttribute(name);
  else el.setAttribute(name, v === true && !/^(aria|data)-/.test(name) ? '' : String(v));
}

/** One handler per event type, as an element property, so it goes with the element. */
function listen(el, type, fn) {
  el[`on${type}`] = fn || null;
}

function applyProps(el, next, prev) {
  for (const name of Object.keys(prev)) {
    if (name in next || name === 'key' || name.startsWith('$')) continue;
    if (/^on[A-Z]/.test(name)) { listen(el, name.slice(2).toLowerCase(), null); continue; }
    if (name === 'style') { for (const k of Object.keys(prev.style || {})) el.style.removeProperty(k); continue; }
    if (PROPS.has(name)) { el[name] = name === 'value' ? '' : false; continue; }
    el.removeAttribute(ALIASES[name] || name);
  }
  for (const [name, v] of Object.entries(next)) {
    if (name === 'key' || name.startsWith('$')) continue;
    if (/^on[A-Z]/.test(name)) { listen(el, name.slice(2).toLowerCase(), v); continue; }
    if (name === 'style') {
      const was = prev.style || {};
      for (const k of Object.keys(was)) if (!(v && k in v)) el.style.removeProperty(k);
      for (const [k, val] of Object.entries(v || {})) if (k.startsWith('--') && val != null && el.style.getPropertyValue(k) !== String(val)) el.style.setProperty(k, String(val));
      continue;
    }
    if (PROPS.has(name)) {
      if (name === 'value') { if (el.value !== String(v ?? '')) el.value = String(v ?? ''); } else el[name] = !!v;
      continue;
    }
    const attr = ALIASES[name] || name;
    if (prev[name] !== v || !(name in prev)) setAttr(el, attr, v);
  }
}

function removeNode(node, queue) {
  unmountTree(node, queue);
  node.remove();
}

/** Run every $unmount below (and at) `node`, children first. */
function unmountTree(node, queue) {
  if (!node.__v || node.__real) return;
  for (const r of node.__kids || []) if (r && r.node) unmountTree(r.node, queue);
  const fn = node.__v.props.$unmount;
  if (fn) queue.push(() => fn(node));
}

function create(v, svg, queue) {
  if (isText(v)) return activeDocument.createTextNode(String(v));
  if (isNode(v)) { v.__real = true; return v; }
  const inSvg = svg || v.tag === 'svg';
  const el = make(v.tag, inSvg);
  el.__v = v;
  applyProps(el, v.props, {});
  if (!v.props.$keep) el.__kids = patchChildren(el, v.children, [], inSvg && v.tag !== 'foreignObject', queue);
  if (v.props.$mount) queue.push(() => v.props.$mount(el));
  return el;
}

function same(old, v) {
  if (!old) return false;
  if (isText(v)) return old.text;
  if (isNode(v)) return old.node === v;
  return !!(old.v && old.v.tag === v.tag && old.v.key === v.key);
}

/**
 * Bring `parent`'s children in line with `vs`, given the records of what
 * the last pass put there. Returns the new records.
 */
function patchChildren(parent, vs, olds, svg, queue) {
  const byKey = new Map();
  const loose = [];
  for (const r of olds) {
    if (r && r.v && r.v.key != null) byKey.set(r.v.key, r);
    else loose.push(r);
  }
  const used = new Set();
  const recs = [];
  let at = 0;
  for (const v of vs) {
    let old = null;
    if (v != null && !isText(v) && !isNode(v) && v.key != null) old = byKey.get(v.key) || null;
    else old = loose[at++] || null;
    if (v == null) { recs.push(null); continue; }
    let node;
    if (same(old, v) && !used.has(old)) {
      used.add(old);
      node = old.node;
      if (isText(v)) { if (node.data !== String(v)) node.data = String(v); } else if (!isNode(v)) update(node, v, svg, queue);
    } else node = create(v, svg, queue);
    recs.push({ v: isText(v) || isNode(v) ? null : v, text: isText(v), node });
  }
  for (const r of olds) if (r && r.node && !used.has(r)) { if (r.node.__real) r.node.remove(); else removeNode(r.node, queue); }
  // Order the DOM as described, moving only what is out of place.
  let cursor = parent.firstChild;
  for (const r of recs) {
    if (!r) continue;
    if (r.node === cursor) cursor = cursor.nextSibling;
    else parent.insertBefore(r.node, cursor);
  }
  return recs;
}

function update(el, v, svg, queue) {
  const prev = el.__v;
  el.__v = v;
  applyProps(el, v.props, prev.props);
  const inSvg = svg || v.tag === 'svg';
  if (!v.props.$keep) el.__kids = patchChildren(el, v.children, el.__kids || [], inSvg && v.tag !== 'foreignObject', queue);
  if (v.props.$update) queue.push(() => v.props.$update(el, prev.props));
}

/** Make `container` hold exactly `vnodes` (a vnode or an array), then run the hooks. */
export function render(container, vnodes) {
  const queue = [];
  container.__kids = patchChildren(container, flatten([vnodes]), container.__kids || [], false, queue);
  for (const fn of queue) fn();
}

/** Take everything render() put in `container` away, running $unmount hooks. */
export function unmount(container) {
  render(container, []);
}

export { SVG_NS };
