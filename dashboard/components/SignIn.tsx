'use client';

import { useState, type FormEvent } from 'react';
import { useAuth } from '@/lib/auth';

/** Email one-time-code sign-in (live mode). Only existing site team members can sign in. */
export function SignIn() {
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!sent) {
        await auth.sendCode?.(email.trim());
        setSent(true);
      } else {
        await auth.verifyCode?.(email.trim(), code.trim());
      }
    } catch (err) {
      const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
      const limited = /rate limit|security purposes|seconds/i.test(reason);
      setError(
        (sent ? 'That code did not work.' : 'Could not send a code to that address.') +
          (limited ? ' Too many emails were sent recently; wait a while and try again.' : '') +
          reason,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <form className="card signin-card" onSubmit={submit}>
        <div className="brand dark"><span className="logo">P</span> ParkAhead</div>
        <h1>Operator sign-in</h1>
        <label>Work email<input type="email" required value={email} disabled={sent} onChange={(e) => setEmail(e.target.value)} /></label>
        {sent && <label>Code from your email<input inputMode="numeric" required value={code} onChange={(e) => setCode(e.target.value)} /></label>}
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>{sent ? 'Sign in' : 'Send code'}</button>
      </form>
    </div>
  );
}
