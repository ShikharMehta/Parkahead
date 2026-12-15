// Wiring for Supabase Edge Functions (Deno).

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { SupabaseStore } from './supabase-store.ts';
import type { Ctx } from './handlers.ts';

export function edgeCtx(): Ctx {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const qrSecret = Deno.env.get('QR_SIGNING_SECRET');
  if (!qrSecret) throw new Error('QR_SIGNING_SECRET is not set');
  return {
    store: new SupabaseStore(admin),
    qrSecret,
    now: () => new Date(),
    getUserId: async (req: Request) => {
      const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
      if (!token) return null;
      const { data } = await admin.auth.getUser(token);
      return data.user?.id ?? null;
    },
  };
}
