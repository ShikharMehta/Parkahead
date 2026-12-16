import type { ReactNode } from 'react';

// Who runs ParkAhead. Set these at build time (Vercel env vars) before publishing.
export const OPERATOR = process.env.NEXT_PUBLIC_LEGAL_ENTITY || '[Company name]';
export const CONTACT = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || '[support email]';
export const UPDATED = '17 December 2026';

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="legal">
      <div className="brand dark"><span className="logo">P</span> ParkAhead</div>
      <h1>{title}</h1>
      <p className="muted">Last updated {UPDATED}</p>
      {children}
    </main>
  );
}
