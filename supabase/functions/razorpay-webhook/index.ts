// Razorpay webhook: confirms payments even if the driver closed the app, records failures and refunds.
import { handleRazorpayWebhook } from '../_shared/handlers.ts';
import { edgeCtx } from '../_shared/edge.ts';

const ctx = edgeCtx();
Deno.serve((req) => handleRazorpayWebhook(req, ctx));
