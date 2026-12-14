/* This computer's id, so restore-history entries made on another computer
   (data.json syncs with the vault) can be told apart. It never syncs.
   Obsidian 1.8.7 and later keep it with app.saveLocalStorage (per vault, on
   this computer). Older versions have no such call, so there it stays in
   the browser storage Obsidian keeps per computer, as up to 0.2.5. An id
   0.2.5 already made there is carried over, so no history is lost. */

export const DEVICE_KEY = 'purge-device-id';

function browserStorage() {
  try { return window.localStorage; } catch { return null; }
}

/** The id, made and saved on first use; null when nothing can hold it. */
export function deviceId(app, { storage = browserStorage(), uuid = () => crypto.randomUUID() } = {}) {
  const perVault = !!app && typeof app.loadLocalStorage === 'function' && typeof app.saveLocalStorage === 'function';
  try {
    if (perVault) {
      const saved = app.loadLocalStorage(DEVICE_KEY);
      if (typeof saved === 'string' && saved) return saved;
      const id = (storage && storage.getItem(DEVICE_KEY)) || uuid();
      app.saveLocalStorage(DEVICE_KEY, id);
      return id;
    }
    if (!storage) return null;
    let id = storage.getItem(DEVICE_KEY);
    if (!id) { id = uuid(); storage.setItem(DEVICE_KEY, id); }
    return id;
  } catch { return null; }
}
