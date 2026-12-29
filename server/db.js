// Postgres access. Production uses DATABASE_URL; local development and tests
// use PGlite (Postgres compiled to WebAssembly), so nothing has to be installed.
import { qualify } from './qualify.js';

const SCHEMA = `
create schema if not exists ballot;
create table if not exists users(
  id text primary key, email text not null unique, name text not null,
  password text not null, created_at timestamptz not null default now());
create table if not exists sessions(
  token_hash text primary key, user_id text not null references users(id) on delete cascade,
  expires_at timestamptz not null);
create table if not exists elections(
  id text primary key, owner_id text not null references users(id) on delete cascade,
  title text not null, description text not null default '', duration_seconds int not null,
  admin_address text not null, opened_at bigint, closes_at bigint, closed_at bigint,
  created_at timestamptz not null default now());
create table if not exists candidates(
  id text primary key, election_id text not null references elections(id) on delete cascade,
  position int not null, name text not null, statement text not null default '');
create table if not exists voters(
  id text primary key, election_id text not null references elections(id) on delete cascade,
  label text not null, address text not null, invite_hash text not null unique,
  user_id text references users(id) on delete set null, claimed_at timestamptz,
  unique(election_id, user_id));
create table if not exists ledger(
  election_id text not null references elections(id) on delete cascade,
  seq int not null, sender text not null, method text not null, args text not null,
  time bigint not null, prev text not null, hash text not null,
  primary key(election_id, seq));
create table if not exists notices(
  id serial primary key, user_id text not null references users(id) on delete cascade,
  election_id text references elections(id) on delete cascade, text text not null,
  is_read boolean not null default false, created_at timestamptz not null default now());
create table if not exists rate_limits(key text primary key, hits int not null, resets_at bigint not null);

-- Added for secret ballots, quorum, abstention, scheduling and email-locked seats.
-- "if not exists" keeps this safe to run against a database created by the first release.
alter table elections add column if not exists secret boolean not null default false;
alter table elections add column if not exists quorum int not null default 0;
alter table elections add column if not exists abstain boolean not null default false;
alter table elections add column if not exists scheduled_at bigint;
alter table elections add column if not exists finalised boolean not null default false;
alter table voters add column if not exists email text;
alter table voters add column if not exists voted boolean not null default false;
-- One row per ballot paper, created at opening. Nothing here refers to a seat or a person,
-- and there is no timestamp: who voted is on voters, what was chosen is only here.
create table if not exists ballots(
  election_id text not null references elections(id) on delete cascade,
  address text not null, choice int, primary key(election_id, address));
create table if not exists audit(
  id serial primary key, election_id text not null references elections(id) on delete cascade,
  actor text not null, action text not null, detail text not null default '',
  created_at timestamptz not null default now());
create index if not exists ledger_hash on ballot.ledger(hash);
`;

export async function openDatabase({ url = process.env.DATABASE_URL, dataDir } = {}) {
  let db;
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({
      connectionString: url,
      max: 3,
      ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: true },
    });
    db = {
      query: async (sql, params) => (await pool.query(qualify(sql), params)).rows,
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('begin');
          const out = await fn(async (sql, params) => (await client.query(qualify(sql), params)).rows);
          await client.query('commit');
          return out;
        } catch (error) {
          await client.query('rollback');
          throw error;
        } finally {
          client.release();
        }
      },
      exec: (sql) => pool.query(sql),
      close: () => pool.end(),
    };
  } else {
    // Indirect specifier so the dev-only package is not traced into the deployment.
    const name = '@electric-sql/pglite';
    const { PGlite } = await import(name);
    const lite = new PGlite(dataDir);
    db = {
      query: async (sql, params) => (await lite.query(qualify(sql), params)).rows,
      tx: (fn) => lite.transaction((t) => fn(async (sql, params) => (await t.query(qualify(sql), params)).rows)),
      exec: (sql) => lite.exec(sql),
      close: () => lite.close(),
    };
  }
  // Altering a table takes an exclusive lock even when there is nothing to add, which
  // could collide with votes on another instance, so an up to date schema is left alone.
  const current = await db.query(
    "select 1 as x from information_schema.columns where table_schema = 'ballot' and table_name = 'voters' and column_name = 'voted'");
  if (!current.length) await db.exec(qualify(SCHEMA));
  return db;
}
