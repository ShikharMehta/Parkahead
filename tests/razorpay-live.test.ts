// Talks to Razorpay's real test mode. Runs only when RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set
// (GitHub Actions secrets); skipped otherwise. Never use live keys here.
import { describe, it, expect } from 'vitest';
import { RazorpayGateway } from '../supabase/functions/_shared/payments.ts';

const keyId = process.env.RAZORPAY_KEY_ID ?? '';
const keySecret = process.env.RAZORPAY_KEY_SECRET ?? '';

describe.skipIf(!keyId || !keySecret)('Razorpay test mode (live)', () => {
  it('uses test keys only', () => {
    // Safe to report: the key id's prefix says the mode and contains nothing secret.
    const trimmed = keyId.trim();
    const problems = [
      trimmed !== keyId ? 'RAZORPAY_KEY_ID has spaces or line breaks around it' : '',
      keySecret.trim() !== keySecret ? 'RAZORPAY_KEY_SECRET has spaces or line breaks around it' : '',
      !trimmed.startsWith('rzp_test_') ? `RAZORPAY_KEY_ID starts with "${trimmed.slice(0, 9)}", expected "rzp_test_" (a test key)` : '',
    ].filter(Boolean);
    expect(problems).toEqual([]);
  });

  it('creates an order and reads it back', async () => {
    const gw = new RazorpayGateway({ keyId, keySecret });
    const order = await gw.createOrder({
      amount: 8000, currency: 'INR', receipt: `ci-${Date.now()}`, notes: { booking_id: 'ci-check', kind: 'booking' },
    });
    expect(order.id).toMatch(/^order_/);
    const fetched = await gw.call('GET', `/orders/${order.id}`);
    expect(fetched).toMatchObject({ id: order.id, amount: 8000, currency: 'INR', status: 'created' });
  }, 30_000);

  it('rejects a forged checkout signature', async () => {
    const gw = new RazorpayGateway({ keyId, keySecret });
    expect(await gw.verifyPayment('order_x', 'pay_x', 'forged')).toBe(false);
  });
});
