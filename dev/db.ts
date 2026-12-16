// Embedded Postgres (PGlite) with the ParkAhead migrations and demo seed.
// Used by the tests and the local demo server; not used in production.

import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const supabaseDir = fileURLToPath(new URL('../supabase/', import.meta.url));

// Minimal stand-in for what Supabase provides: auth schema, auth.uid(), and roles.
const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`;

const GRANTS = `
  grant usage on schema public to anon, authenticated, service_role;
  -- Same table grants as Supabase: row-level security is what limits access.
  grant select, insert, update, delete on all tables in schema public to anon, authenticated;
  grant all on all tables in schema public to service_role;
`;

export const SITE = '11111111-1111-4111-8111-111111111111';
export const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
/** Demo mall manager (owner of DLF Mall of India). */
export const USER_OPS = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
/** Demo ParkAhead admin. */
export const USER_ADMIN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

export async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  for (const f of readdirSync(join(supabaseDir, 'migrations')).sort()) {
    await db.exec(readFileSync(join(supabaseDir, 'migrations', f), 'utf8'));
  }
  await db.exec(readFileSync(join(supabaseDir, 'seed.sql'), 'utf8'));
  await db.exec(GRANTS);
  await db.exec(`
    insert into auth.users values ('${USER_A}'), ('${USER_B}'), ('${USER_OPS}'), ('${USER_ADMIN}');
    insert into public.profiles (id, full_name, role) values
      ('${USER_OPS}', 'Demo mall manager', 'operator'), ('${USER_ADMIN}', 'ParkAhead admin', 'admin')
    on conflict (id) do update set full_name = excluded.full_name, role = excluded.role;
    insert into public.site_members (site_id, user_id, role) values ('${SITE}', '${USER_OPS}', 'owner');
  `);
  return db;
}

/** Run a query as a signed-in driver, then return to the superuser. */
export async function asUser<T = any>(db: PGlite, userId: string, sql: string, params: any[] = []) {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error('bad user id');
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try {
    return await db.query<T>(sql, params);
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}
