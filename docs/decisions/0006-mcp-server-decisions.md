# 0006 — Built-in MCP server (I12–I14)

| Field  | Value                                                                         |
| ------ | ----------------------------------------------------------------------------- |
| Status | Accepted by the owner, 1 Dec 2026                                             |
| Scope  | I12 API tokens, I13 read-only MCP endpoint, I14 write tools and review prompt |
| Source | Proposal "Testimonial SaaS with a Built-in MCP Server" (1 Dec 2026)           |

## Context

The owner wants an AI agent (for example Claude) to manage a workspace's testimonials through
the same rules as the dashboard. PRD §5.4 currently lists "AI features, public developer API,
webhooks" as WON'T. This ADR proposes the exception; it takes effect only when the owner
accepts it. On acceptance, PRD §5.4 gets one line: "Exception: owner-authorised MCP endpoint
(ADR 0006). Still WON'T: webhooks, public unauthenticated API, hosted AI model."

The server hosts no AI model. It returns structured data; the agent runs in the user's client.

## Decisions

1. **Same process, same services.** The MCP endpoint is a new module (`modules/mcp/`) in the
   existing Express app, mounted at `/mcp`. It calls the existing services
   (`testimonialsService`, `spacesService`) and adds no business rules. Transport is Streamable
   HTTP in stateless mode. SDK: the official `@modelcontextprotocol/sdk` (new dependency;
   the exact version is pinned in the I13 plan and needs owner approval). Check the current MCP
   spec and SDK docs before I13; this ADR does not copy them.
2. **Personal access tokens, no OAuth in v1.** There is no public deployment yet (README), so
   OAuth has nothing to redirect to. The owner creates a token in the dashboard settings; it is
   shown once and stored only as a hash (same approach as `Session.tokenHash`). OAuth is a later
   increment after deployment (I11).
3. **Token model.** New table `ApiToken`: `id`, `tokenHash` (unique), `userId`, `workspaceId`,
   `scope` (`READ` or `WRITE`), `name`, `createdAt`, `expiresAt`, `revokedAt?`, `lastUsedAt?`.
   Composite foreign key on (`workspaceId`, `userId`) to `WorkspaceMember`, so a token cannot
   outlive or exceed its membership. Tokens are `READ` by default; `WRITE` is chosen at creation.
   Default expiry 90 days (a judgment, not measured). A token string has a recognisable prefix
   so secret scanners can find it.
4. **Workspace comes from the token only.** The token guard builds the same `TenantContext`
   (`userId`, `workspaceId`, `role`) that `requireMember` builds, after re-reading the membership
   on every call. No tool accepts a `workspaceId` argument. Unknown, revoked, expired and
   wrong-scope tokens fail before any tool code runs. The tenant rules in ARCHITECTURE §3.2 apply
   unchanged: wrong tenant or missing row is 404.
5. **Exception to the "tenant router" rule.** CLAUDE.md requires tenant routes to mount on the
   shared `tenant` router. `/mcp` cannot (the workspace is not in the URL). The exception is
   limited to `/mcp` and its guard, which is the only place a tenant context is built from a token.
   `/mcp` is mounted outside `originCheck` (MCP clients send no `Origin`) and outside the cookie
   session. It must not accept the `sid` cookie, and the dashboard API must not accept API tokens.
   CLAUDE.md is updated in I13 to describe this.
6. **Tools (first cut).** Read: `list_testimonials`, `get_testimonial`, `get_feedback_digest`,
   `get_space`. Write (WRITE scope): `approve_testimonial`, `reject_testimonial`. Resource:
   `workspace://overview`. Prompt: `weekly-feedback-review`. Cut from the proposal for now:
   `search_testimonials` (no search exists; it is a COULD feature) and `get_wall_settings`
   (there is no wall config; the Wall is derived from the Space, so `get_space` returns the slug
   and embed snippet). There is no delete, no publish and no export tool.
7. **Approve is not publish.** A testimonial is public only when approved AND published AND
   consent not withdrawn AND not deleted AND Space not archived (CLAUDE.md). `approve_testimonial`
   therefore says in its description that it does not publish. Domain refusals
   (`409 INVALID_STATE`: consent withdrawn, archived Space) come back as a tool error with the
   same code, never as a silent success. Publishing stays a dashboard-only action in v1.
8. **Tools need a Space.** Testimonials belong to a Space inside the Workspace. `list_testimonials`
   takes an optional `spaceId` (all Spaces of the token's workspace when omitted), and
   `get_testimonial` / the write tools take `spaceId` and `testimonialId`. Workspace-wide
   queries are new repo functions that still take `workspaceId` and filter `deletedAt: null`.
9. **Output is an allowlist.** MCP has its own mappers (`mcp.mappers.ts`), like the public
   mappers. They never return `authorEmail`, consent hashes or internal fields. Testimonial text
   is returned inside a clearly named data field (`untrustedText`), and every list is paged and
   capped (page size ≤ 50, `content` ≤ 2000 characters as stored). There is no "owner turns on
   contact fields" switch in v1.
10. **Prompt injection stance.** Testimonial text is written by strangers and may address the
    agent. Defences: data-only output fields; write tools limited to reversible status changes;
    scope enforced on the server; `destructiveHint` / `readOnlyHint` annotations set so clients can
    ask the owner (hints only, never the enforcement). The `weekly-feedback-review` prompt tells the
    agent to treat testimonial text as data and to wait for the owner's go-ahead. This lowers the
    risk; it does not prove any agent is immune, and the docs say so.
11. **Audit.** Write tools write the existing `AuditLog` rows through the existing service, in
    the same transaction, with `metadata` extended to `{spaceId, from, to, via: "mcp", tokenId}`
    (no personal data, as FR-INB-10 requires). `actorUserId` is the token's user. Read calls
    write no `AuditLog` row; they are logged by pino as `{requestId, tokenId, tool, status}` only,
    never arguments or results, and `lastUsedAt` is updated at most once a minute.
12. **Rate limit.** One limiter for `/mcp`, keyed by token id (not IP), in memory like the
    others (SEC-07). Default `MCP_RATE_LIMIT_MAX` 60 per minute (a judgment, not measured). It
    runs before the token lookup does any heavy work and answers `429 RATE_LIMITED` with
    `Retry-After`. Failed-token attempts are limited per IP.
13. **No secrets in logs.** Tokens are never logged; the pino redaction list gains the
    `Authorization` header and any `token` field.

## Deferred (not in I12–I14)

- OAuth for hosted use; search tool; publish tool; a server-side approval queue; per-tool
  scopes; tokens bound to one Space; read-call audit rows visible in the UI.
- How the chosen host handles long-lived MCP HTTP connections: unverifiable until I11.
- Whether agents resist injected text beyond the written test cases.

## Consequences

- New SRS section (MCP), requirement IDs `FR-MCP-*` and `FR-TOK-*`, written in the I12 plan.
- New dependency (MCP SDK); `pnpm verify` gains MCP unit and integration tests.
- CLAUDE.md gets one line for the `/mcp` exception and the token rules.
- Isolation is the main risk. Every tool gets a cross-tenant test, and a token with the wrong
  scope gets a refusal test.

## Update (1 Dec 2026, I13 plan)

- **SDK line.** v2 of the official SDK is the stable line (`@modelcontextprotocol/server` 2.4.0 and
  `@modelcontextprotocol/node` 2.1.2, pinned); v1 only gets fixes for about six months after
  27 Jul 2026. Item 1 said "the official SDK"; this fixes the choice. `@modelcontextprotocol/express`
  is not used: the token guard and Origin check use the app's own error envelope.
- **`list_spaces` is added** (item 6): without it an agent cannot discover Space ids.
- **All visitor-typed text is untrusted** (item 9): `authorName`, `authorTitle` and `content` go inside
  `untrustedText`.
- **`get_space` returns `collectUrl` and `wallUrl`**, not the embed snippet; the snippet logic stays
  in the web app.
- **Origin.** The MCP spec says servers must validate `Origin`: a present `Origin` that is not
  `APP_ORIGIN` gets 403; a missing one is allowed.
- **Config (judgments, not measured):** `MCP_RATE_LIMIT_MAX` 60 per minute per token and
  `MCP_AUTH_FAIL_LIMIT_MAX` 20 failed token attempts per 15 minutes per IP (item 12).

## Update (1 Dec 2026, I14 plan)

- **Write tools are hidden from read tokens.** `approve_testimonial` and `reject_testimonial` are
  registered only for `WRITE` tokens, and each handler checks the scope again (item 4 and 10). A
  `READ` token sees five tools, a `WRITE` token seven.
- **`destructiveHint` is `false`** for both write tools: approve and reject are reversible status
  changes (item 6). `readOnlyHint` is `false`, `idempotentHint` is `true`. The hints are only for
  clients; the server-side scope check is the enforcement.
- **Audit metadata (item 11)** is `{spaceId, from, to, via: "mcp", tokenId}`.
- **Withdrawn-consent text is withheld in every tool** (owner decision, 1 Dec 2026): `untrustedText`
  is `null` and `textWithheld` is `true`. This tightens item 9 and FR-MCP-09 (the digest already left
  those rows out).
- **README** gets a "Connect an AI agent (MCP)" section and known limitations.
