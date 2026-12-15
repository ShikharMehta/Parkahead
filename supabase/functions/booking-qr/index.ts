// Driver app: get the signed entry/exit QR code for a paid booking.
import { handleBookingQr } from '../_shared/handlers.ts';
import { edgeCtx } from '../_shared/edge.ts';

const ctx = edgeCtx();
Deno.serve((req) => handleBookingQr(req, ctx));
