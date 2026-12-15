// Obsidian's own review rules (eslint-plugin-obsidianmd), run from the repo
// root so manifest.json, package.json and LICENSE are checked too.
import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';

export default defineConfig([
  globalIgnores(['node_modules', 'main.js', 'esbuild.config.mjs', 'scripts', 'tests', 'design']),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { projectService: { allowDefaultProject: ['eslint.config.mjs', 'eslint.scan.config.mjs'] } },
    },
    rules: {
      // Off by default in the recommended set; reviewers ask for sentence case, so check it.
      'obsidianmd/ui/sentence-case': ['error', { brands: ['Purge', 'Obsidian', 'Finder', 'File Explorer', 'Windows', 'macOS', 'Linux', 'Trash', 'Recycle Bin', 'Full Disk Access', 'Claude Code', 'Xcode'] }],
    },
  },
]);
