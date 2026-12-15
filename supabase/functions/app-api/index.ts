// Driver app REST API: malls, quotes, bookings, QR codes. See handleAppApi for routes.
import { handleAppApi } from '../_shared/handlers.ts';
import { edgeCtx } from '../_shared/edge.ts';

const ctx = edgeCtx();
Deno.serve((req) => handleAppApi(req, ctx));
