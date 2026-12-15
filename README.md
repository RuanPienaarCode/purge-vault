# Purge

See what fills your computer's disk, get suggestions for what is safe to clear, and move only the items you pick to the Trash (macOS, Linux) or the Recycle Bin (Windows). Nothing is deleted outright: you can put things back until you empty the Trash.

## Screenshots

The pictures use made-up sample data.

**1. Choose a place to scan:** the whole Mac, a common folder, your code projects, or any folder you pick.

![Purge's start screen, with tiles for Whole Mac, Home, Downloads, Applications, Library, Documents, a Dev code folder and Other folder](./images/choose.png)

**2. Scanning:** a live count of files and space while Purge maps the place you chose.

![The scanning screen, showing files counted, gigabytes scanned, time elapsed, the folder being read and a Stop button](./images/scanning.png)

**3. Results:** how much was found, and the whole-drive map showing where it sits on the disk.

![Results header saying 54.1 GB was found, above a whole-drive map that splits the disk into not scanned, free space, home folder and Applications](./images/results.png)

**4. What was found:** each item as a tile sized by the space it takes, coloured by group.

![The What was found treemap, with tiles such as vm_bundles, Xcode_15.xip, library.photoslibrary and app caches, and a colour legend of the groups](./images/found.png)

**5. Disk map, zoomed into a folder:** click a folder to look inside it.

![The disk map zoomed into This Mac, you, Library, showing Application Support, Developer and Caches as nested tiles](./images/disk-map.png)

**6. Pick what to clear:** each group says whether it is safe to clear or should be reviewed first.

![Your selection showing 7.92 GB from 8 items, the group cards with Caches and Project dependencies selected, and the Caches list with every row ticked](./images/selected.png)

**7. Confirm:** Purge lists every item before anything moves to the Trash.

![A confirm dialog asking to move 8 items, 7.92 GB, to the Trash, listing each path and size, with Cancel and Move to Trash buttons](./images/confirm.png)

**8. Restore:** put back anything Purge moved, until you empty the Trash.

![The Recently moved to the Trash list, with eight items and a Restore button beside each](./images/history.png)

**Dark theme:** Purge follows Obsidian's light or dark theme.

![The results header and whole-drive map in Obsidian's dark theme](./images/results-dark.png)

## What it does

- **Scan** your whole computer, your home folder, Downloads, app data and caches, code folders, or any folder you choose.
- **What was found**: caches, old project dependencies (`node_modules`, `.venv`, `Pods`… in projects untouched for 30+ days), build output, developer leftovers, VMs and simulators, old installers and downloads, files over 1 GB, and (on macOS) apps not opened in six months. Each group says whether it is *safe to clear* or should be *reviewed first*, and each dependency row names the command that brings it back.
- **Developer clean-up (0.2.3)**: npm, pnpm, uv and Cargo caches and the rest of `~/.cache` tool by tool; Rust `target` folders Cargo marked with `CACHEDIR.TAG`; Claude Code session transcripts older than 30 days (change it in Purge's settings; each project's memory is always kept); and git worktrees in `~/.t3/worktrees`, `~/orca/workspaces` and repos' `.claude/worktrees`. A worktree is offered only when `git status` is clean and every commit is on a remote branch or merged into `main`/`master` (squash merges included); after it moves to the Trash, Purge runs `git worktree prune` in its repo. Worktrees with work in them are listed with the reason and never offered.
- **Needs a tool** (macOS): Docker images and build cache, unavailable simulators and simulator runtimes, Rust toolchains no project pins, and a leftover Intel Homebrew in `/usr/local`, each with its size and the command to run yourself. Purge never runs these.
- **0.2.5, lessons from a real clean-up**: each Docker buildx builder's own cache (`docker system df` misses it), with its `docker buildx prune --builder` command; Docker's disk counted by what it really takes, with a note that restarting Docker Desktop returns the space after a prune; on a whole-Mac scan, the used space Purge **can't see** and how to give Obsidian Full Disk Access; before Intel Homebrew removal, the formulae only it has and PATH entries that point into it; anything a running program was started from counts as in use; worktrees whose only changes are build output and logs get their own, softer list (still never offered); worktrees listed by repo with a total each; loose files left in worktree folders after `git worktree remove`; and caches tagged *regrows*, with your selection split into a lasting gain and a one-off gain.
- **Your data** (macOS): games, big app data, Docker volumes, Homebrew databases in `/usr/local/var`, Photos libraries and iPhone backups, shown so you know where the space is and never offered.
- **Disk map**: a treemap of everything the scan saw. Click a folder to zoom in, or a file to select it.
- **Whole-drive map**: the entire drive with what was found coloured inside the folders that hold it, everything the scan did not open as one *Not scanned* block, and free space now and after clearing. It only shows; it never changes what is offered or selected. It is hidden when the drive size can't be read or the scanned folder isn't on that drive.
- **Move to Trash**, then **Restore** any item from the history list, or empty the Trash when you are sure.

## Install

Purge runs on Obsidian 1.8.7 or later (since Purge 0.3.1; 0.3.0 and earlier ran on 1.7.2), on macOS, Windows and Linux.

1. In Obsidian, open **Settings → Community plugins** and turn off Restricted mode if it is on.
2. Select **Browse**, search for **Purge**, then select **Install** and **Enable**.

To install by hand instead, download `main.js`, `manifest.json` and `styles.css` from the latest [release](../../releases/latest) into a folder named `purge` inside your vault's `.obsidian/plugins` folder, then enable Purge under **Settings → Community plugins**.

## Use

1. Open Purge from the broom icon in the ribbon, or run **Purge: Open disk map** from the command palette.
2. Choose a place to scan: the whole computer, your home folder, a standard folder, or any folder you paste in.
3. Look over what was found. Tick items in the lists, or click tiles on the maps.
4. Select **Move to Trash** and confirm. To undo, use **Restore** in the history list, or put the item back from the Trash yourself.
5. When you are sure, empty the Trash to free the space. Purge's **Empty Trash…** button asks first and empties the whole Trash.

The one setting, under **Settings → Purge**, sets how old a Claude Code transcript must be before it is offered (30 days by default).

## Platforms

| | macOS | Windows | Linux | iOS / Android |
|---|---|---|---|---|
| Scan and disk map | ✓ | ✓ | ✓ | — |
| Move to Trash / Recycle Bin | Finder (Put Back works) | Recycle Bin | freedesktop Trash | — |
| Restore from history | ✓ | ✓ | ✓ | — |
| Skip files an app has open | `lsof` | Windows refuses and names the app | `/proc` | — |
| Apps not opened in 6 months | Spotlight dates | — | — | — |

**Why no phones or tablets:** Obsidian on iOS and Android only lets plugins see files inside the vault. Purge's job is the rest of the device, so it is marked desktop-only and never loads on mobile.

## Safety

- **Only what you tick moves**, and only to the Trash or Recycle Bin. On Windows, Purge uses Windows' own Recycle Bin dialogs, so Windows asks before deleting anything too big for the Recycle Bin.
- **Never moves what an app has open**, or a folder a running program was started from. On macOS and Linux it checks right before moving, and moves nothing if it can't check.
- **Protected places are never offered**: the operating system, other users' folders, your home folder's standard folders, installed programs that look like caches (uv tools, the Node.js pnpm installs), keys and passwords (`.ssh`, cloud credentials, keychains, Windows credential stores, 1Password, Firefox profiles on Linux and Windows), Obsidian's own settings, your vault, anything inside your vault, and any folder that holds your vault.
- **Cloud folders are never opened** (iCloud Drive, OneDrive, Dropbox), so scanning never downloads files.
- **Emptying the Trash** is a separate step that asks first. It empties the whole Trash or Recycle Bin, not just what Purge moved there.

## Disclosures

As the [Obsidian developer policies](https://docs.obsidian.md/Community+directory/Developer+policies) ask:

- **Files outside your vault.** Purge reads folder and file sizes across the folders you scan (normally your home folder) and moves the items you pick to the system Trash or Recycle Bin. It never reads the contents of your documents. It reads only a few small files to judge what is safe: `rust-toolchain` files in your projects, the Trash's own records (`.trashinfo` on Linux, `$I` files on Windows), on Linux the `/proc` entries that show which files other apps have open and which files their command lines name, and on a Mac with Intel Homebrew your shell startup files (`~/.zshrc`, `~/.zprofile`, `~/.zshenv`, `~/.bash_profile`, `~/.bashrc`, `~/.profile`), keeping only paths into `/usr/local/opt` or `/usr/local/Cellar` and never the rest of a line. To tell whether Obsidian has Full Disk Access it tries to list `~/Library/Safari`, and it tries to list a few folders macOS hides (iPhone backups, Photos, browser data, iCloud Drive) to say which are hidden; it reads nothing inside them.
- **Restore.** Putting an item back moves it from the Trash to where it was, creating the folder it was in if that is gone, and removes the Trash's record of it. On Linux without `gio`, **Empty Trash…** deletes the files in your Trash folder itself.
- **System programs.** Purge runs the system's own tools: on macOS `lsof`, `mdls`, `du`, `df`, `open` and Finder (through `osascript`); on Windows PowerShell (to use the Recycle Bin) and File Explorer; on Linux `du`, `df` and `gio` when present. To judge git worktrees it runs read-only `git` commands in them (`status`, `rev-parse`, `branch -r --contains`, `merge-base`, `cherry`), and `git worktree prune` after you move one to the Trash. On macOS it asks `docker system df`, `docker buildx ls` and `docker buildx du` (only for builders already running), `xcrun simctl list`/`runtime list` and `rustup toolchain list` for sizes, when they are installed, and runs `ps` to see which programs are running from where (command lines stay in memory, are only compared with the paths Purge lists, and are never saved or shown). Every command gets an argument list, never a shell, and a time limit; a missing tool just hides its rows.
- **Other apps.** On macOS, **Allow Full Disk Access** opens the Privacy pane of System Settings. **Show** opens Finder, File Explorer or your file manager. **Copy** puts a command on the clipboard; Purge never runs it.
- **Saved data.** The restore history (the original location, size and Trash location of each item Purge moved) is saved in the plugin's `data.json` inside your vault's config folder, so it syncs wherever your vault syncs. A random id for this computer is kept with Obsidian's own local storage for this vault (`app.saveLocalStorage`), which never syncs, so each computer lists and restores only what it moved itself. Purge 0.3.0 and earlier kept that id in the browser storage; 0.3.1 reads it from there once, the first time it runs, so earlier history stays restorable, and never touches the browser storage again.
- **No network.** Purge makes no network requests, collects no data, shows no ads and needs no account.
- **No runtime dependencies.** Since 0.3.0 `main.js` is Purge's own code only: no third-party package is bundled. The screens are plain DOM and the maps are drawn by Purge itself on a canvas.

## Develop

```bash
npm ci
npm test            # node --test: safety rules for each platform, scanner, trash formats, treemap layout, screens
npm run lint        # Obsidian's eslint-plugin-obsidianmd rules, then tsc on the JSDoc types
npm run scan        # the community store's own lint, type-aware, plus its checks on main.js and styles.css
npm run build       # src/ -> main.js and styles.css (both are build output; edit src/ only)
PURGE_VAULT_PATH=/path/to/vault ./scripts/deploy.sh
```

The scanner (`src/scan.js`) walks a bounded worker stack and prunes each folder as it finishes, so a scan of millions of files keeps a flat memory footprint. Every call to the operating system lives in `src/platform.js`.

There are no runtime dependencies: `package.json` lists build and test tools only. The screens (`src/ui/`) are plain JavaScript that builds DOM through a small helper (`src/ui/dom.js`); the maps are drawn on a canvas, laid out by `src/treemap.js` and painted by `src/treemap-chart.js`, which keep the look and motion of the Apache ECharts treemap Purge used up to 0.2.5, down to the hover fade. They move the same under the system's reduced-motion setting, as 0.2.5's did; the rest of the screens hold still under it. The source is plain JavaScript with JSDoc types, checked by `tsc` in `npm run lint`; `npm run scan` runs the community store's lint rules locally. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Purge is released under the [MIT License](LICENSE). `styles.css` bundles the Poppins font, and part of the chart code is adapted from Apache ECharts and zrender; their licences and notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
