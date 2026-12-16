// Scheduled every few minutes: expires bookings and sends queued refunds to Razorpay.
// Call with header x-worker-key: <PARKAHEAD_WORKER_KEY>.
import { handlePaymentsWorker } from '../_shared/handlers.ts';
import { edgeCtx } from '../_shared/edge.ts';

const ctx = edgeCtx();
Deno.serve((req) => handlePaymentsWorker(req, ctx));
