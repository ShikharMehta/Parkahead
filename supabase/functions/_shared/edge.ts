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
