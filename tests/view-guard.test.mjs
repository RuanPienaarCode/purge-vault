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
  for (const f of ['view.js', 'main.js', 'core.js', 'charts.js', 'scan.js', 'formats.js', 'proc.js', 'extras.js', 'settings.js']) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from 'child_process'|from 'electron'/, f);
  }
});

// Obsidian's review asks for CSS classes and variables, not inline styles.
test('no inline style attributes in the source', () => {
  for (const f of ['view.js', 'main.js', 'charts.js']) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /attr:\s*\{[^}]*style:|\.style\.\w+\s*=|setAttribute\('style'/, f);
  }
});

const uiFiles = () => fs.readdirSync(new URL('../src/ui/', import.meta.url)).filter(f => /\.(js|jsx)$/.test(f)).map(f => `ui/${f}`);

// The React screens follow the same rules as the rest of src/.
test('the React UI never runs commands, touches Electron or builds raw HTML', () => {
  for (const f of uiFiles()) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /from 'child_process'|from 'electron'/, f);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML/, f);
    assert.doesNotMatch(src, /\.style\.\w+\s*=|setAttribute\('style'/, f);
  }
});

// In JSX, a style prop may only carry CSS custom properties, through vars().
test('JSX style props only pass custom properties through vars()', () => {
  for (const f of uiFiles()) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/style=\{([^\n]*)/g)) {
      assert.match(m[1], /^(vars\(|grad \? vars\()/, `${f}: style={${m[1].slice(0, 40)}…} must use vars()`);
    }
  }
});

// The view mounts React in onOpen and unmounts it in onClose, so closing the
// tab leaves no React tree, timers or chart instances behind.
test('the view mounts and unmounts its React root', () => {
  const src = fs.readFileSync(new URL('../src/view.js', import.meta.url), 'utf8');
  const open = src.slice(src.indexOf('async onOpen()'), src.indexOf('async onClose()'));
  const close = src.slice(src.indexOf('async onClose()'), src.indexOf('async refreshDisk()'));
  assert.match(open, /createRoot\(this\.contentEl\)/);
  assert.match(close, /\.unmount\(\)/);
});
