// A site's parking system (ANPR) reports a plate at a gate; reply says whether to open.
import { handleSiteWebhook } from '../_shared/handlers.ts';
import { edgeCtx } from '../_shared/edge.ts';

const ctx = edgeCtx();
Deno.serve((req) => handleSiteWebhook(req, ctx));
