// Accounts (Supabase Auth). Everything that talks to Supabase from the browser goes through
// this file and src/library/cloudStore.ts, so another provider would only replace those two.
//
// When VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY aren't set, accounts are off and the
// app works exactly as before (library in this browser only, designs without sign-in).

import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabase: SupabaseClient | null = url && key
  ? createClient(url, key, { auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: true } })
  : null;

export interface User { id: string; email: string }

type Listener = (user: User | null) => void;

class Account {
  user: User | null = null;
  private session: Session | null = null;
  private listeners = new Set<Listener>();
  /** True once the saved session (if any) has been read. */
  ready = !supabase;
  /** Set when a sign-in link couldn't be used (e.g. opened in a different browser). */
  linkProblem = '';

  constructor() {
    const arrivedWithCode = new URLSearchParams(location.search).has('code');
    supabase?.auth.onAuthStateChange((_event, session) => {
      if (_event === 'INITIAL_SESSION' && arrivedWithCode && !session) {
        this.linkProblem = 'That sign-in link didn\'t work. Open it in the same browser you asked for it from, or send a new one.';
      }
      // Runs inside Supabase's auth lock: don't call other Supabase methods synchronously here.
      const prev = this.user?.id;
      this.session = session;
      this.user = session?.user ? { id: session.user.id, email: session.user.email ?? '' } : null;
      this.ready = true;
      if (prev !== this.user?.id || _event === 'INITIAL_SESSION') setTimeout(() => this.emit(), 0);
      // Remove ?code=… from the address bar after a sign-in link.
      if (_event === 'INITIAL_SESSION' && new URLSearchParams(location.search).has('code')) {
        const u = new URL(location.href);
        u.searchParams.delete('code');
        history.replaceState(null, '', u);
      }
    });
  }

  get enabled(): boolean { return !!supabase; }

  subscribe(fn: Listener): void { this.listeners.add(fn); }
  private emit(): void { for (const fn of this.listeners) fn(this.user); }

  /** A fresh access token for calls to our own server, or null when signed out. */
  async token(): Promise<string | null> {
    if (!supabase) return null;
    const { data } = await supabase.auth.getSession(); // refreshes the token when it's about to expire
    return data.session?.access_token ?? this.session?.access_token ?? null;
  }

  /** Emails a sign-in link that brings the user back to this page. */
  async sendLink(email: string): Promise<void> {
    if (!supabase) throw new Error('Accounts aren\'t set up on this site.');
    const back = new URL(location.href);
    back.hash = '';
    back.searchParams.delete('code');
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: back.toString() } });
    if (error) throw new Error(friendlyAuthError(error.message));
  }

  async signOut(): Promise<void> {
    await supabase?.auth.signOut();
  }
}

function friendlyAuthError(msg: string): string {
  if (/rate limit/i.test(msg)) return 'Too many sign-in emails were sent recently. Wait a few minutes and try again.';
  if (/invalid/i.test(msg) && /email/i.test(msg)) return 'That email address doesn\'t look right.';
  return msg;
}

export const account = new Account();
