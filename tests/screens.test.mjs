// The screens without React: what they draw, that a redraw keeps the
// elements in place, and that every timer goes when its screen goes.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { doc, setReducedMotion, flushFrames, pendingFrames } from './helpers/dom-env.mjs';

const { h, render, unmount } = await import('../src/ui/dom.js');
const { App, screenState, widthClass } = await import('../src/ui/App.js');
const { CountUp } = await import('../src/ui/parts.js');

const pane = () => doc.body.appendChild(doc.createElement('div'));

/* ------------------------------------------------------------ dom.js */

test('a redraw keeps the same elements, so focus and state survive', () => {
  const el = pane();
  const draw = n => render(el, h('div', { class: 'box' }, h('button', { id: 'b' }, `count ${n}`), h('input', { type: 'checkbox', checked: n % 2 === 1 })));
  draw(0);
  const button = el.querySelector('#b');
  button.focus();
  draw(1);
  assert.equal(el.querySelector('#b'), button, 'same element');
  assert.equal(doc.activeElement, button, 'focus kept');
  assert.equal(button.textContent, 'count 1');
  assert.equal(el.querySelector('input').checked, true);
  el.querySelector('input').checked = false; // the person unticks it…
  draw(1);
  assert.equal(el.querySelector('input').checked, true, '…and the state the view holds wins, as with React');
});

test('keys move and remount elements; holes keep positions', () => {
  const el = pane();
  const list = ks => render(el, h('ul', null, ks.map(k => h('li', { key: k }, k))));
  list(['a', 'b', 'c']);
  const [a, b] = el.querySelectorAll('li');
  list(['b', 'a']);
  const now = el.querySelectorAll('li');
  assert.equal(now[0], b); assert.equal(now[1], a);
  assert.equal(now.length, 2);
  const row = on => render(el, h('div', null, on && h('p', null, 'x'), h('span', { id: 's' })));
  row(false);
  const s = el.querySelector('#s');
  row(true);
  assert.equal(el.querySelector('#s'), s, 'a conditional sibling does not shift the span onto a new element');
});

test('$mount, $update and $unmount run when an element comes, changes and goes', () => {
  const el = pane();
  const log = [];
  const hooks = { $mount: () => log.push('mount'), $update: () => log.push('update'), $unmount: () => log.push('unmount') };
  render(el, h('div', null, h('section', hooks)));
  render(el, h('div', null, h('section', hooks)));
  render(el, h('div', null));
  assert.deepEqual(log, ['mount', 'update', 'unmount']);
  render(el, h('div', null, h('section', { ...hooks, key: 1 })));
  unmount(el);
  assert.deepEqual(log.slice(3), ['mount', 'unmount'], 'unmount() runs the clean-up of everything inside');
});

test('style takes custom properties only, and drops the ones that go', () => {
  const el = pane();
  render(el, h('i', { style: { '--a': '1', '--b': '2', color: 'red' } }));
  const i = el.firstChild;
  assert.equal(i.style.getPropertyValue('--a'), '1');
  assert.equal(i.style.getPropertyValue('color'), '', 'not a custom property: ignored');
  render(el, h('i', { style: { '--a': '3' } }));
  assert.equal(i.style.getPropertyValue('--a'), '3');
  assert.equal(i.style.getPropertyValue('--b'), '');
});

test('a real node passed as a child is placed as it is and never rebuilt', () => {
  const el = pane();
  const host = doc.createElement('div');
  render(el, h('div', { class: 'slot' }, host));
  assert.equal(el.querySelector('.slot').firstChild, host);
  render(el, h('section', null, h('div', { class: 'slot' }, host)));
  assert.equal(el.querySelector('section .slot').firstChild, host, 'moved, same node');
});

/* ------------------------------------------------------- the screens */

function fakeView(extra = {}) {
  const v = {
    renders: 0, dismissed: 0, stopped: 0,
    splash: false, scanning: null, root: null, choosing: false, trashing: false,
    disk: { total: 100, free: 40, used: 60 }, result: null, myHistory: [], stats: null, progress: null,
    render() { v.renders++; },
    dismissSplash() { v.dismissed++; },
    stopScan() { v.stopped++; },
    startScan(loc) { v.started = loc; },
    backToResults() {},
    ...extra,
  };
  return v;
}
const draw = (el, view, screen, state, size = '') => render(el, App({ view, screen, size, state }));

test('splash: goes on by itself after 2.8 s, and its timer goes with the screen', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const el = pane();
    const view = fakeView();
    draw(el, view, 'splash', screenState('splash'));
    assert.match(el.textContent, /Get started/);
    mock.timers.tick(2799);
    assert.equal(view.dismissed, 0);
    mock.timers.tick(1);
    assert.equal(view.dismissed, 1);
    draw(el, view, 'splash', screenState('splash'));
    unmount(el);
    mock.timers.tick(5000);
    assert.equal(view.dismissed, 1, 'closed before its time: never fires');
  } finally { mock.timers.reset(); }
});

test('scanning: the clock ticks every 500 ms, screen readers hear the count every 10 s, and the interval is cleared when the screen goes', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  try {
    const el = pane();
    const view = fakeView({ scanning: { label: 'Home', started: 1_000_000 }, progress: { files: 1234, bytes: 2048, current: '/Users/you/Library' } });
    const state = screenState('scan');
    view.render = () => { view.renders++; draw(el, view, 'scan', state); };
    draw(el, view, 'scan', state);
    assert.match(el.querySelector('h1').textContent, /Scanning Home/);
    assert.equal(el.querySelector('[role=status]').textContent, 'Scan started.');
    mock.timers.tick(500 * 6);
    assert.equal(view.renders, 6);
    assert.match(el.textContent, /3 s elapsed/);
    mock.timers.tick(500 * 14);
    assert.equal(el.querySelector('[role=status]').textContent, '1,234 files counted so far.');
    el.querySelector('.purge-btn-glass').click();
    assert.equal(view.stopped, 1);
    unmount(el);
    const before = view.renders;
    mock.timers.tick(5000);
    assert.equal(view.renders, before, 'no tick after the screen went');
  } finally { mock.timers.reset(); }
});

test('onboarding: Other folder opens a box with focus in it; a bad path shows an error that typing clears', () => {
  const el = pane();
  const view = fakeView();
  const state = screenState('onboard');
  view.render = () => draw(el, view, 'onboard', state);
  view.render();
  assert.match(el.querySelector('h1').textContent, /What do you want to scan\?/);
  const other = el.querySelector('.purge-tile-other');
  assert.equal(other.getAttribute('aria-expanded'), 'false');
  other.click();
  assert.equal(other.getAttribute('aria-expanded'), 'true');
  const input = el.querySelector('#purge-other-path');
  assert.equal(doc.activeElement, input, 'focus moves into the box, as autoFocus did');
  input.value = '~/does-not-exist-purge-test';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(el.querySelector('[role=alert]').textContent, 'That folder does not exist.');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(el.querySelector('#purge-other-path'), input, 'the same input: what was typed stays');
  input.value += 'x';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(el.querySelector('[role=alert]'), null);
  assert.equal(input.hasAttribute('aria-invalid'), false);
  // A fresh visit starts closed again (React remounted the screen).
  draw(el, view, 'onboard', screenState('onboard'));
  assert.equal(el.querySelector('#purge-other-path'), null);
});

test('onboarding: "Back to results" only when there are results', () => {
  const el = pane();
  draw(el, fakeView(), 'onboard', screenState('onboard'));
  assert.doesNotMatch(el.textContent, /Back to results/);
  draw(el, fakeView({ root: {} }), 'onboard', screenState('onboard'));
  assert.match(el.textContent, /Back to results/);
});

test('the count-up lands on its value, at once under reduced motion, and stops when told', () => {
  setReducedMotion(true);
  try {
    const c = new CountUp();
    c.set(5 * 1024 ** 3);
    assert.equal(c.node.data, '5.00 GB');
  } finally { setReducedMotion(false); }
  const c = new CountUp(1200);
  c.set(2 * 1024 ** 3);
  assert.equal(c.node.data, '0 B');
  assert.equal(pendingFrames(), 1);
  flushFrames(window.performance.now() + 5000);
  assert.equal(c.node.data, '2.00 GB');
  c.set(4 * 1024 ** 3);
  c.stop();
  assert.equal(pendingFrames(), 0, 'no frame left after stop()');
});

test('widthClass: narrow and tight by pane width', () => {
  assert.equal(widthClass(1000), '');
  assert.equal(widthClass(500), 'is-narrow');
  assert.equal(widthClass(420), 'is-narrow is-tight');
  assert.equal(widthClass(0), '');
});

/* ------------------------------------------------------------ results */

function resultsView(extra = {}) {
  const groups = [
    { key: 'cache', title: 'Caches', color: '#0e7a5f', label: 'safe', safe: true, note: 'Caches note.', info: false, busy: 0, items: [{ name: 'a', path: '/u/a', size: 3 * 1024 ** 2, kind: 'cache', isDir: true }] },
    { key: 'deps', title: 'Project dependencies', color: '#b45309', label: 'safe', safe: true, note: 'Deps note.', info: false, busy: 0, items: [{ name: 'node_modules', path: '/u/p/node_modules', size: 5 * 1024 ** 2, kind: 'deps', isDir: true }] },
  ];
  const v = fakeView({
    root: { name: 'r' }, stats: { label: 'Home', files: 10, ms: 1000, deniedCount: 0 }, lastLoc: { label: 'Home' },
    selected: new Map(), inUse: new Map(), dark: false, trail: [], current: null, blind: null, blocked: { count: 0 },
    hosts: { found: doc.createElement('div'), map: doc.createElement('div'), drive: doc.createElement('div') },
    activeGroup: null, seq: 0,
    groups: () => groups,
    shownGroup: () => groups.find(g => g.key === v.activeGroup) || groups[0],
    foundTotal: () => 8 * 1024 ** 2,
    picked: () => { const nodes = [...v.selected.values()]; return { nodes, count: nodes.length, size: nodes.reduce((s, n) => s + n.size, 0) }; },
    selectionRows: () => groups.map(g => ({ color: g.color, picked: g.items.filter(n => v.selected.has(n.path)).reduce((s, n) => s + n.size, 0) })),
    drive: () => null,
    kids: n => n.children || [],
    trashCheck: () => ({ ok: true }),
    nextId: () => `purge-row-${++v.seq}`,
    toggle(node, on) { if (on) v.selected.set(node.path, node); else v.selected.delete(node.path); v.render(); },
    goToSection(k) { v.activeGroup = k; v.render(); },
    ...extra,
  });
  return v;
}

test('results: ticking a row shows the dock and the selection; the detail list swaps on a category card', () => {
  setReducedMotion(true);
  try {
    const el = pane();
    const view = resultsView();
    const state = screenState('results');
    view.render = () => { view.seq = 0; draw(el, view, 'results', state); };
    view.render();
    assert.match(el.querySelector('h1').textContent, /8\.00 MB found to review/);
    assert.equal(el.querySelector('.purge-dock'), null, 'no dock with nothing picked');
    assert.equal(el.querySelector('.purge-chart-slot').firstChild, view.hosts.found, 'the found map host sits in its slot');
    const box = el.querySelector('.purge-detail input[type=checkbox][id]');
    assert.equal(el.querySelector(`label[for="${box.id}"]`) !== null, true, 'the label points at its checkbox');
    box.checked = true;
    box.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.match(el.querySelector('.purge-dock').textContent, /1 item/);
    assert.match(el.querySelector('.purge-sel').textContent, /3\.00 MB/);
    const detail = el.querySelector('.purge-detail');
    const cards = el.querySelectorAll('.purge-cat-card');
    assert.equal(cards[0].getAttribute('aria-pressed'), 'true');
    cards[1].click();
    assert.notEqual(el.querySelector('.purge-detail'), detail, 'a new list for the new category (React keyed it)');
    assert.match(el.querySelector('.purge-detail h2').textContent, /Project dependencies/);
    assert.equal(el.querySelectorAll('.purge-cat-card')[1].getAttribute('aria-pressed'), 'true');
  } finally { setReducedMotion(false); }
});

test('results: leaving the screen stops the count-up', () => {
  const el = pane();
  const view = resultsView();
  const state = screenState('results');
  draw(el, view, 'results', state);
  assert.ok(pendingFrames() > 0, 'counting up');
  draw(el, view, 'onboard', screenState('onboard'));
  assert.equal(pendingFrames(), 0, 'its frame was cancelled');
  assert.equal(state.count, null);
});
