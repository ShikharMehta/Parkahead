// Driver app REST API: malls, quotes, bookings, QR codes. See handleAppApi for routes.
import { handleAppApi } from '../_shared/handlers.ts';
import { edgeCtx, withCors } from '../_shared/edge.ts';

const ctx = edgeCtx();
Deno.serve(withCors((req) => handleAppApi(req, ctx)));
