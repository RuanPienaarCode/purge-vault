/* The shapes Purge passes around, as JSDoc types for the type checker
   (npm run lint runs tsc on src/). No code: importing this file does nothing
   at run time. */

/**
 * @typedef {'darwin' | 'linux' | 'win32'} PlatformName
 */

/**
 * One file or folder in a scan tree (src/scan.js), or a row Purge found past
 * the tree (src/extras.js). `parent` is linked by linkParents().
 * @typedef {object} TreeNode
 * @property {string} name
 * @property {string | null} path
 * @property {number} size            bytes on disk
 * @property {string} kind            classify() kind, or a group's own
 * @property {boolean} isDir
 * @property {number} [mtime]         newest change inside, ms
 * @property {number} [files]
 * @property {TreeNode[]} [children]
 * @property {TreeNode | null} [parent]
 * @property {boolean} [denied]       the OS would not let Obsidian look inside
 * @property {boolean} [hasDenied]
 * @property {boolean} [skipped]      cloud folder, measured only
 * @property {string[]} [markers]     project files seen in this folder
 * @property {number} [apparent]      length of a sparse file, when more than size
 * @property {number} [lastUsed]      apps: last opened, ms
 * @property {string} [reason]        why it is offered
 * @property {string} [note]          a line shown under it
 * @property {string} [command]       the command that clears it (shown only)
 * @property {string} [repo]          git worktrees: the repository
 * @property {string} [repoName]
 * @property {Breaks} [breaks]        Homebrew prefixes: what would stop working
 * @property {string} [group]         extras: the group it belongs to
 * @property {boolean} [busy]
 */

/**
 * A row Purge only shows (a tool's command, your own data, a worktree kept):
 * not a scanned node, and its size may be unknown (null).
 * @typedef {object} Row
 * @property {string} name
 * @property {string | null} [path]
 * @property {number | null} size
 * @property {string} [note]
 * @property {string} [command]
 * @property {Breaks} [breaks]
 * @property {string | null} [repo]
 * @property {string} [reason]
 * @property {string} [kind]
 * @property {boolean} [isDir]
 * @property {number} [mtime]
 * @property {TreeNode | null} [parent]
 * @property {TreeNode[]} [children]
 * @property {boolean} [denied]
 * @property {boolean} [skipped]
 * @property {number} [lastUsed]
 * @property {number} [apparent]
 */

/**
 * Anything a results group lists.
 * @typedef {TreeNode | Row} Item
 */

/**
 * @typedef {object} Breaks
 * @property {string[]} formulae
 * @property {string[]} casks
 * @property {{ entry: string, from: string }[]} path
 */

/**
 * One restore-history entry, saved in data.json.
 * @typedef {object} HistoryEntry
 * @property {string} [id]
 * @property {string} path            where it was
 * @property {string | null} trashPath where it is in the Trash
 * @property {string | null} [info]   the Trash's own record (.trashinfo, $I file)
 * @property {number} size
 * @property {number} at              ms
 * @property {number} [ino]
 * @property {number} [dev]
 * @property {string | null} [device] the computer that moved it
 * @property {boolean} [busy]         UI only, never saved
 * @property {string | null} [error]  UI only, never saved
 */

/**
 * The plugin's saved data.
 * @typedef {object} PluginData
 * @property {HistoryEntry[]} history
 * @property {number} transcriptDays
 * @property {boolean} [seenSplash]
 */

/**
 * A place the onboarding screen offers (platform.js locations()).
 * @typedef {object} Place
 * @property {string} label
 * @property {string[]} roots
 * @property {string} [hint]
 * @property {boolean} [machine]
 * @property {boolean} [code]
 */

/**
 * @typedef {object} DiskInfo
 * @property {number} total
 * @property {number} free
 * @property {number} used
 */

/**
 * An app with a file open, or a running program (lsof, /proc, ps).
 * @typedef {{ app: string, path: string }} OpenFile
 * @typedef {{ pid: number, app: string, line: string }} Proc
 * @typedef {{ list?: OpenFile[], procs?: Proc[], failed?: boolean, reason?: string, unsupported?: boolean }} OpenFiles
 */

export {};
