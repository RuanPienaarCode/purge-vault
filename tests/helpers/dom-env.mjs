/* Test only: a browser-like DOM (happy-dom) with the slice of Obsidian's
   element helpers and globals Purge uses, and the 'obsidian' and 'electron'
   imports pointed at stubs. Import it first, then import src/ dynamically. */
import { Window } from 'happy-dom';
import { registerHooks } from 'node:module';

const stubs = {
  obsidian: new URL('./obsidian-stub.mjs', import.meta.url).href,
  electron: new URL('./electron-stub.mjs', import.meta.url).href,
};
registerHooks({
  resolve(spec, ctx, next) {
    if (stubs[spec]) return { url: stubs[spec], shortCircuit: true };
    return next(spec, ctx);
  },
});

const win = new Window({ url: 'http://localhost/', width: 1000, height: 900 });
const doc = win.document;
// Timers go through Node's, so node:test's mock.timers can drive them.
win.setTimeout = (...a) => globalThis.setTimeout(...a);
win.clearTimeout = id => globalThis.clearTimeout(id);
win.setInterval = (...a) => globalThis.setInterval(...a);
win.clearInterval = id => globalThis.clearInterval(id);
let reduce = false;
win.matchMedia = q => ({ matches: /reduce/.test(q) ? reduce : false, media: q, addEventListener() {}, removeEventListener() {} });
export function setReducedMotion(on) { reduce = on; }
const frames = new Map(); let fid = 0;
win.requestAnimationFrame = fn => { const id = ++fid; frames.set(id, fn); return id; };
win.cancelAnimationFrame = id => { frames.delete(id); };
/** Run the pending animation frames once, at time `t`. */
export function flushFrames(t) { const list = [...frames.values()]; frames.clear(); for (const f of list) f(t); }
export const pendingFrames = () => frames.size;

const E = win.Element.prototype;
E.empty = function () { this.replaceChildren(); };
E.addClass = function (...c) { this.classList.add(...c.flatMap(x => x.split(' ')).filter(Boolean)); };
E.removeClass = function (...c) { this.classList.remove(...c); };
E.toggleClass = function (c, on) { this.classList.toggle(c, on); };
E.hasClass = function (c) { return this.classList.contains(c); };
E.setAttr = function (k, v) { if (v == null) this.removeAttribute(k); else this.setAttribute(k, String(v)); };
E.setAttrs = function (o) { for (const [k, v] of Object.entries(o)) this.setAttr(k, v); };
E.appendText = function (t) { this.appendChild(doc.createTextNode(t)); };
E.setText = function (t) { this.textContent = t; };
E.setCssProps = function (o) { for (const [k, v] of Object.entries(o)) this.style.setProperty(k, v); };
function build(el, o) {
  if (typeof o === 'string') o = { cls: o };
  o = o || {};
  if (o.cls) el.setAttribute('class', Array.isArray(o.cls) ? o.cls.join(' ') : o.cls);
  if (o.text != null) el.textContent = o.text;
  if (o.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, String(v));
  return el;
}
E.createEl = function (tag, o, cb) { const el = build(doc.createElement(tag), o); this.appendChild(el); if (cb) cb(el); return el; };
E.createDiv = function (o, cb) { return this.createEl('div', o, cb); };
E.createSpan = function (o, cb) { return this.createEl('span', o, cb); };
E.createSvg = function (tag, o, cb) { const el = build(doc.createElementNS('http://www.w3.org/2000/svg', tag), o); this.appendChild(el); if (cb) cb(el); return el; };
Object.defineProperty(E, 'win', { get() { return win; } });
Object.defineProperty(E, 'doc', { get() { return doc; } });

const g = globalThis;
for (const k of ['Element', 'HTMLElement', 'SVGElement', 'Node', 'Text', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'HTMLInputElement']) g[k] = win[k];
g.window = win;
g.document = doc;
g.activeDocument = doc;
g.activeWindow = win;
g.getComputedStyle = el => win.getComputedStyle(el);
g.ResizeObserver = class { constructor(fn) { this.fn = fn; this.els = []; observers.add(this); } observe(el) { this.els.push(el); } disconnect() { this.els = []; observers.delete(this); } };
export const observers = new Set();
g.createEl = (tag, o, cb) => { const el = build(doc.createElement(tag), o); if (cb) cb(el); return el; };
g.createDiv = (o, cb) => g.createEl('div', o, cb);
g.createSvg = (tag, o, cb) => { const el = build(doc.createElementNS('http://www.w3.org/2000/svg', tag), o); if (cb) cb(el); return el; };
export { win, doc };
