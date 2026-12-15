import type { PGlite } from '@electric-sql/pglite';

export { freshDb, asUser, SITE, USER_A, USER_B } from '../dev/db.ts';

export async function one<T = any>(db: PGlite, sql: string, params: any[] = []): Promise<T> {
  const r = await db.query<T>(sql, params);
  return r.rows[0];
}

export const num = (v: unknown) => Number(v);
