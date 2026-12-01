# 0007 — Deployment to Vercel (I11)

| Field  | Value                                                                   |
| ------ | ----------------------------------------------------------------------- |
| Status | Accepted by the owner, 1 Dec 2026 (plan approved); verification pending |
| Scope  | I11: first public deployment of the API, the web app and the widget     |

## Context

Until now the app ran only on the owner's machine (Docker Compose). BUILD_ORDER I11 required owner
decisions (hosting, Postgres, domain, `APP_ORIGIN`, `TRUST_PROXY_HOPS`) and a written plan before
any deployment. Evidence for the choices below is the current Vercel documentation as read on
1 Dec 2026; behaviour on the live platform is verified in the I11 steps, not assumed.

## Decisions

1. **Host: Vercel, as a container image.** A new `Dockerfile.vercel` is built by Vercel and runs as a
   Function. The app code is the same as in the local Docker image; the only difference is how it starts.
   The fallback, if the first deploy shows this does not work, is Express as a Vercel Function; that would
   be a new plan, not an improvised change.
2. **No migrations on start.** `Dockerfile.vercel` runs `node apps/api/dist/server.js` only. A scaled-out
   instance must never migrate the database. Migrations are run once by hand
   (`pnpm -F @testimonial-saas/api prisma:migrate:deploy`) against the **direct** connection string, as its
   own approval point. `Dockerfile` (local Compose and CI) is unchanged.
3. **Database: Prisma Postgres** from the Vercel Marketplace, free plan. The app uses the **pooled**
   connection string at runtime (the direct connection has a low cap); the direct string is for migrations.
   The integration sets both: `DATABASE_URL` stays the **direct** string (migrations, the purge script and
   `prisma.config.ts` read only it) and `DATABASE_URL_POOLED` is the pooled one. The API prefers
   `DATABASE_URL_POOLED` when it is set (`runtimeDatabaseUrl` in `config.ts`), so nothing in the project ever has to
   overwrite an integration variable. Local runs have no pooled string and use `DATABASE_URL` as before.
4. **URL: the default `https://<project>.vercel.app`**, project name `testimonial-saas`. HTTPS is terminated by
   Vercel. A custom domain is out of scope.
5. **Production only.** `APP_ORIGIN` is one origin per environment (SEC-02), so Preview deployments, which
   have other URLs, would fail the Origin check by design. Deployment is by CLI only; Git is not connected, so a
   push never deploys.
6. **Environment (Production):** `NODE_ENV=production`, `PORT=3000`, `APP_ORIGIN=https://testimonial-saas.vercel.app`,
   `TRUST_PROXY_HOPS=1` (expected: Vercel's proxy is the only hop; **not yet verified**. The check is that two clients on
   different networks get separate rate-limit buckets, SEC-07, and it is still open), `LOG_LEVEL=info`; every limit keeps its default. No secret is
   stored in the repository.
7. **HSTS.** `Strict-Transport-Security: max-age=31536000` is sent when `APP_ORIGIN` is https (never for local
   http). No `includeSubDomains` or `preload`: the app owns one origin. SRS SEC-03 is updated; a unit test covers it.
8. **Deployment Protection.** If Vercel puts its own login in front of the production URL, `/mcp` and the public
   Wall would return HTML. That setting is shown to the owner and changed only on their decision.

## Accepted limits (stated, not hidden)

- **Rate limits are in memory, per instance** (SEC-07 already said "single instance"). With several instances
  the effective limit is the limit times the number of instances. The 50-token cap per workspace, the per-token and
  per-IP MCP limits and the database constraints still bound the damage. A shared limiter (for example Redis)
  is deferred.
- **Cold starts.** A container Function scales to zero after a period without traffic, so the first request after
  a pause is slow. The image keeps its dev dependencies (known, deferred).
- **Open sign-up on a public URL.** Anyone can create an account and API tokens. This is the MVP design; there is
  no email verification and no CAPTCHA (ADR 0005). Use fake data only.
- **Free plans only.** No paid plan is chosen by this change.

## Consequences

- New file `Dockerfile.vercel`; HSTS middleware in `security-headers.ts`; README "Deploy to Vercel" section.
- The I11 acceptance items stay unchecked in BUILD_ORDER until each is verified on the live URL
  (`docs/demo-check.md`).

## What happened at the first deployment (1 Dec 2026)

Facts from the deployment log and the live checks, so a later reader does not have to rediscover them:

- **The Container preset is required.** The first `vercel deploy --prod` failed with `No Output Directory named "public"`:
  with the project's Framework Preset "Other", Vercel ran `pnpm build` as a static build and ignored
  `Dockerfile.vercel`. `vercel project update testimonial-saas --framework container` fixed it; the next deploy built the
  image from `Dockerfile.vercel` (the log shows `ENV NODE_ENV=production PORT=3000` and `CMD ["node", ...]`, so no migration
  on start). Vercel's docs list the Container Runtime as Beta on all plans.
- **URL.** `testimonial-saas.vercel.app` was already taken by another account, so the production alias is
  `https://testimonial-saas-three.vercel.app` (also `https://testimonial-saas-isfak1537.vercel.app`; only the first is
  `APP_ORIGIN`, so the second fails the Origin check on writes by design). Because the URL was unknown until the first
  deploy, `APP_ORIGIN` was set to a placeholder first and replaced, then the project was redeployed.
- **Deployment Protection.** The production alias answers without a Vercel login (`/api/v1/health` returned 200 to a plain
  `curl`); only the per-deployment URLs are protected. So the public Wall, the widget and `/mcp` are reachable.
- **Database.** Both migrations were applied once by hand to the direct string; the tables and CHECK constraints exist and
  the database started empty. The running API reaches it through the pooled string (`/api/v1/health` returned `db: up`).
- **Cold start.** The first request after a deploy returned `503 {"status":"degraded","db":"down"}`: the health ping has a
  2 second timeout and the new instance's first connection to the remote pooled database took longer. The next requests
  returned `ok` in about 0.45 s. Real queries use a 5 second connection timeout. A first probe after an idle period can
  therefore report `degraded`; this is a known limit, not tuned.
- **Verified on the live URL (no account created):** `Strict-Transport-Security: max-age=31536000`, CSP, `X-Frame-Options`,
  `nosniff`, the SPA at `/`, a 404 status for an unknown page, JSON 404 for an unknown API route and an unknown Wall slug,
  the widget script with `Access-Control-Allow-Origin: *`, `/mcp` without a token giving `401` with `WWW-Authenticate: Bearer`,
  and the Origin check (the real URL gives 401, another origin 403).

## Still open (not verified)

- `TRUST_PROXY_HOPS=1` and the per-IP limiters behind the proxy (two clients on different networks).
- The full flow on the live URL: sign-up, Space, form, Inbox, Wall, a real token, and Claude connecting to
  `https://testimonial-saas-three.vercel.app/mcp`. The AI tool that built this did not create accounts on the production
  site; the owner runs these.
