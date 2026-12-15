// Types only, for the type check in npm run lint: never bundled. Obsidian
// provides Electron at run time; this declares the slice of it Purge uses
// (src/platform.js), instead of installing all of Electron for its types.
declare module 'electron' {
  export const shell: {
    trashItem(path: string): Promise<void>;
    openPath(path: string): Promise<string>;
    showItemInFolder(path: string): void;
    openExternal(url: string): Promise<void>;
  };
}
