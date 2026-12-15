# Hosting on Cloudflare Pages

The site has no build step: Cloudflare publishes the repository as it is, and
runs the two server functions from `functions/api/`. Free plan limits that
matter here: 500 builds a month, unlimited bandwidth and requests for the
static files, 100,000 function calls a day.

## Set up (once, about five minutes)

1. Sign in at dash.cloudflare.com → **Workers & Pages** → **Create** →
   the **Pages** tab → **Connect to Git**. (If it offers a Worker first, pick
   Pages: the `functions/` folder is a Pages convention.)
2. Authorise GitHub and pick **aftab355/FGTA**.
3. Build settings:
   - Production branch: `main`
   - Framework preset: **None**
   - Build command: *leave empty*
   - Build output directory: *leave empty* (publishes the repository root)
4. **Save and Deploy.** The site is then at `https://<project>.pages.dev`.

## The server functions' keys

Only the 2026 site's streaming panel and AI commentary use these; the 2027 site
needs none of them. Without them both endpoints answer `not_configured` and
the 2026 site says so instead of breaking.

Project → **Settings** → **Variables and Secrets** → add, as **Secret**, for
Production:

| Name | What |
|---|---|
| `YOUTUBE_API_KEY` | YouTube Data API key (docs/youtube-live.md) |
| `YOUTUBE_CHANNEL_ID` | The channel id (public; also in 2026.html) |
| `ANTHROPIC_API_KEY` | Only if you want the 2026 AI commentary back |

Secrets take effect on the next deploy: **Deployments** → latest → **Retry
deployment**.

## Moving people over from Netlify

- **Logins and cached data don't move with the address.** They live in each
  browser, per site address, so everyone signs in once on the new address. An
  installed phone app (Add to Home Screen) has to be re-added from the new
  address.
- **Supabase** needs nothing for password sign-in. If you ever use email links
  (magic link, password reset), add the new address in Supabase →
  Authentication → URL Configuration.
- Keep the Netlify site up until everyone has moved. To send old links
  across, a one-line `_redirects` file on the Netlify deploy does it:
  `/*  https://<project>.pages.dev/:splat  301`. That would also redirect
  Cloudflare's own site, so it belongs only on Netlify. Leave it out of this
  repository.

## How the pieces map

| Netlify | Cloudflare Pages |
|---|---|
| `netlify/functions/youtube.mts` | `functions/api/youtube.ts`, which calls the same handler |
| `netlify/functions/ai.mts` | `functions/api/ai.ts`, which calls the same handler |
| Netlify CDN cache for `/api/youtube` | Workers Cache API, one answer per data centre |
| `[[headers]]` in `netlify.toml` | `_headers` |

The function logic lives once, in `netlify/functions/*.mts`, as `handle(req, env)`;
each host passes its own environment. Both hosts can run at the same time.

`/admin.html` and `/2026.html` redirect to `/admin` and `/2026` on Pages. The site
links to the short forms, which Netlify and GitHub Pages serve as well.

Checked locally with `wrangler pages dev .`. The pages, assets, `_headers` and
both functions answer as described above.
