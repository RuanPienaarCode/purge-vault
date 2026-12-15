/* Dev only: npm run scan. A local stand-in for the community store's scan,
   which reported, for 0.2.4, typescript-eslint's unsafe-* warnings, Obsidian's
   own rules, and checks on the shipped files. Checked against the store: on
   0.2.4 it gives the store's numbers exactly (1390 / 620 / 470 / 205 / 90).
   Prints a count per rule and per check; exits 1 when anything is found.
   node scripts/scan.mjs [repo-dir]   (default: this repo) */
import { ESLint } from 'eslint';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
process.chdir(dir);
const eslint = new ESLint({ cwd: dir, overrideConfigFile: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'eslint.scan.config.mjs') });
const results = await eslint.lintFiles(['src']);
/** @type {Record<string, number>} */
const counts = {};
for (const r of results) for (const m of r.messages) counts[m.ruleId || (m.fatal ? 'parse error' : 'unknown')] = (counts[m.ruleId || (m.fatal ? 'parse error' : 'unknown')] || 0) + 1;

/** Text checks on what ships: main.js and styles.css. @param {string} file */
const read = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
const js = read('main.js'), css = read('styles.css');
/** @param {string} s @param {RegExp} re */
const n = (s, re) => (s.match(re) || []).length;
const checks = {
  'script elements at runtime (main.js)': n(js, /createElement\(\s*["'`]script["'`]/g),
  'atob / btoa (main.js)': n(js, /\b(atob|btoa)\s*\(/g),
  'localStorage (main.js)': n(js, /(?<![A-Za-z])localStorage\b/g),
  'eval / new Function (main.js)': n(js, /\beval\s*\(|new Function\s*\(/g),
  'extended-system-fonts: ui-serif, ui-sans-serif, ui-monospace, ui-rounded (styles.css)': n(css, /\bui-(serif|sans-serif|monospace|rounded)\b/g),
  'release attestation step (.github/workflows)': fs.existsSync('.github/workflows')
    ? (fs.readdirSync('.github/workflows').some(f => /attest-build-provenance/.test(read(path.join('.github/workflows', f)))) ? 0 : 1)
    : 'no workflow in this tree',
};

const width = 66;
console.log(`Scan of ${dir}\n`);
console.log('ESLint (store rules, type-aware) on src/:');
const rules = Object.entries(counts).sort((a, b) => b[1] - a[1]);
if (!rules.length) console.log('  none');
for (const [rule, c] of rules) console.log(`  ${rule.padEnd(width)} ${String(c).padStart(6)}`);
console.log('\nShipped files:');
for (const [name, c] of Object.entries(checks)) console.log(`  ${name.padEnd(width)} ${String(c).padStart(6)}`);
const found = rules.reduce((s, [, c]) => s + c, 0) + Object.values(checks).reduce((s, c) => s + (typeof c === 'number' ? c : 0), 0);
console.log(`\n${found} found`);
process.exitCode = found ? 1 : 0;
