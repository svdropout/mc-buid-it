// A collapsible panel in the left column: icon, title and chevron, with an optional disabled
// state (greyed out and closed). Whether each panel is open is remembered in this browser.

import { ICONS, type IconName } from './icons';

const STORE = 'mcb-panels-open';

function readOpen(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(STORE) ?? '{}') as Record<string, boolean>; } catch { return {}; }
}

export class Panel {
  readonly el: HTMLElement;
  readonly body: HTMLDivElement;
  private head: HTMLButtonElement;
  private wantOpen: boolean;
  private disabledWhy = '';
  /** Called after the panel opens or closes (not when it's disabled). */
  onToggle?: (open: boolean) => void;

  /** `remember: false` makes the panel start at its default every time instead of as last left. */
  constructor(readonly id: string, title: string, icon: IconName, openByDefault = false, private remember = true) {
    this.wantOpen = (remember ? readOpen()[id] : undefined) ?? openByDefault;
    this.el = document.createElement('section');
    this.el.className = `pnl pnl-${id}`;
    this.el.innerHTML = `
      <button class="pnl-head" type="button">
        <span class="pnl-icon">${ICONS[icon]}</span>
        <span class="pnl-title">${title}</span>
        <span class="pnl-chev"></span>
      </button>
      <div class="pnl-body"></div>`;
    this.head = this.el.querySelector('.pnl-head')!;
    this.body = this.el.querySelector('.pnl-body')!;
    this.head.addEventListener('click', () => { if (!this.disabled) this.setOpen(!this.wantOpen); });
    this.render();
  }

  /** Open and usable. */
  get open(): boolean { return this.wantOpen && !this.disabled; }
  get disabled(): boolean { return !!this.disabledWhy; }

  setOpen(open: boolean): void {
    if (open === this.wantOpen) return;
    this.wantOpen = open;
    if (this.remember) {
      const all = readOpen();
      all[this.id] = open;
      localStorage.setItem(STORE, JSON.stringify(all));
    }
    this.render();
    this.onToggle?.(open);
  }

  /** Disables the panel (closed and greyed out); `why` becomes its tooltip. Empty string enables it. */
  setDisabled(why: string): void {
    if (why === this.disabledWhy) return;
    const wasOpen = this.open;
    this.disabledWhy = why;
    this.render();
    if (wasOpen !== this.open) this.onToggle?.(this.open);
  }

  /** Highlights the panel that receives clicks in the 3D view. */
  setActive(on: boolean): void { this.el.classList.toggle('active', on); }

  private render(): void {
    const open = this.open;
    this.el.classList.toggle('open', open);
    this.el.classList.toggle('disabled', this.disabled);
    this.body.hidden = !open;
    this.head.setAttribute('aria-expanded', String(open));
    this.head.disabled = this.disabled;
    this.head.title = this.disabledWhy;
    this.el.querySelector('.pnl-chev')!.innerHTML = open ? ICONS.open : ICONS.closed;
  }
}
