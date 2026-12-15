// QR scanner at a gate: verify the code and open or keep the barrier shut.
import { handleQrScan } from '../_shared/handlers.ts';
import { edgeCtx } from '../_shared/edge.ts';

const ctx = edgeCtx();
Deno.serve((req) => handleQrScan(req, ctx));
