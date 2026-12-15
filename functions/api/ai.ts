// Cloudflare Pages Function: /api/ai — shared logic in netlify/functions/ai.mts.
import { handle, type Env } from "../../netlify/functions/ai.mts";

export const onRequest: PagesFunction<Env> = ({ request, env }) => handle(request, env);
