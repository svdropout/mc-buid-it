// Accounts (email + password) on our own server: see server/auth.ts. The session lives in an
// HttpOnly cookie, so this file never sees a token; same-site fetches send the cookie.
//
// When the server has no database (or there's no server, e.g. `vite preview`), accounts are off
// and the app works without them (library in this browser only).

export interface User { id: string; email: string }

type Listener = (user: User | null) => void;

async function post(path: string, body?: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  } catch {
    throw new Error('Couldn\'t reach the server. Check your connection and try again.');
  }
  const j = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof j.error === 'string' ? j.error : `The server answered HTTP ${res.status}.`);
  return j;
}

class Account {
  user: User | null = null;
  /** True when the server has accounts. Known once `ready`. */
  enabled = false;
  /** True once the server has said who's signed in. */
  ready = false;
  /** Set when the session ended on its own (expired, or signed out elsewhere). */
  expiredNote = '';
  private listeners = new Set<Listener>();

  constructor() { void this.refresh(); }

  subscribe(fn: Listener): void { this.listeners.add(fn); }
  private emit(): void { for (const fn of this.listeners) fn(this.user); }

  private setUser(user: User | null): void {
    const changed = user?.id !== this.user?.id;
    this.user = user;
    if (changed || !this.ready) { this.ready = true; this.emit(); }
  }

  /** Asks the server who's signed in. */
  async refresh(): Promise<void> {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      const j = res.ok ? await res.json() as { enabled?: boolean; user?: User | null } : {};
      this.enabled = !!j.enabled;
      this.setUser(j.user ?? null);
    } catch {
      this.enabled = false;
      this.setUser(null);
    }
  }

  async signIn(email: string, password: string): Promise<void> {
    const j = await post('/api/auth/signin', { email, password });
    this.setUser(j.user as User);
  }

  async signUp(email: string, password: string): Promise<void> {
    const j = await post('/api/auth/signup', { email, password });
    this.setUser(j.user as User);
  }

  async changePassword(current: string, password: string): Promise<void> {
    await post('/api/auth/password', { current, password });
  }

  async signOut(): Promise<void> {
    try { await post('/api/auth/signout'); } finally { this.setUser(null); }
  }

  /** Called when the server says the session is gone (HTTP 401). */
  expired(): void {
    if (!this.user) return;
    this.expiredNote = 'You were signed out. Sign in again to keep syncing your library.';
    this.setUser(null);
  }
}

export const account = new Account();
