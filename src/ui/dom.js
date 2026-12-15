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
/** @type {Record<string, string>} */
const ALIASES = { className: 'class', htmlFor: 'for', tabIndex: 'tabindex', autoComplete: 'autocomplete', spellCheck: 'spellcheck', viewBox: 'viewBox' };
const PROPS = new Set(['checked', 'value', 'indeterminate']);

/**
 * @typedef {(el: Element, prev?: Props) => void} Hook
 * @typedef {{ [name: string]: unknown, key?: string | number | null, $mount?: Hook, $update?: Hook, $unmount?: Hook, $keep?: boolean }} Props
 * @typedef {{ tag: string, props: Props, key: string | null, children: Child[] }} VNode
 * @typedef {string | number | Node | VNode | null} Child
 * @typedef {Child | boolean | undefined | ChildList} ChildArg
 * @typedef {ChildArg[]} ChildList
 * @typedef {{ v: VNode | null, text: boolean, node: Node } | null} Rec
 */

/** The description each element was last brought in line with. @type {WeakMap<Node, VNode>} */
const described = new WeakMap();
/** What the last pass put in each element (or container). @type {WeakMap<Node, Rec[]>} */
const placed = new WeakMap();
/** Real nodes handed in as children: placed as they are, never patched or torn down. @type {WeakSet<Node>} */
const real = new WeakSet();

/** The props an element was last drawn with (hooks read their own extra props here). @param {Node} el @returns {Props} */
export function propsOf(el) {
  return described.get(el)?.props || {};
}

/** @param {ChildArg[]} list @param {Child[]} [out] @returns {Child[]} */
function flatten(list, out = []) {
  for (const c of list) {
    if (Array.isArray(c)) flatten(c, out);
    // As React: nothing for null, booleans and the empty string (each keeps its slot).
    else out.push(c == null || c === false || c === true || c === '' ? null : c);
  }
  return out;
}

/** @param {string} tag @param {Props | null} [props] @param {...ChildArg} children @returns {VNode} */
export function h(tag, props, ...children) {
  const p = props || {};
  return { tag, props: p, key: p.key == null ? null : String(p.key), children: flatten(children) };
}

/** @param {Child} v @returns {v is string | number} */
const isText = v => typeof v === 'string' || typeof v === 'number';
/** @param {Child} v @returns {v is Node} */
const isNode = v => v != null && typeof v === 'object' && 'nodeType' in v && typeof v.nodeType === 'number';

/** @param {string} tag @param {boolean} svg @returns {Element} */
function make(tag, svg) {
  // Obsidian's global helpers: they create in the main window's document.
  return svg ? createSvg(/** @type {keyof SVGElementTagNameMap} */ (tag)) : createEl(/** @type {keyof HTMLElementTagNameMap} */ (tag));
}

/** @param {Element} el @param {string} name @param {unknown} v */
function setAttr(el, name, v) {
  if (v == null || (v === false && !/^(aria|data)-/.test(name))) el.removeAttribute(name);
  else el.setAttribute(name, v === true && !/^(aria|data)-/.test(name) ? '' : text(v));
}

/** A prop's value as attribute text: strings, numbers and booleans as they are. @param {unknown} v */
const text = v => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');

/** One handler per event type, as an element property, so it goes with the element. @param {Element} el @param {string} type @param {unknown} fn */
function listen(el, type, fn) {
  Reflect.set(el, `on${type}`, typeof fn === 'function' ? fn : null);
}

/** @param {unknown} v @returns {Record<string, unknown>} */
const styleOf = v => (typeof v === 'object' && v !== null ? /** @type {Record<string, unknown>} */ (v) : {});

/** @param {Element} el @returns {CSSStyleDeclaration | null} */
const inline = el => (el instanceof HTMLElement || el instanceof SVGElement ? el.style : null);

/** @param {Element} el @param {Props} next @param {Props} prev */
function applyProps(el, next, prev) {
  const css = inline(el);
  for (const name of Object.keys(prev)) {
    if (name in next || name === 'key' || name.startsWith('$')) continue;
    if (/^on[A-Z]/.test(name)) { listen(el, name.slice(2).toLowerCase(), null); continue; }
    if (name === 'style') { for (const k of Object.keys(styleOf(prev.style))) css?.removeProperty(k); continue; }
    if (PROPS.has(name)) { Reflect.set(el, name, name === 'value' ? '' : false); continue; }
    el.removeAttribute(ALIASES[name] || name);
  }
  for (const [name, v] of Object.entries(next)) {
    if (name === 'key' || name.startsWith('$')) continue;
    if (/^on[A-Z]/.test(name)) { listen(el, name.slice(2).toLowerCase(), v); continue; }
    if (name === 'style') {
      const was = styleOf(prev.style), now = styleOf(v);
      for (const k of Object.keys(was)) if (!(v && k in now)) css?.removeProperty(k);
      for (const [k, val] of Object.entries(now)) if (k.startsWith('--') && val != null && css && css.getPropertyValue(k) !== text(val)) css.setProperty(k, text(val));
      continue;
    }
    if (PROPS.has(name)) {
      if (name === 'value') {
        // As React: the property, and the attribute kept in step with it.
        const value = text(v);
        if (el instanceof HTMLInputElement && el.value !== value) el.value = value;
        if (el.getAttribute('value') !== value) el.setAttribute('value', value);
      } else Reflect.set(el, name, !!v);
      continue;
    }
    const attr = ALIASES[name] || name;
    if (prev[name] !== v || !(name in prev)) setAttr(el, attr, v);
  }
}

/** @param {Node} node @param {Array<() => void>} queue */
function removeNode(node, queue) {
  unmountTree(node, queue);
  node.parentNode?.removeChild(node);
}

/** Run every $unmount below (and at) `node`, children first. @param {Node} node @param {Array<() => void>} queue */
function unmountTree(node, queue) {
  const v = described.get(node);
  if (!v || real.has(node)) return;
  for (const r of placed.get(node) || []) if (r && r.node) unmountTree(r.node, queue);
  const fn = v.props.$unmount;
  if (fn && node instanceof Element) queue.push(() => fn(node));
}

/** @param {string | number | Node | VNode} v @param {boolean} svg @param {Array<() => void>} queue @returns {Node} */
function create(v, svg, queue) {
  if (isText(v)) return activeDocument.createTextNode(String(v));
  if (isNode(v)) { real.add(v); return v; }
  const inSvg = svg || v.tag === 'svg';
  const el = make(v.tag, inSvg);
  described.set(el, v);
  applyProps(el, v.props, {});
  if (!v.props.$keep) placed.set(el, patchChildren(el, v.children, [], inSvg && v.tag !== 'foreignObject', queue));
  const mount = v.props.$mount;
  if (mount) queue.push(() => mount(el));
  return el;
}

/** @param {Rec} old @param {string | number | Node | VNode} v */
function same(old, v) {
  if (!old) return false;
  if (isText(v)) return old.text;
  if (isNode(v)) return old.node === v;
  return !!(old.v && old.v.tag === v.tag && old.v.key === v.key);
}

/**
 * Bring `parent`'s children in line with `vs`, given the records of what
 * the last pass put there. Returns the new records.
 * @param {Node} parent @param {Child[]} vs @param {Rec[]} olds @param {boolean} svg @param {Array<() => void>} queue
 * @returns {Rec[]}
 */
function patchChildren(parent, vs, olds, svg, queue) {
  /** @type {Map<string, Rec>} */
  const byKey = new Map();
  /** @type {Rec[]} */
  const loose = [];
  for (const r of olds) {
    if (r && r.v && r.v.key != null) byKey.set(r.v.key, r);
    else loose.push(r);
  }
  /** @type {Set<Rec>} */
  const used = new Set();
  /** @type {Rec[]} */
  const recs = [];
  let at = 0;
  for (const v of vs) {
    /** @type {Rec} */
    let old = null;
    if (v != null && !isText(v) && !isNode(v) && v.key != null) old = byKey.get(v.key) || null;
    else old = loose[at++] || null;
    if (v == null) { recs.push(null); continue; }
    /** @type {Node} */
    let node;
    if (old && same(old, v) && !used.has(old)) {
      used.add(old);
      node = old.node;
      if (isText(v)) { if (node instanceof Text && node.data !== String(v)) node.data = String(v); } else if (!isNode(v) && node instanceof Element) update(node, v, svg, queue);
    } else node = create(v, svg, queue);
    recs.push({ v: isText(v) || isNode(v) ? null : v, text: isText(v), node });
  }
  for (const r of olds) if (r && r.node && !used.has(r)) { if (real.has(r.node)) r.node.parentNode?.removeChild(r.node); else removeNode(r.node, queue); }
  // Order the DOM as described, moving only what is out of place.
  let cursor = parent.firstChild;
  for (const r of recs) {
    if (!r) continue;
    if (r.node === cursor) cursor = cursor.nextSibling;
    else parent.insertBefore(r.node, cursor);
  }
  return recs;
}

/** @param {Element} el @param {VNode} v @param {boolean} svg @param {Array<() => void>} queue */
function update(el, v, svg, queue) {
  const prev = described.get(el) || v;
  described.set(el, v);
  applyProps(el, v.props, prev.props);
  const inSvg = svg || v.tag === 'svg';
  if (!v.props.$keep) placed.set(el, patchChildren(el, v.children, placed.get(el) || [], inSvg && v.tag !== 'foreignObject', queue));
  const hook = v.props.$update;
  if (hook) queue.push(() => hook(el, prev.props));
}

/** Make `container` hold exactly `vnodes` (a vnode or an array), then run the hooks. @param {Node} container @param {ChildArg} vnodes */
export function render(container, vnodes) {
  /** @type {Array<() => void>} */
  const queue = [];
  placed.set(container, patchChildren(container, flatten([vnodes]), placed.get(container) || [], false, queue));
  for (const fn of queue) fn();
}

/** Take everything render() put in `container` away, running $unmount hooks. @param {Node} container */
export function unmount(container) {
  render(container, []);
}

export { SVG_NS };
