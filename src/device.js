/* This computer's id, so restore-history entries made on another computer
   (data.json syncs with the vault) can be told apart. It never syncs: it is
   kept with Obsidian's own app.saveLocalStorage (this vault, this computer),
   there since Obsidian 1.8.7, Purge's minimum.
   Purge up to 0.3.0 kept the id in the browser storage. The first time
   0.3.1 runs, it reads that old id once and saves it the new way, so no
   history is lost; after that the browser storage is never read again. */

export const DEVICE_KEY = 'purge-device-id';

/** The id an older Purge saved in the browser storage, or null. */
function legacyId() {
  try { return window.localStorage.getItem(DEVICE_KEY); } catch { return null; }
}

/**
 * The id, made and saved on first use; null when it can't be kept.
 * @param {{ loadLocalStorage?: (key: string) => unknown, saveLocalStorage?: (key: string, data: unknown) => void } | null | undefined} app
 * @param {{ legacy?: () => string | null, uuid?: () => string }} [opts]
 * @returns {string | null}
 */
export function deviceId(app, { legacy = legacyId, uuid = () => crypto.randomUUID() } = {}) {
  if (!app || typeof app.loadLocalStorage !== 'function' || typeof app.saveLocalStorage !== 'function') return null;
  try {
    const saved = app.loadLocalStorage(DEVICE_KEY);
    if (typeof saved === 'string' && saved) return saved;
    const id = legacy() || uuid();
    app.saveLocalStorage(DEVICE_KEY, id);
    return id;
  } catch { return null; }
}
