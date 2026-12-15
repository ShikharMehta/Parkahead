// Signed QR codes for gate entry and exit.
// Format: PA1.<payload>.<signature>, payload = {"b": booking id, "n": nonce, "e": expiry (unix s)}.
// Codes are issued once and stay valid until a day after the booked end, so they
// still work in basements with no mobile signal. Reuse is blocked by the booking
// status: a car can enter once and exit once.

import { b64urlEncode, b64urlDecodeToString, hmacB64url, safeEqual } from './crypto.ts';

export class QrError extends Error {
  code: 'invalid' | 'expired';
  constructor(code: 'invalid' | 'expired') {
    super(code);
    this.code = code;
  }
}

export async function signQr(
  p: { bookingId: string; nonce: string; expiresAt: Date },
  secret: string,
): Promise<string> {
  const payload = b64urlEncode(JSON.stringify({ b: p.bookingId, n: p.nonce, e: Math.floor(p.expiresAt.getTime() / 1000) }));
  return `PA1.${payload}.${await hmacB64url(secret, payload)}`;
}

export async function verifyQr(token: string, secret: string, now: Date): Promise<{ bookingId: string; nonce: string }> {
  const parts = typeof token === 'string' ? token.trim().split('.') : [];
  if (parts.length !== 3 || parts[0] !== 'PA1') throw new QrError('invalid');
  const expected = await hmacB64url(secret, parts[1]);
  if (!safeEqual(expected, parts[2])) throw new QrError('invalid');
  let body: { b?: unknown; n?: unknown; e?: unknown };
  try {
    body = JSON.parse(b64urlDecodeToString(parts[1]));
  } catch {
    throw new QrError('invalid');
  }
  if (typeof body.b !== 'string' || typeof body.n !== 'string' || typeof body.e !== 'number') throw new QrError('invalid');
  if (now.getTime() / 1000 > body.e) throw new QrError('expired');
  return { bookingId: body.b, nonce: body.n };
}
