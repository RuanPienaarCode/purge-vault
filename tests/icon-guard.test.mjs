import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BROOM_ICON } from '../src/ui/icon.js';

// Obsidian puts the icon id on the ribbon/tab <svg> as a class. If any style
// rule targets that class, the ribbon icon picks it up (it once bounced).
test('ribbon icon id is not a styled class', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const re = new RegExp(`\\.${BROOM_ICON}(?![\\w-])`);
  assert.equal(re.test(css), false, `.${BROOM_ICON} is styled in src/styles.css`);
});
