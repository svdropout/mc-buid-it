// Header account menu: sign in or create an account (email + password), see sync status,
// change password, sign out.

import { account } from '../cloud/account';
import { ICONS } from './icons';
import type { LibrarySync } from '../library/sync';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

type Mode = 'signin' | 'signup' | 'password';

export class AccountMenu {
  readonly el: HTMLDivElement;
  private button: HTMLButtonElement;
  private pop: HTMLDivElement;
  private mode: Mode = 'signin';
  private error = '';
  private note = '';
  private busy = false;
  private email = '';

  constructor(private sync: LibrarySync | null) {
    this.el = document.createElement('div');
    this.el.className = 'account';
    this.button = document.createElement('button');
    this.button.className = 'btn ghost account-btn';
    this.pop = document.createElement('div');
    this.pop.className = 'account-pop';
    this.pop.hidden = true;
    this.el.append(this.button, this.pop);
    this.el.hidden = true; // until the server says accounts are on

    this.button.addEventListener('click', () => {
      this.pop.hidden = !this.pop.hidden;
      this.render();
      this.focusFirst();
    });
    // The menu stays open until its close button (or Escape): clicking elsewhere doesn't close it,
    // so a half-typed sign-in isn't lost.
    window.addEventListener('keydown', (e) => { if (e.code === 'Escape') this.close(); });
    this.pop.addEventListener('submit', (e) => { e.preventDefault(); void this.submit(e.target as HTMLFormElement); });
    this.pop.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (!act) return;
      e.preventDefault();
      if (act === 'close') { this.close(); this.button.focus(); return; }
      if (act === 'sign-out') void this.signOut();
      if (act === 'sync') void this.sync?.syncNow();
      if (act === 'signin' || act === 'signup' || act === 'password') {
        this.remember();
        this.mode = act; this.error = ''; this.note = '';
        this.render(); this.focusFirst();
      }
      if (act === 'back') { this.mode = 'signin'; this.error = ''; this.render(); }
    });
    account.subscribe(() => {
      this.el.hidden = !account.enabled;
      if (account.expiredNote) { this.error = account.expiredNote; account.expiredNote = ''; this.mode = 'signin'; this.pop.hidden = false; }
      this.render();
    });
    sync?.subscribe(() => this.render());
    this.render();
  }

  private close(): void {
    if (this.pop.hidden) return;
    this.pop.hidden = true;
    this.error = ''; this.note = '';
    if (this.mode === 'password') this.mode = 'signin';
  }

  private remember(): void {
    const v = this.pop.querySelector<HTMLInputElement>('input[name=email]')?.value.trim();
    if (v !== undefined) this.email = v;
  }

  private focusFirst(): void {
    if (this.pop.hidden) return;
    const first = this.pop.querySelector<HTMLInputElement>('input[type=email]');
    (first && !first.value ? first : this.pop.querySelector<HTMLInputElement>('input[type=password]'))?.focus();
  }

  private async submit(form: HTMLFormElement): Promise<void> {
    const f = new FormData(form);
    const val = (k: string) => String(f.get(k) ?? '');
    this.remember();
    this.error = ''; this.note = '';
    if (this.mode !== 'signin' && val('password') !== val('confirm')) {
      this.error = this.mode === 'signup' ? 'The two passwords don\'t match.' : 'The two new passwords don\'t match.';
      this.render(); return;
    }
    this.busy = true; this.render();
    try {
      if (this.mode === 'signin') await account.signIn(val('email').trim(), val('password'));
      else if (this.mode === 'signup') await account.signUp(val('email').trim(), val('password'));
      else {
        await account.changePassword(val('current'), val('password'));
        this.note = 'Password changed. Other computers signed in to this account have been signed out.';
      }
      this.mode = 'signin';
      if (!this.note) this.pop.hidden = true;
    } catch (err) {
      this.error = (err as Error).message;
    }
    this.busy = false;
    this.render();
    if (this.error) this.focusFirst();
  }

  private async signOut(): Promise<void> {
    try { await account.signOut(); } catch { /* signed out here anyway */ }
    this.pop.hidden = true;
    this.render();
  }

  private render(): void {
    const user = account.user;
    this.button.textContent = user ? user.email.split('@')[0] || 'Account' : 'Sign in';
    this.button.title = user ? `Signed in as ${user.email}` : 'Sign in to keep your library in your account and use Opus designs';
    this.button.classList.toggle('signed-in', !!user);
    if (this.pop.hidden) return;

    const dis = this.busy ? 'disabled' : '';
    const msgs = `${this.error ? `<div class="note">${esc(this.error)}</div>` : ''}${this.note ? `<div class="good small">${esc(this.note)}</div>` : ''}`;

    if (user && this.mode === 'password') {
      this.pop.innerHTML = `
        <form>
          <div><b>Change password</b></div>
          <input type="hidden" name="email" value="${esc(user.email)}" autocomplete="username" />
          <input type="password" name="current" placeholder="Current password" autocomplete="current-password" required ${dis} />
          <input type="password" name="password" placeholder="New password (8+ characters)" autocomplete="new-password" minlength="8" required ${dis} />
          <input type="password" name="confirm" placeholder="New password again" autocomplete="new-password" minlength="8" required ${dis} />
          <div class="row">
            <button class="primary" ${dis}>${this.busy ? 'Saving…' : 'Change password'}</button>
            <span class="spacer"></span>
            <a href="#" data-act="back">Cancel</a>
          </div>
          ${msgs}
        </form>`;
    } else if (user) {
      const s = this.sync?.state;
      this.pop.innerHTML = `
        <div class="pop-head"><span class="muted">Signed in as</span><button type="button" class="pop-close" data-act="close" title="Close" aria-label="Close">${ICONS.close}</button></div>
        <div class="email"><b>${esc(user.email)}</b></div>
        <div class="sync-line ${s?.error ? 'bad' : ''}">${esc(s?.text ?? '')}</div>
        ${msgs}
        <div class="row">
          <button data-act="sync" ${s?.busy ? 'disabled' : ''}>Sync now</button>
          <span class="spacer"></span>
          <button data-act="sign-out">Sign out</button>
        </div>
        <div class="muted small">Signing out keeps your library in this browser. It stays in your account too.
          <a href="#" data-act="password">Change password</a></div>`;
    } else {
      const signup = this.mode === 'signup';
      this.pop.innerHTML = `
        <form>
          <div class="pop-head"><b>${signup ? 'Create a new account' : 'Sign in'}</b><button type="button" class="pop-close" data-act="close" title="Close" aria-label="Close">${ICONS.close}</button></div>
          <p class="muted small">Your library syncs to your account, so it's backed up and on every computer you use. Signing in also lets you use Opus designs.</p>
          <input type="email" name="email" placeholder="you@example.com" autocomplete="username" value="${esc(this.email)}" required ${dis} />
          <input type="password" name="password" placeholder="${signup ? 'Password (8+ characters)' : 'Password'}"
            autocomplete="${signup ? 'new-password' : 'current-password'}" ${signup ? 'minlength="8"' : ''} required ${dis} />
          ${signup ? `<input type="password" name="confirm" placeholder="Password again" autocomplete="new-password" minlength="8" required ${dis} />` : ''}
          <button class="primary" ${dis}>${this.busy ? (signup ? 'Creating…' : 'Signing in…') : (signup ? 'Create account' : 'Sign in')}</button>
          ${msgs}
          <div class="muted small">${signup
            ? 'There\'s no password reset by email yet, so keep your password somewhere safe. Have an account? <a href="#" data-act="signin">Sign in</a>'
            : 'New here? <a href="#" data-act="signup">Create an account</a>'}</div>
        </form>`;
    }
  }
}
