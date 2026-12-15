# Contributing to Purge

Thanks for helping. Purge is plain JavaScript with no runtime dependencies.

## Source and build output

- `src/` is the source. Edit only files there.
- `main.js` and `styles.css` in the repository root are build output, made from `src/` by `npm run build`. Don't edit them by hand.
- Purge needs no runtime packages. `package.json` lists build, lint and test tools only, and a change should keep it that way.

## Build, test and lint

You need Node.js 20.19 or later.

```bash
npm ci           # install the tools from package-lock.json
npm test         # run the tests (node --test)
npm run lint     # Obsidian's own review rules (eslint-plugin-obsidianmd), then tsc on the JSDoc types
npm run scan     # the community store's checks: type-aware lint on src/, and checks on main.js and styles.css
npm run build    # src/ -> main.js and styles.css
```

All three checks must pass before a change is merged. Running the build twice gives the same `main.js`, byte for byte.

## Ground rules

- Every call to the operating system lives in `src/platform.js`.
- Purge only ever moves things to the Trash or Recycle Bin. It never deletes outright.
- No inline styles: dynamic values reach CSS as custom properties only.
- The source stays JavaScript. Types are JSDoc comments; `npm run lint` checks them with `tsc`. No `any`, no `@ts-ignore`, no lint rule turned off.
- A change in behaviour comes with a test.
