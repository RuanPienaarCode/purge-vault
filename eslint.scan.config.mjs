// Dev only (npm run scan): a local stand-in for the community store's scan.
// The store runs typescript-eslint's type-aware rules over the plugin's
// JavaScript source, with the project's own jsconfig.json, plus Obsidian's
// rules; ESLint's own config (eslint.config.mjs) does not type-check JS.
import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default defineConfig([
  globalIgnores(['node_modules', 'main.js', 'tests', 'scripts', 'design', 'docs', 'esbuild.config.mjs', 'eslint*.mjs']),
  ...obsidianmd.configs.recommended,
  {
    files: ['src/**/*.js', 'src/**/*.jsx'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { projectService: true, tsconfigRootDir: process.cwd() },
    },
  },
]);
