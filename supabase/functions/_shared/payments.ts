// Payment gateway: Razorpay (Orders API + Standard Checkout + Route).
// Runtime-neutral: Web Crypto and fetch only.

import { hmacHex, safeEqual } from './crypto.ts';

export interface OrderTransfer {
  account: string;     // Route linked account, acc_...
  amount: number;      // paise
}

export interface NewOrder {
  amount: number;      // paise
  currency: 'INR';
  receipt: string;     // <= 40 characters
  notes: Record<string, string>;
  transfer?: OrderTransfer;
}

export interface PaymentGateway {
  /** Public key id, given to Checkout. */
  keyId: string;
  createOrder(o: NewOrder): Promise<{ id: string }>;
  /** Refunds a captured payment; reverseTransfer recovers the mall's share from its linked account. */
  refund(paymentId: string, amountPaise: number, reverseTransfer: boolean, notes?: Record<string, string>): Promise<{ id: string; status: string }>;
  /** Checkout success callback: HMAC-SHA256 of "<order_id>|<payment_id>" with the key secret. */
  verifyPayment(orderId: string, paymentId: string, signature: string): Promise<boolean>;
  /** Webhook: HMAC-SHA256 of the raw body with the webhook secret. */
  verifyWebhook(rawBody: string, signature: string | null): Promise<boolean>;
}

export class GatewayError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const toPaise = (rupees: number | string) => Math.round(Number(rupees) * 100);

export class RazorpayGateway implements PaymentGateway {
  keyId: string;
  keySecret: string;
  webhookSecret: string | null;
  fetchImpl: typeof fetch;
  base = 'https://api.razorpay.com/v1';

  constructor(opts: { keyId: string; keySecret: string; webhookSecret?: string | null; fetchImpl?: typeof fetch }) {
    this.keyId = opts.keyId;
    this.keySecret = opts.keySecret;
    this.webhookSecret = opts.webhookSecret ?? null;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async call(method: string, path: string, body?: unknown) {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers: {
        authorization: 'Basic ' + btoa(`${this.keyId}:${this.keySecret}`),
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const desc = (data as { error?: { description?: string } })?.error?.description ?? `HTTP ${res.status}`;
      throw new GatewayError(res.status, `RAZORPAY_ERROR: ${desc}`);
    }
    return data;
  }

  async createOrder(o: NewOrder) {
    const body: Record<string, unknown> = { amount: o.amount, currency: o.currency, receipt: o.receipt.slice(0, 40), notes: o.notes };
    if (o.transfer && o.transfer.amount > 0) {
      body.transfers = [{
        account: o.transfer.account,
        amount: o.transfer.amount,
        currency: o.currency,
        notes: { booking_id: o.notes.booking_id ?? '' },
        linked_account_notes: ['booking_id'],
        on_hold: false,
      }];
    }
    const data = await this.call('POST', '/orders', body);
    return { id: data.id as string };
  }

  async refund(paymentId: string, amountPaise: number, reverseTransfer: boolean, notes: Record<string, string> = {}) {
    const body: Record<string, unknown> = { amount: amountPaise, speed: 'normal', notes };
    if (reverseTransfer) body.reverse_all = true;
    const data = await this.call('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, body);
    return { id: data.id as string, status: (data.status as string) ?? 'pending' };
  }

  async verifyPayment(orderId: string, paymentId: string, signature: string) {
    if (!orderId || !paymentId || !signature) return false;
    return safeEqual(await hmacHex(this.keySecret, `${orderId}|${paymentId}`), signature);
  }

  async verifyWebhook(rawBody: string, signature: string | null) {
    if (!this.webhookSecret || !signature) return false;
    return safeEqual(await hmacHex(this.webhookSecret, rawBody), signature);
  }
}
