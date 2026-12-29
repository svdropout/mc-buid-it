// Postgres connection and schema. The schema is created (or brought up to date) when the server
// starts, so a fresh database needs no separate migration step. Every statement is idempotent.

import pg from 'pg';

export type Db = pg.Pool;

const SCHEMA = `
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  created timestamptz not null default now()
);

create table if not exists sessions (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  created timestamptz not null default now(),
  expires timestamptz not null
);
create index if not exists sessions_user on sessions(user_id);

-- The account's copy of the library: one row per item (metadata), blocks in library_files.
create table if not exists library_items (
  user_id uuid not null references users(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text not null,
  created bigint not null,
  modified bigint not null,
  sx int not null check (sx between 1 and 1024),
  sy int not null check (sy between 1 and 1024),
  sz int not null check (sz between 1 and 1024),
  count int not null default 0,
  anchor jsonb not null,
  thumb text not null default '',
  source jsonb,
  deleted boolean not null default false,
  primary key (user_id, id)
);

-- Added later: AI items carry their Opus plan in the file (plan), and an edited plan changes the
-- blocks (blocks_at, ms; null on older rows means "when it was created").
alter table library_items add column if not exists plan boolean not null default false;
alter table library_items add column if not exists blocks_at bigint;

-- One-item backup zip per library item (the same format as "Export library").
create table if not exists library_files (
  user_id uuid not null references users(id) on delete cascade,
  id text not null,
  data bytea not null,
  primary key (user_id, id)
);

-- Opus designs used per user per UTC day.
create table if not exists design_usage (
  user_id uuid not null references users(id) on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);
`;

let pool: Db | null = null;
let ready: Promise<Db> | null = null;

/** The shared pool, with the schema in place. Null when no database is configured. */
export function getDb(url: string | undefined): Promise<Db> | null {
  if (!url) return null;
  if (!ready) {
    // Railway's private network (*.railway.internal) is plain TCP; anything else gets TLS.
    // Railway's public proxy uses a self-signed certificate, so it isn't verified.
    const host = new URL(url).hostname;
    const local = host.endsWith('.railway.internal') || host === 'localhost' || host === '127.0.0.1';
    pool = new pg.Pool({
      connectionString: url,
      ssl: local ? false : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL_MAX) || 10,
    });
    pool.on('error', (err) => console.error('Postgres pool error', err));
    const p = pool;
    ready = p.query(SCHEMA).then(() => p, (err) => { ready = null; throw err; });
  }
  return ready;
}
