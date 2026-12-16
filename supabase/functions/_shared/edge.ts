// Wiring for Supabase Edge Functions (Deno).

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { SupabaseStore } from './supabase-store.ts';
import type { Ctx } from './handlers.ts';

export function edgeCtx(): Ctx {
  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const qrSecret = Deno.env.get('QR_SIGNING_SECRET');
  if (!qrSecret) throw new Error('QR_SIGNING_SECRET is not set');

  // Client that acts as the signed-in driver, so auth.uid() and row-level security apply.
  const asUser = (token: string) => createClient(url, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  return {
    store: new SupabaseStore(admin, asUser),
    qrSecret,
    now: () => new Date(),
    getUser: async (req: Request) => {
      const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
      if (!token) return null;
      const { data } = await admin.auth.getUser(token);
      return data.user ? { id: data.user.id, token } : null;
    },
    // Never enable test payments in production.
    testPayments: Deno.env.get('PARKAHEAD_TEST_PAYMENTS') === 'true',
  };
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, OPTIONS',
};

/** Lets the web dashboard and web app call the API from another origin (auth is by bearer token, not cookies). */
export function withCors(handler: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const res = await handler(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  };
}
