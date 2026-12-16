// Operator dashboard REST API: overview, bookings, pricing, zones, settings. See handleOperatorApi.
import { handleOperatorApi } from '../_shared/handlers.ts';
import { edgeCtx, withCors } from '../_shared/edge.ts';

const ctx = edgeCtx();
Deno.serve(withCors((req) => handleOperatorApi(req, ctx)));
