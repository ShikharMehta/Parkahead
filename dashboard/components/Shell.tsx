'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type SiteRef } from '@/lib/api';
import { DEMO_USERS, useAuth, type Auth } from '@/lib/auth';
import { SignIn } from './SignIn';

interface SiteCtx {
  site: SiteRef;
  auth: Auth;
  canEdit: boolean;
  isAdmin: boolean;
  call<T>(method: string, path: string, body?: unknown): Promise<T>;
}

const Ctx = createContext<SiteCtx | null>(null);
export const useSite = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSite outside Shell');
  return c;
};

const NAV = [
  { href: '/', label: 'Overview' },
  { href: '/bookings/', label: 'Bookings' },
  { href: '/pricing/', label: 'Pricing' },
  { href: '/zones/', label: 'Zones' },
  { href: '/settings/', label: 'Settings' },
];

const ROLE_LABEL: Record<string, string> = { owner: 'Owner', manager: 'Manager', viewer: 'Viewer', admin: 'ParkAhead admin' };

export function Shell({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const pathname = usePathname();
  const [sites, setSites] = useState<SiteRef[] | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.ready || !auth.signedIn) return;
    setSites(null);
    api<SiteRef[]>(auth, 'GET', '/sites')
      .then((s) => {
        setSites(s);
        setSiteId((cur) => (s.some((x) => x.id === cur) ? cur : s[0]?.id ?? null));
        setError(null);
      })
      .catch((e) => setError(e.message));
    // Reload when the signed-in user changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.ready, auth.signedIn, auth.demoUserId, auth.label]);

  const site = sites?.find((s) => s.id === siteId) ?? null;
  const call = useCallback(
    <T,>(method: string, path: string, body?: unknown) => api<T>(auth, method, `/sites/${siteId}${path}`, body),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [siteId, auth.demoUserId, auth.label],
  );

  if (!auth.ready) return null;
  if (!auth.signedIn) return <SignIn />;

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <span className="logo">P</span> ParkAhead <span className="brand-sub">for operators</span>
        </div>
        {sites && sites.length > 1 && (
          <select className="site-select" value={siteId ?? ''} onChange={(e) => setSiteId(e.target.value)} aria-label="Site">
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        {site && (
          <div className="site-card">
            <div className="site-name">{site.name}</div>
            <div className="muted small">{site.city} · {ROLE_LABEL[site.role]}</div>
          </div>
        )}
        <nav>
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={pathname === n.href || pathname === n.href.replace(/\/$/, '') ? 'active' : ''}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-foot">
          {auth.mode === 'demo' ? (
            <label className="small">
              <span className="muted">Demo: signed in as</span>
              <select value={auth.demoUserId} onChange={(e) => auth.setDemoUser?.(e.target.value)}>
                {DEMO_USERS.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
              </select>
            </label>
          ) : (
            <div className="small">
              <div className="muted">{auth.label}</div>
              <button className="link" onClick={() => auth.signOut?.()}>Sign out</button>
            </div>
          )}
        </div>
      </aside>
      <main className="content">
        {error && <div className="alert">{error}</div>}
        {sites && sites.length === 0 && <div className="empty">Your account is not linked to a site yet. Ask ParkAhead to add you.</div>}
        {!sites && !error && <div className="muted">Loading…</div>}
        {site && (
          <Ctx.Provider
            key={`${site.id}:${auth.demoUserId ?? auth.label}`}
            value={{ site, auth, call, canEdit: site.role !== 'viewer', isAdmin: site.role === 'admin' }}
          >
            {children}
          </Ctx.Provider>
        )}
      </main>
    </div>
  );
}
