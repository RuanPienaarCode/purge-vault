/* The build. Root main.js and styles.css are BUILD OUTPUT — edit src/ only.
   main.js bundles src/main.js (React UI in src/ui/*.jsx); styles.css bundles
   src/styles.css with the one display font inlined, since a plugin ships only
   main.js, styles.css and manifest.json.
   Desktop-only plugin: Node and Electron modules stay external and resolve
   through Obsidian's own require at run time. */
import * as esbuild from 'esbuild';
import { builtinModules } from 'node:module';

const banner = '/* Purge — built from src/ by esbuild.config.mjs. Do not edit. */';

await esbuild.build({
  entryPoints: ['src/main.js'],
  outfile: 'main.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'chrome120',
  external: ['obsidian', 'electron', ...builtinModules],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  banner: { js: banner },
});

await esbuild.build({
  entryPoints: ['src/styles.css'],
  outfile: 'styles.css',
  bundle: true,
  loader: { '.woff2': 'dataurl' },
  target: 'chrome120',
  minify: false,
  legalComments: 'inline',
  logLevel: 'info',
  banner: { css: banner },
});
