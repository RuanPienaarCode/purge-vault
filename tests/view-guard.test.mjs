import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Obsidian mounts a view by calling view.open(); a field named `open` (or any
// ItemView lifecycle name) silently stops the view from ever appearing.
test('the view never assigns over ItemView lifecycle members', () => {
  const src = fs.readFileSync(new URL('../src/view.js', import.meta.url), 'utf8');
  for (const name of ['open', 'close', 'load', 'unload', 'leaf', 'app', 'containerEl', 'contentEl', 'onOpen', 'onClose', 'setState', 'getState']) {
    assert.doesNotMatch(src, new RegExp(`this\\.${name}\\s*=[^=]`), `this.${name} = … would shadow ItemView`);
  }
});

// Every call to the operating system lives in platform.js, so each platform's
// behaviour can be read in one place.
test('only platform.js runs commands or touches Electron', () => {
  for (const f of ['view.js', 'main.js', 'core.js', 'charts.js', 'treemap.js', 'treemap-chart.js', 'device.js', 'scan.js', 'formats.js', 'proc.js', 'extras.js', 'settings.js']) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from 'child_process'|from 'electron'/, f);
  }
});

// Obsidian's review asks for CSS classes and variables, not inline styles.
test('no inline style attributes in the source', () => {
  for (const f of ['view.js', 'main.js', 'charts.js', 'treemap-chart.js']) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /attr:\s*\{[^}]*style:|\.style\.\w+\s*=|setAttribute\('style'/, f);
  }
});

const uiFiles = () => fs.readdirSync(new URL('../src/ui/', import.meta.url)).filter(f => /\.(js|jsx)$/.test(f)).map(f => `ui/${f}`);

// The screens follow the same rules as the rest of src/.
test('the screens never run commands, touch Electron or build raw HTML', () => {
  for (const f of uiFiles()) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from 'child_process'|from 'electron'/, f);
    assert.doesNotMatch(src, /\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML/, f);
    assert.doesNotMatch(src, /\.style\.\w+\s*=|setAttribute\('style'/, f);
  }
  for (const f of ['treemap-chart.js', 'charts.js']) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML/, f);
  }
});

// A style prop may only carry CSS custom properties, through vars().
test('style props only pass custom properties through vars()', () => {
  for (const f of uiFiles()) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\bstyle: ([^\n]*)/g)) {
      assert.match(m[1], /^(vars\(|grad \? vars\()/, `${f}: style: ${m[1].slice(0, 40)}… must use vars()`);
    }
  }
});

// No React, no echarts: 0.3.0 has no runtime dependencies.
test('nothing in src/ imports React or echarts', () => {
  const all = ['view.js', 'main.js', 'charts.js', 'treemap.js', 'treemap-chart.js', 'settings.js', ...uiFiles()];
  for (const f of all) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from '(react|react-dom|echarts|zrender)[/']/, f);
  }
  assert.deepEqual(fs.readdirSync(new URL('../src/ui/', import.meta.url)).filter(f => f.endsWith('.jsx')), []);
});

// The view puts its screens in the pane in onOpen and takes them away in
// onClose, so closing the tab leaves no screens, timers, observers or chart
// instances behind.
test('the view mounts its screens and takes them away on close', () => {
  const src = fs.readFileSync(new URL('../src/view.js', import.meta.url), 'utf8');
  const open = src.slice(src.indexOf('async onOpen()'), src.indexOf('async onClose()'));
  const close = src.slice(src.indexOf('async onClose()'), src.indexOf('async refreshDisk()'));
  assert.match(open, /this\.mounted = true/);
  assert.match(open, /new ResizeObserver/);
  assert.match(close, /unmount\(this\.contentEl\)/);
  assert.match(close, /this\.paneSize\.disconnect\(\)/);
  assert.match(close, /this\.resize\.disconnect\(\)/);
  assert.match(close, /\.dispose\(\)/);
});
