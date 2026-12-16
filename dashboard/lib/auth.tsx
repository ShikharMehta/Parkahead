'use client';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export const MODE = process.env.NEXT_PUBLIC_PARKAHEAD_MODE === 'supabase' ? 'supabase' : 'demo';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** Demo sign-ins built into the demo server. */
export const DEMO_USERS = [
  { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', label: 'Mall manager (DLF)' },
  { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', label: 'ParkAhead admin' },
];

export interface Auth {
  mode: 'demo' | 'supabase';
  ready: boolean;
  signedIn: boolean;
  label: string;
  apiBase: string;
  headers(): Promise<Record<string, string>>;
  /** Demo only. */
  demoUserId?: string;
  setDemoUser?(id: string): void;
  /** Live only. */
  sendCode?(email: string): Promise<void>;
  verifyCode?(email: string, code: string): Promise<void>;
  signOut?(): Promise<void>;
}

const AuthContext = createContext<Auth | null>(null);

function readDemoUser(): string {
  try {
    return localStorage.getItem('parkahead.demoUser') || DEMO_USERS[0].id;
  } catch {
    return DEMO_USERS[0].id;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [demoUserId, setDemoUserId] = useState<string>(DEMO_USERS[0].id);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const supabase: SupabaseClient | null = useMemo(
    () => (MODE === 'supabase' ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null),
    [],
  );

  useEffect(() => {
    if (!supabase) {
      setDemoUserId(readDemoUser());
      setReady(true);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setEmail(data.session?.user.email ?? null);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setEmail(session?.user.email ?? null));
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  const auth: Auth = supabase
    ? {
        mode: 'supabase',
        ready,
        signedIn: !!email,
        label: email ?? '',
        apiBase: SUPABASE_URL,
        headers: async () => {
          const token = (await supabase.auth.getSession()).data.session?.access_token ?? SUPABASE_ANON_KEY;
          return { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY };
        },
        sendCode: async (e) => {
          // New staff can sign in with any email; they see a site only once ParkAhead adds or invites them.
          const { error } = await supabase.auth.signInWithOtp({ email: e, options: { shouldCreateUser: true } });
          if (error) throw error;
        },
        verifyCode: async (e, code) => {
          const { error } = await supabase.auth.verifyOtp({ email: e, token: code, type: 'email' });
          if (error) throw error;
        },
        signOut: async () => {
          await supabase.auth.signOut();
        },
      }
    : {
        mode: 'demo',
        ready,
        signedIn: true,
        label: DEMO_USERS.find((u) => u.id === demoUserId)?.label ?? 'Demo',
        apiBase: '',
        headers: async () => ({ 'x-demo-user': demoUserId }),
        demoUserId,
        setDemoUser: (id) => {
          try {
            localStorage.setItem('parkahead.demoUser', id);
          } catch {
            /* private mode: keep it for this visit only */
          }
          setDemoUserId(id);
        },
      };

  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const a = useContext(AuthContext);
  if (!a) throw new Error('useAuth outside AuthProvider');
  return a;
}
