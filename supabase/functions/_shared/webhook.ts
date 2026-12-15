// Signed webhooks from a site's parking system.
// Headers: x-parkahead-site (site id), x-parkahead-timestamp (unix seconds),
// x-parkahead-signature = hex HMAC-SHA256 of "<timestamp>.<raw body>" with the site's secret.

import { hmacHex, safeEqual } from './crypto.ts';

export const TOLERANCE_SECONDS = 300;

export function signWebhook(secret: string, timestamp: number, body: string): Promise<string> {
  return hmacHex(secret, `${timestamp}.${body}`);
}

export async function verifyWebhook(
  secret: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
  body: string,
  now: Date,
): Promise<boolean> {
  const ts = Number(timestampHeader);
  if (!timestampHeader || !Number.isFinite(ts) || !signatureHeader) return false;
  if (Math.abs(now.getTime() / 1000 - ts) > TOLERANCE_SECONDS) return false;   // blocks replays
  return safeEqual(await signWebhook(secret, ts, body), signatureHeader.toLowerCase());
}
