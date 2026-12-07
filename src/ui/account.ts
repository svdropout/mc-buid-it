// Header account menu: sign in with an emailed link, see sync status, sign out.

import { account } from '../cloud/supabase';
import type { LibrarySync } from '../library/sync';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class AccountMenu {
  readonly el: HTMLDivElement;
  private button: HTMLButtonElement;
  private pop: HTMLDivElement;
  private sentTo = '';
  private error = '';
  private busy = false;

  constructor(private sync: LibrarySync | null) {
    this.el = document.createElement('div');
    this.el.className = 'account';
    this.button = document.createElement('button');
    this.button.className = 'btn ghost account-btn';
    this.pop = document.createElement('div');
    this.pop.className = 'account-pop';
    this.pop.hidden = true;
    this.el.append(this.button, this.pop);
    this.el.hidden = !account.enabled;

    this.button.addEventListener('click', () => { this.pop.hidden = !this.pop.hidden; this.render(); this.focusEmail(); });
    document.addEventListener('pointerdown', (e) => { if (!this.el.contains(e.target as Node)) this.pop.hidden = true; });
    window.addEventListener('keydown', (e) => { if (e.code === 'Escape') this.pop.hidden = true; });
    this.pop.addEventListener('submit', (e) => { e.preventDefault(); void this.send(); });
    this.pop.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'sign-out') void this.signOut();
      if (act === 'retry') { this.sentTo = ''; this.render(); this.focusEmail(); }
      if (act === 'sync') void this.sync?.syncNow();
    });
    account.subscribe(() => {
      if (account.user) { this.sentTo = ''; this.pop.hidden = true; }
      if (account.linkProblem) { this.error = account.linkProblem; account.linkProblem = ''; this.pop.hidden = false; }
      this.render();
    });
    sync?.subscribe(() => this.render());
    this.render();
  }

  private focusEmail(): void {
    if (!this.pop.hidden) this.pop.querySelector<HTMLInputElement>('input[type=email]')?.focus();
  }

  private async send(): Promise<void> {
    const input = this.pop.querySelector<HTMLInputElement>('input[type=email]');
    const email = input?.value.trim() ?? '';
    if (!email) return;
    this.busy = true; this.error = ''; this.render();
    try {
      await account.sendLink(email);
      this.sentTo = email;
    } catch (err) {
      this.error = (err as Error).message;
    }
    this.busy = false;
    this.render();
  }

  private async signOut(): Promise<void> {
    await account.signOut();
    this.pop.hidden = true;
    this.render();
  }

  private render(): void {
    const user = account.user;
    this.button.textContent = user ? user.email.split('@')[0] || 'Account' : 'Sign in';
    this.button.title = user ? `Signed in as ${user.email}` : 'Sign in to keep your library in your account and use Opus designs';
    this.button.classList.toggle('signed-in', !!user);
    if (this.pop.hidden) return;

    if (user) {
      const s = this.sync?.state;
      this.pop.innerHTML = `
        <div class="muted">Signed in as</div>
        <div class="email"><b>${esc(user.email)}</b></div>
        <div class="sync-line ${s?.error ? 'bad' : ''}">${esc(s?.text ?? '')}</div>
        <div class="row">
          <button data-act="sync" ${s?.busy ? 'disabled' : ''}>Sync now</button>
          <span class="spacer"></span>
          <button data-act="sign-out">Sign out</button>
        </div>
        <div class="muted small">Signing out keeps your library in this browser. It stays in your account too.</div>`;
    } else if (this.sentTo) {
      this.pop.innerHTML = `
        <div><b>Check your email</b></div>
        <p>We sent a sign-in link to <b>${esc(this.sentTo)}</b>. Open it in this browser to finish signing in.</p>
        <div class="muted small">Not there after a minute? Check spam, or <a href="#" data-act="retry">use a different address</a>.</div>`;
    } else {
      this.pop.innerHTML = `
        <form>
          <div><b>Sign in</b></div>
          <p class="muted small">Your library syncs to your account, so it's backed up and on every computer you use. Signing in also lets you use Opus designs.</p>
          <input type="email" name="email" placeholder="you@example.com" autocomplete="email" required ${this.busy ? 'disabled' : ''} />
          <button class="primary" ${this.busy ? 'disabled' : ''}>${this.busy ? 'Sending…' : 'Email me a sign-in link'}</button>
          ${this.error ? `<div class="note">${esc(this.error)}</div>` : ''}
          <div class="muted small">No password needed. New here? The same link creates your account.</div>
        </form>`;
    }
  }
}
