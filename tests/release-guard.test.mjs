import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const squash = s => s.replace(/\s+/g, ' ').trim();

/** The npm packages whose code or files end up in main.js and styles.css, from esbuild's own record. */
async function bundledPackages() {
  const common = { bundle: true, write: false, metafile: true, logLevel: 'silent', absWorkingDir: root };
  const js = await esbuild.build({
    ...common, entryPoints: ['src/main.js'], outfile: 'out.js', format: 'cjs', platform: 'browser', target: 'chrome120',
    external: ['obsidian', 'electron', ...builtinModules], jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  const css = await esbuild.build({ ...common, entryPoints: ['src/styles.css'], outfile: 'out.css', loader: { '.woff2': 'dataurl' } });
  const pkgs = new Set();
  for (const meta of [js.metafile, css.metafile]) {
    for (const input of Object.keys(meta.inputs)) {
      const m = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\//);
      if (m) pkgs.add(m[1]);
    }
  }
  return [...pkgs].sort();
}

/** Every licence and notice file a package ships: LICENSE*, NOTICE*, and anything in licenses/. */
function licenceFiles(pkg) {
  const dir = path.join(root, 'node_modules', pkg);
  const top = fs.readdirSync(dir).filter(n => /^(licen[cs]e|notice)(\.|-|$)/i.test(n)).map(n => path.join(dir, n));
  const sub = path.join(dir, 'licenses');
  const more = fs.existsSync(sub) ? fs.readdirSync(sub).map(n => path.join(sub, n)) : [];
  return [...top, ...more];
}

// Apache-2.0 §4, BSD-3 clause 2, MIT and OFL-1.1 all ask for their text to
// travel with every copy. Obsidian installs only main.js, styles.css and
// manifest.json, so the repo carries the full texts in one file.
test('THIRD-PARTY-NOTICES.md carries the full licence text of every bundled package', async () => {
  const notices = squash(read('THIRD-PARTY-NOTICES.md'));
  const pkgs = await bundledPackages();
  assert.ok(pkgs.includes('echarts') && pkgs.includes('react'), `bundle analysis found ${pkgs.join(', ')}`);
  for (const pkg of pkgs) {
    const files = licenceFiles(pkg);
    assert.ok(files.length, `${pkg} ships no licence file to copy`);
    assert.ok(notices.includes(`## ${pkg}`), `THIRD-PARTY-NOTICES.md has no section for ${pkg}`);
    for (const f of files) assert.ok(notices.includes(squash(fs.readFileSync(f, 'utf8'))), `THIRD-PARTY-NOTICES.md lacks the text of ${path.relative(root, f)}`);
  }
});

test('the README links the third-party notices and names MIT', () => {
  const readme = read('README.md');
  assert.match(readme, /\(THIRD-PARTY-NOTICES\.md\)/);
  assert.match(readme, /## License[\s\S]*MIT/);
});

// The display font is inlined into styles.css; OFL-1.1 wants its copyright and
// licence named in the copy that ships, so the note must survive the build.
test('the shipped styles.css keeps the display font\'s licence notice', () => {
  const css = read('styles.css');
  assert.match(css, /SIL Open Font License/);
  assert.match(css, /Copyright 2020 The Poppins Project Authors/);
});

// In a pane under 430 px the "Whole Mac" tile wraps: the text takes its own
// row instead of being squeezed to one word a line beside the button.
test('in a tight pane the main tile\'s text gets a row of its own', () => {
  for (const f of ['src/styles.css', 'styles.css']) {
    const css = read(f).replace(/\s+/g, ' ');
    const rule = css.match(/\.is-tight \.purge-tile-main-tx \{([^}]*)\}/);
    assert.ok(rule, `${f}: no .is-tight .purge-tile-main-tx rule`);
    assert.match(rule[1], /flex-basis:\s*calc\(100% - \d+px\)/, `${f}: the text must claim the row beside the icon`);
  }
});
