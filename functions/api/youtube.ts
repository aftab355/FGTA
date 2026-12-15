// Cloudflare Pages Function: /api/youtube
// The logic (quota-saving calls, fresh + last-good caches, stale fallback)
// lives in netlify/functions/youtube.mts and is shared by both hosts.
//
// What Netlify's CDN cache did ("every other viewer's poll never reaches the
// function"), the Workers Cache API does here: one answer per Cloudflare data
// centre, kept for the max-age the handler sets (30 s live, 300 s archive).
import { handle, type Env } from "../../netlify/functions/youtube.mts";

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const cache = caches.default;
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await handle(request, env);
  if (res.ok) waitUntil(cache.put(request, res.clone()));
  return res;
};
