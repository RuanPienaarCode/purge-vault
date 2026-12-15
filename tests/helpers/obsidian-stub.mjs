/* Test only: the slice of the 'obsidian' module Purge imports. */
export const Platform = { isMacOS: true, isWin: false, isLinux: false, isDesktopApp: true, isMobile: false };
export const notices = [];
export class Notice { constructor(msg) { this.msg = msg; notices.push(msg); } hide() {} }
export function setIcon(el, name) { el.empty(); el.createSvg('svg', { cls: `svg-icon lucide-${name}` }); }
export function addIcon() {}
export class Component { registerEvent() {} register() {} registerDomEvent(el, t, fn) { el.addEventListener(t, fn); } }
export class ItemView extends Component {
  constructor(leaf) { super(); this.leaf = leaf; this.app = leaf.app; this.containerEl = document.createElement('div'); this.contentEl = this.containerEl.createDiv('view-content'); }
}
export class Modal { constructor(app) { this.app = app; this.modalEl = createDiv('modal'); this.titleEl = this.modalEl.createDiv(); this.contentEl = this.modalEl.createDiv(); } setTitle(t) { this.titleEl.setText(t); return this; } open() { this.onOpen?.(); } close() { this.onClose?.(); } }
export class Plugin extends Component {}
export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = createDiv(); } }
export class Setting {
  constructor(el) { this.settingEl = el.createDiv('setting-item'); this.nameEl = this.settingEl.createDiv(); this.descEl = this.settingEl.createDiv(); this.controlEl = this.settingEl.createDiv(); }
  setName(t) { this.nameEl.setText(t); return this; }
  setDesc(t) { this.descEl.setText(t); return this; }
  addText(cb) {
    const inputEl = this.controlEl.createEl('input');
    const c = { inputEl, setValue(v) { inputEl.value = v; return c; }, onChange(fn) { inputEl.addEventListener('input', () => fn(inputEl.value)); return c; } };
    cb(c); return this;
  }
}
export class FileSystemAdapter { constructor(base = '') { this.base = base; } getBasePath() { return this.base; } }
