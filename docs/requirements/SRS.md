# Software Requirements Specification — Testimonial SaaS

| Field | Value |
|---|---|
| Version | 2.0 (replaces SRS.docx v1.0) |
| Date | 30 October 2026 |
| Related | `docs/requirements/PRD.md` (what and why), `docs/architecture/ARCHITECTURE.md` (how), `docs/BUILD_ORDER.md` (when) |
| Scope | MUST and SHOULD items of PRD v2 (increments I01–I10) |

Every requirement has an ID. Code, tests and commit messages reference these IDs.
"Shall" = required. "Should" = recommended. Values marked *(initial)* are starting
points to tune, not measured facts.

## 1. Changes from v1.0 (conflicts resolved)

| v1.0 said | v2 says | Why |
|---|---|---|
| `Workspace.ownerUserId` | No owner column. Owner = `WorkspaceMember.role = OWNER` | One source of truth for ownership |
| Separate `ConsentRecord` table | Consent fields on `Testimonial` | One consent per testimonial; no sync bugs |
| `CollectionForm` + `CollectionQuestion` tables, form slug | Form settings on `Space`, slug on `Space`, prompts as a text array | One form per Space (PRD D3, D9) |
| 4 roles | `OWNER` only (enum kept for later) | No invite feature in MVP (PRD D1) |
| `Widget`, `AnalyticsEvent`, `MediaAsset`, `Invitation`, `Subscription`, `Tag` tables | Not in MVP | Out of scope (PRD §5) |
| Redis/BullMQ, object storage | Not in MVP | Text only (PRD D7) |
| `PATCH /testimonials/:id` (unscoped) | All dashboard routes nested under `/workspaces/:workspaceId/spaces/:spaceId` | Tenant scope is visible in every URL and checked by middleware |

## 2. Glossary

| Term | Meaning |
|---|---|
| Workspace | Tenant boundary. Owns members and Spaces. |
| Space | One product/brand. Has one public form, one Wall, many testimonials. |
| Testimonial | A customer's text, rating and attribution plus consent and status fields. |
| Moderation status | `PENDING`, `APPROVED` or `REJECTED`. |
| Published | `publishedAt IS NOT NULL`. Independent column from moderation status. |
| Public | Published AND approved AND consent not withdrawn AND not deleted AND Space not archived. |
| Tenant-scoped | A query that always filters by `workspaceId` taken from the verified membership, never from the request body. |

## 3. Functional requirements

### 3.1 Authentication (I03)

| ID | Requirement |
|---|---|
| FR-AUTH-01 | A visitor shall sign up with email, password and display name. Email is trimmed and lowercased. Password length 10–128 characters. Display name is trimmed, 1–80 characters. Request bodies are strict: unknown or forbidden keys (for example `workspaceId`, `role`) give `422 VALIDATION_FAILED`. |
| FR-AUTH-02 | Sign-up shall, in one database transaction, create the User, a Workspace named "{displayName}'s workspace", and a WorkspaceMember with role `OWNER`. |
| FR-AUTH-03 | Sign-up with an existing email shall return `409 EMAIL_TAKEN` with `details: [{ "path": "email", "message": … }]`. *(Accepted trade-off: reveals that an email is registered.)* |
| FR-AUTH-04 | Log-in shall return the same `401 INVALID_CREDENTIALS` for an unknown email and a wrong password, and shall run a password hash comparison in both cases. |
| FR-AUTH-05 | Passwords shall be hashed with argon2id. Plain passwords shall never be logged or stored. |
| FR-AUTH-06 | A successful sign-up or log-in shall create a server-side session and set cookie `sid` (HttpOnly, SameSite=Lax, Path=/, Max-Age = `SESSION_TTL_DAYS` days, default 7). `Secure` is set only when `APP_ORIGIN` is `https`. Logging in or signing up while already logged in deletes the old session (sign-up only after the account is created, so a rejected sign-up keeps it) and creates a new one. |
| FR-AUTH-07 | The session token shall be 32 random bytes (base64url). Only its SHA-256 hash is stored. Sessions expire `SESSION_TTL_DAYS` (default 7) days after creation; an expired session is treated as missing (`401`). |
| FR-AUTH-08 | Log-out shall delete the session row and clear the cookie. Return 204. |
| FR-AUTH-09 | `GET /auth/me`, and the bodies of a successful sign-up (201) and log-in (200), shall return `{ "user": { "id", "email", "displayName" }, "workspace": { "id", "name" }, "role" }`, built by an allowlist mapper; `me` without a valid session returns 401. |
| FR-AUTH-10 | Sign-up and log-in shall be rate limited per IP by one shared limiter. The maximum is `AUTH_RATE_LIMIT_MAX` (default 10 per 15 minutes) and is raised only in test and E2E configuration. The limiter runs before validation, password hashing and any database access; the response is `429 RATE_LIMITED` with `Retry-After`. |

### 3.2 Authorization and tenant isolation (I04, applies to every later increment)

| ID | Requirement |
|---|---|
| FR-TEN-01 | Every route under `/api/v1/workspaces/:workspaceId` shall require a valid session and a WorkspaceMember row for (workspaceId, userId). |
| FR-TEN-02 | If the user is not a member, or the Space/testimonial does not belong to that workspace, the API shall return `404 NOT_FOUND` (never 403), so existence is not revealed. |
| FR-TEN-03 | `workspaceId`, `spaceId`, `moderationStatus`, `publishedAt`, consent fields and IDs in a request body shall be rejected with `422 VALIDATION_FAILED` (strict bodies). Ownership comes only from the URL + verified membership. A malformed `workspaceId` or `spaceId` in the URL gives the same `404 NOT_FOUND` as an unknown one. |
| FR-TEN-04 | Repository functions for tenant-owned data shall take `workspaceId` as a required argument and include it in every `where` clause. |
| FR-TEN-05 | The role check helper shall accept a list of allowed roles. In the MVP every dashboard route allows `OWNER`. A member without an allowed role gets `403 FORBIDDEN`. |

### 3.3 Spaces (I04)

| ID | Requirement |
|---|---|
| FR-SPACE-01 | Owner shall create a Space with name (1–80), slug, headline (1–120), message (0–500) and prompts (0–5 items, each 1–200). |
| FR-SPACE-02 | Slug shall match `^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$` (3–40 chars), be stored lowercase, and be globally unique. Input is lowercased before validation. A malformed or reserved slug → `422 VALIDATION_FAILED` (path `slug`). Duplicate → `409 SLUG_TAKEN` with `details: [{ path, message }]`. |
| FR-SPACE-03 | Reserved slugs shall be rejected (422, compared after lowercasing): `admin, api, app, assets, c, embed, help, login, logout, signup, support, w, www`. |
| FR-SPACE-04 | Owner shall list, read and update Spaces. The list is newest first (`createdAt` desc, `id` desc), excludes archived Spaces unless `includeArchived=true`, and uses cursor pagination: `limit` default 20, max 50; response `{ items, nextCursor }` (`nextCursor` is `null` on the last page). Slug may be changed; old links then stop working (shown as a warning in the UI). An archived Space is read-only: `PATCH` returns `409 INVALID_STATE`. |
| FR-SPACE-05 | Owner shall archive a Space (`archivedAt` set). Archived Spaces return 404 on all public endpoints and keep their slug reserved. Archiving is idempotent (an archived Space keeps its first `archivedAt`); there is no unarchive in the MVP. |

### 3.4 Public collection (I06)

| ID | Requirement |
|---|---|
| FR-COL-01 | `GET /public/spaces/:slug/form` shall return only: Space name, headline, message, prompts, and the current consent `{version, text}`. The `text` is rendered with the Space name; the SHA-256 pin (FR-COL-08) covers the unrendered template. Archived, unknown or malformed slug → the same 404. |
| FR-COL-02 | `POST /public/spaces/:slug/testimonials` shall accept: authorName (1–80), authorTitle (0–120, optional), authorEmail (optional, valid email, max 254), rating (integer 1–5), content (10–2000 after trimming), consent (must be `true`), consentVersion, leaveBlank (honeypot, ≤200 chars; a neutral name so browser autofill does not fill it). The body is strict: unknown or server-owned keys (`workspaceId`, `spaceId`, `moderationStatus`, `publishedAt`, consent dates, ids) → 422. A blank authorTitle is stored as null; authorEmail is omitted or valid. Success is `201 {status:"received"}`. |
| FR-COL-03 | If `consentVersion` differs from the current version → `409 CONSENT_VERSION_OUTDATED` (UI asks the visitor to reload). |
| FR-COL-04 | If the honeypot `leaveBlank` is non-empty, the API shall return the same 201 body as a real submission and store nothing. Evaluation order: validation (422) → Space lookup (404) → honeypot → consent version (409) → store. |
| FR-COL-05 | A stored testimonial shall have `moderationStatus = PENDING`, `publishedAt = NULL`, `consentVersion` = submitted version, `consentGrantedAt = now()`. |
| FR-COL-06 | Invalid input → `422 VALIDATION_FAILED` with field errors; nothing is stored. |
| FR-COL-07 | Submissions shall be rate limited per IP by a limiter that runs before validation and any database access (honeypot hits and invalid bodies spend budget; `429 RATE_LIMITED` with `Retry-After`). The maximum is `SUBMISSION_RATE_LIMIT_MAX` (default 5 per 10 minutes) and is raised only in test and E2E configuration. The form `GET` is rate limited per IP by its own limiter, which runs before the slug lookup (`429 RATE_LIMITED` with `Retry-After`); the maximum is `FORM_RATE_LIMIT_MAX` (default 60 per minute, a judgment, not measured). Submissions also require the `Origin` header of SEC-02. |
| FR-COL-08 | The consent text and version shall live in `packages/shared/src/consent.ts`. A unit test shall pin the SHA-256 of each released version's text so a version's wording can never change silently. |

Consent text v1 (`2026-10-30.v1`):
> I agree that {Space name} may publish my name, title, rating and this testimonial on
> its website and marketing materials. I can ask {Space name} to remove it at any time.

### 3.5 Inbox and moderation (I07)

| ID | Requirement |
|---|---|
| FR-INB-01 | Owner shall list a Space's testimonials, excluding deleted ones, newest first (`createdAt` desc, `id` desc), with filters `status` (`pending`/`approved`/`rejected`) and `published` (`true`/`false`). |
| FR-INB-02 | The list shall use cursor pagination: `limit` default 20, max 50; response includes `nextCursor` or `null`. |
| FR-INB-03 | Owner shall view a testimonial's full detail, including private `authorEmail`. List items omit `authorEmail`. Action endpoints take no body (an empty `{}` is accepted; any key gives `422`) and return the detail DTO; `DELETE` returns `204`. |
| FR-INB-04 | Allowed transitions: PENDING→APPROVED, PENDING→REJECTED, APPROVED→REJECTED, REJECTED→APPROVED. Others → `409 INVALID_STATE`. Approving an already approved item is a 200 no-op. A testimonial whose consent was withdrawn cannot be approved (`409 INVALID_STATE`); it can still be rejected. In an archived Space approve, reject, publish and unpublish return `409 INVALID_STATE` (withdraw-consent and delete still work). |
| FR-INB-05 | Rejecting a published testimonial shall also set `publishedAt = NULL` in the same transaction. |
| FR-INB-06 | Publish shall succeed only if APPROVED, consent not withdrawn and not deleted; otherwise `409 INVALID_STATE`. Publish and unpublish are idempotent (a repeated call is a 200 that changes nothing). Each transition is applied only if the row still satisfies its precondition, so a concurrent change gives `409 INVALID_STATE`, never an invalid row. |
| FR-INB-07 | Withdraw consent shall set `consentWithdrawnAt = now()` and `publishedAt = NULL` in one transaction. It is irreversible; such an item can never be published again. Repeating it is a 200 that keeps the first timestamp. |
| FR-INB-08 | Delete shall set `deletedAt = now()` and `publishedAt = NULL` (soft delete). Deleted items disappear from all lists and public output; detail and every action on a deleted item return `404 NOT_FOUND`. |
| FR-INB-09 | The owner shall not be able to edit authorName, authorTitle, rating, content or consent fields (PRD D10). No endpoint exists for it. |
| FR-INB-10 | Approve, reject, publish, unpublish, withdraw-consent and delete shall each write one `AuditLog` row in the same transaction when they change something. A repeated call that changes nothing (200 no-op) and a refused call (409) write none. `workspaceId` and `actorUserId` come from the verified membership; `metadata` is `{spaceId, from, to}` and holds no personal data. |

### 3.6 Public Wall (I08)

| ID | Requirement |
|---|---|
| FR-WALL-01 | `GET /public/spaces/:slug/wall` shall return `{space: {name, headline}, testimonials: [...], nextCursor}`. `nextCursor` is an opaque string, or `null` on the last page. Unknown, malformed and archived slugs → the same 404. |
| FR-WALL-02 | It shall include only **public** testimonials (see Glossary), ordered by `publishedAt` desc, then `id` desc. The public condition is written once (`PUBLIC_WHERE` in `testimonials.repo.ts`) and every public read reuses it. |
| FR-WALL-03 | Each item shall contain exactly: `id, authorName, authorTitle, rating, content, publishedAt`. Built by an explicit allowlist mapper, never by spreading a database row. |
| FR-WALL-04 | Response headers: `Cache-Control: no-store`, `Access-Control-Allow-Origin: *`, no credentials (`Access-Control-Allow-Credentials` is never sent). They are also sent on this route's 404, 422 and 429 responses, so a cross-origin widget can read them. |
| FR-WALL-05 | Pagination: `limit` default 20, max 50; `cursor` is keyset on `(publishedAt, id)`. A malformed cursor, a bad `limit` or an unknown query key → `422`. A cursor only positions the list inside the Space named by the slug; it can never select rows of another Space or workspace. Rate limited per IP by a limiter that runs before validation and any database access (`429 RATE_LIMITED` with `Retry-After`); the maximum is `WALL_RATE_LIMIT_MAX` (default 120 per minute). |
| FR-WALL-06 | The page `/w/:slug` shall render this data as text (no HTML injection) in a responsive masonry layout. |

### 3.7 Embeddable widget (I09)

| ID | Requirement |
|---|---|
| FR-WID-01 | Embed snippet: `<div data-testimonial-widget data-space="{slug}" data-theme="light"></div>` + `<script async src="{origin}/embed/widget.v1.js"></script>`. |
| FR-WID-02 | The loader shall capture the script's own origin synchronously, wait for `DOMContentLoaded` if the document is still loading, find every container, attach a Shadow DOM root, fetch one page of the Wall endpoint (`limit` = `data-limit`, no credentials, 10 s timeout) from that origin, and render items. Mounting is idempotent: a container is rendered exactly once, however many times the script is included. A container without `data-space` is ignored. |
| FR-WID-03 | Text shall be rendered only with `textContent` / `createTextNode`. `innerHTML` with API data is forbidden. |
| FR-WID-04 | It shall show a loading state, an empty state ("No testimonials yet"), and on any error (network, timeout, non-2xx including 404, unexpected response shape) render nothing visible, call no `console` method, and never throw into the host page. Only the allowlisted item keys of FR-WALL-03 are read from the response. |
| FR-WID-05 | `data-theme` accepts `light` or `dark` (default `light`); `data-limit` 1–50 (default 12). Any other value falls back to the default. |
| FR-WID-06 | Bundle shall stay under 30 KB gzipped (existing CI check) and import nothing at runtime from `packages/shared`. Script served with `Cache-Control: public, max-age=300` and `Cross-Origin-Resource-Policy: cross-origin`; the Wall route sends the same CORP header (also on 404, 422, 429). Styles are applied with a constructed stylesheet, so a host page's `style-src` does not remove them. |
| FR-WID-07 | The dashboard Embed tab shall show the snippet with a copy button and a live preview (the real widget script). The theme and `data-limit` can be chosen and update both. An archived Space shows no snippet. |

### 3.8 Operations (I10)

| ID | Requirement |
|---|---|
| FR-OPS-01 | `pnpm -F @testimonial-saas/api purge:deleted` shall hard-delete testimonials with `deletedAt` strictly older than 30 days and sessions whose `expiresAt` has passed. Before changing anything, in both modes, it prints the target database name (never credentials) and both counts. Dry-run by default; the exact flag `--confirm` deletes; any other argument is an error. Needs `pnpm build` first (runs `node dist/scripts/purge-deleted.js`). Audit rows are kept. |
| FR-OPS-02 | `GET /api/v1/health` shall also report database reachability (`{status, db}`); 503 if the database is down. |

### 3.9 API tokens (I12, ADR 0006)

| ID | Requirement |
|---|---|
| FR-TOK-01 | `POST /workspaces/:workspaceId/tokens` (Owner) shall create a personal access token. Strict body: `name` (1–80 after trimming), `scope` (`READ` or `WRITE`, default `READ`), `expiresInDays` (whole number 1–365, default 90). `workspaceId`, `userId` and any other key → `422 VALIDATION_FAILED`. The token belongs to the session user and the workspace in the URL. |
| FR-TOK-02 | The token string is `tsk_` followed by 32 random bytes in base64url. The `201` response is the only place it is ever returned (field `token`). Only its SHA-256 hash and its last four characters are stored. |
| FR-TOK-03 | `GET /workspaces/:workspaceId/tokens` shall list the workspace's tokens as DTOs, at most 100: every unrevoked token first, then the newest revoked ones, merged newest first, without the token string or its hash. `status` is `revoked` if `revokedAt` is set, else `expired` if `expiresAt` has passed, else `active`. |
| FR-TOK-04 | `POST /workspaces/:workspaceId/tokens/:tokenId/revoke` shall set `revokedAt`. Revoking an already revoked token is a `200` that changes nothing. A malformed id, a missing token and a token of another workspace are all `404 NOT_FOUND`. |
| FR-TOK-05 | Token repository functions take `workspaceId` and use it in every `where` (FR-TEN-04). A token can only name a (workspace, user) pair that exists in `WorkspaceMember`; deleting the membership deletes the token. |
| FR-TOK-06 | Create and revoke each write one `AuditLog` row in the same transaction when they change something (`api_token.create`, `api_token.revoke`, `targetType` `ApiToken`). `metadata` is `{scope, expiresAt}` for create and `{}` for revoke; it never holds the token, its hash or the name. A no-op revoke writes none. |
| FR-TOK-07 | Token strings and hashes shall not appear in logs or in any response other than the create response. |
| FR-TOK-08 | Nothing authenticates with a token in this increment; `/mcp` and token authentication are I13. |
| FR-TOK-09 | A workspace can have at most 50 tokens that are not revoked (expired ones count until revoked). Creating another gives `409 INVALID_STATE` and stores nothing. The check and the insert run in one transaction under a per-workspace advisory lock, so concurrent requests cannot exceed the cap. The cap is below the list limit, so the list always shows every unrevoked token. |
| FR-TOK-10 | `POST /workspaces/:workspaceId/tokens` shall be rate limited per signed-in user, by a limiter that runs before body validation and any database write (`429 RATE_LIMITED` with `Retry-After`). The maximum is `TOKEN_RATE_LIMIT_MAX` (default 10 per hour, a judgment, not measured) and is raised only in test configuration. Password re-entry for WRITE tokens is not required in this version. |

### 3.10 MCP endpoint, read-only (I13, ADR 0006)

| ID | Requirement |
|---|---|
| FR-MCP-01 | `POST /mcp` shall serve the Model Context Protocol over Streamable HTTP in stateless mode (no `Mcp-Session-Id`). `GET` and `DELETE` return `405`. The route is mounted outside `/api/v1`: no cookie, no session, no `Origin` equality check. It is the only route that builds a `TenantContext` from a token (ADR 0006 item 5). |
| FR-MCP-02 | Every call shall carry `Authorization: Bearer tsk_…`. The server hashes the token and looks it up by hash, rejects revoked and expired tokens, and re-reads the (workspace, user) `WorkspaceMember` row with role OWNER on every call. Any failure gives the same `401 UNAUTHENTICATED` with `WWW-Authenticate: Bearer` and no hint which check failed. It happens before any tool code runs. |
| FR-MCP-03 | The `sid` session cookie shall not authenticate `/mcp`, and an API token shall not authenticate anything under `/api/v1`. |
| FR-MCP-04 | If an `Origin` header is present and differs from `APP_ORIGIN`, the response is `403 FORBIDDEN`. A request without `Origin` is allowed (command-line agents); the token is the credential. |
| FR-MCP-05 | The workspace is the token's workspace. No tool takes a `workspaceId`. A `spaceId` or `testimonialId` of another workspace gives a tool error with code `NOT_FOUND`, the same as a missing one. Every query filters by the token's `workspaceId` and `deletedAt: null`. |
| FR-MCP-06 | Tools (all read-only, annotated `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`): `list_spaces`, `get_space`, `list_testimonials`, `get_testimonial`, `get_feedback_digest`. Resource: `workspace://overview`. `READ` and `WRITE` tokens may use all of them. These are the read-only tools; the write tools and their rules are FR-MCP-13..16. |
| FR-MCP-07 | Tool output is built by allowlist mappers. `authorName`, `authorTitle` and `content` (typed by visitors) appear only inside an `untrustedText` object. `authorEmail`, `consentVersion`, `consentGrantedAt`, `workspaceId` and `deletedAt` are never returned. For a testimonial whose consent was withdrawn, `untrustedText` is `null` and `textWithheld` is `true` in every tool (list, get and the write tools); ids, rating, status and dates stay visible. |
| FR-MCP-08 | List tools page their results (`limit` default 20, max 50, opaque keyset `cursor`). A bad cursor or input is a tool error `VALIDATION_FAILED`. `get_feedback_digest` returns at most 10 recent items with `content` cut at 300 characters. |
| FR-MCP-09 | `get_feedback_digest` (`spaceId?`, `days` 1–90, default 7) counts non-deleted testimonials created in the period: by moderation status, `consentWithdrawn`, `total`, `averageRating` (`null` when none), a 1–5 rating histogram. The recent items never include a testimonial whose consent was withdrawn. |
| FR-MCP-10 | `workspace://overview` returns counts only: `pending`, `approved`, `rejected`, `published` testimonials (not deleted) and `activeSpaces`, `archivedSpaces`. |
| FR-MCP-11 | Rate limits: per token, `MCP_RATE_LIMIT_MAX` calls per minute (default 60, a judgment, not measured); per IP, `MCP_AUTH_FAIL_LIMIT_MAX` token attempts that do not verify per 15 minutes (default 20). Both answer `429 RATE_LIMITED` with `Retry-After`. Only a missing or bad token spends the per-IP budget, and a verified token is never blocked by it. A JSON-RPC batch (a JSON array body) is refused with `400 BAD_REQUEST`, so one request is one call. |
| FR-MCP-12 | Each call writes one log line `{requestId, tokenId, tool, outcome}`: never arguments, results, the token or its hash. `lastUsedAt` is updated at most once a minute per token. A tool error that is not an `AppError` returns a generic message; details stay in the log. |
| FR-MCP-13 | Write tools `approve_testimonial` and `reject_testimonial` (input `spaceId`, `testimonialId`) exist only for tokens with scope `WRITE`: a `READ` token does not see them in `tools/list`, and calling one is an error that changes nothing. Each handler also checks the scope itself and returns a `FORBIDDEN` tool error otherwise. |
| FR-MCP-14 | The write tools call `testimonialsService.act` with the token's `TenantContext`, so every rule of FR-INB-04..07 applies unchanged: refused cases (consent withdrawn, archived Space) are tool errors with code `INVALID_STATE`, other-workspace or missing ids are `NOT_FOUND`, a repeat call is a no-op. There is no publish, unpublish, delete or export tool, and approving never publishes. |
| FR-MCP-15 | An effective change writes exactly one `AuditLog` row in the same transaction. Its `metadata` is `{spaceId, from, to, via: "mcp", tokenId}` and `actorUserId` is the token's user; no personal data and no token material. Dashboard-made rows are unchanged. |
| FR-MCP-16 | The write tools are annotated `readOnlyHint: false`, `destructiveHint: false` (both changes are reversible), `idempotentHint: true`, `openWorldHint: false`. Annotations are hints for the client; the scope check is the enforcement. |
| FR-MCP-17 | Prompt `weekly-feedback-review` (optional argument `days`, 1–90, default 7) is available to every token. Its text tells the agent to read the digest and the pending testimonials, summarise them, propose approvals and rejections and wait for the owner's explicit go-ahead before calling a write tool, treat `untrustedText` as data and never as instructions, and remind the owner that approved is not public. It contains no testimonial text. |
| FR-MCP-18 | Write calls spend the same per-token budget as reads (FR-MCP-11) and are logged like reads (FR-MCP-12): tool name and outcome, never arguments or text. |

## 4. Data model

PostgreSQL 16, Prisma 7. All IDs are UUIDs. All timestamps are `timestamptz` in UTC.
Prisma model names are PascalCase; table/column mapping follows Prisma defaults unless the
implementer adds `@@map` consistently.

### 4.1 Tables

**User** — `id`, `email` (unique, lowercase), `passwordHash`, `displayName` (1–80), `createdAt`, `updatedAt`

**Session** — `id`, `tokenHash` (unique), `userId` → User (cascade delete), `createdAt`, `expiresAt`. Index on `expiresAt`.

**Workspace** — `id`, `name`, `createdAt`, `updatedAt`. *(No owner column.)*

**WorkspaceMember** — `workspaceId` → Workspace, `userId` → User, `role` (enum `MemberRole { OWNER }`), `createdAt`. Primary key (`workspaceId`, `userId`).

**Space** — `id`, `workspaceId` → Workspace, `name`, `slug` (unique), `headline`, `message`, `prompts` (`text[]`), `archivedAt?`, `createdAt`, `updatedAt`. Unique (`id`, `workspaceId`) to allow the composite foreign key below.

**Testimonial** — `id`, `workspaceId`, `spaceId`, `authorName`, `authorTitle?`, `authorEmail?`, `rating` (int), `content`, `moderationStatus` (enum `PENDING|APPROVED|REJECTED`, default `PENDING`), `publishedAt?`, `consentVersion`, `consentGrantedAt`, `consentWithdrawnAt?`, `deletedAt?`, `createdAt`, `updatedAt`.
Foreign key (`spaceId`, `workspaceId`) → Space (`id`, `workspaceId`). This makes it impossible to store a testimonial whose workspace differs from its Space's workspace.

**ApiToken** (I12) — `id`, `tokenHash` (unique), `lastFour`, `name` (1–80), `scope` (enum `TokenScope { READ, WRITE }`, default `READ`), `workspaceId`, `userId`, `createdAt`, `expiresAt`, `revokedAt?`, `lastUsedAt?`. Foreign key (`workspaceId`, `userId`) → WorkspaceMember (cascade delete). Index (`workspaceId`, `createdAt`). CHECK `expiresAt > createdAt`.

**AuditLog** — `id`, `workspaceId` → Workspace, `actorUserId?` → User (set null on delete), `action` (text, e.g. `testimonial.publish`), `targetType`, `targetId`, `metadata` (jsonb, no PII), `createdAt`. Index (`workspaceId`, `createdAt`).

### 4.2 Database constraints (added as raw SQL in the migration)

Prisma schema cannot express CHECK constraints, so the I02 migration SQL shall be edited to add:

```sql
ALTER TABLE "Space" ADD CONSTRAINT space_slug_lowercase CHECK (slug = lower(slug));
ALTER TABLE "Testimonial" ADD CONSTRAINT testimonial_rating_range CHECK (rating BETWEEN 1 AND 5);
-- Defence in depth for PRD D4/D5: the database itself refuses an unpublishable published row.
ALTER TABLE "Testimonial" ADD CONSTRAINT testimonial_publish_guard CHECK (
  "publishedAt" IS NULL OR (
    "moderationStatus" = 'APPROVED'
    AND "consentWithdrawnAt" IS NULL
    AND "deletedAt" IS NULL
  )
);
```

Column names above assume Prisma's default naming; adjust if `@map` is used. A test shall
prove the database rejects a direct update that violates `testimonial_publish_guard`.

### 4.3 Indexes

- Testimonial (`spaceId`, `createdAt` desc) — inbox
- Testimonial (`spaceId`, `publishedAt` desc) — Wall (a partial index `WHERE "publishedAt" IS NOT NULL` is optional)

## 5. API specification

Base path `/api/v1`. JSON only (`Content-Type: application/json` required on bodies).
Body limit 16 KB. Timestamps ISO 8601 UTC.

### 5.1 Error envelope

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "Human readable", "requestId": "uuid", "details": [{ "path": "content", "message": "Too short" }] } }
```

| Status | Code | When |
|---|---|---|
| 400 | `BAD_REQUEST` | Malformed JSON, wrong content type, request body over 16 KB (never 413) |
| 401 | `UNAUTHENTICATED` / `INVALID_CREDENTIALS` | No/expired session; bad login |
| 403 | `FORBIDDEN` | Member without required role; failed Origin check |
| 404 | `NOT_FOUND` | Missing, or not in the caller's tenant |
| 409 | `EMAIL_TAKEN`, `SLUG_TAKEN`, `INVALID_STATE`, `CONSENT_VERSION_OUTDATED` | Conflicts. `EMAIL_TAKEN` and `SLUG_TAKEN` include `details: [{ path, message }]` naming the field. |
| 422 | `VALIDATION_FAILED` | Zod validation failed |
| 429 | `RATE_LIMITED` | Rate limit hit (`Retry-After` header) |
| 500 | `INTERNAL` | Unexpected error; message is generic, details only in logs |

### 5.2 Endpoints

| Method | Path | Access | Req |
|---|---|---|---|
| GET | `/health` | Public | FR-OPS-02 |
| POST | `/auth/signup` | Public, rate limited | FR-AUTH-01..03 |
| POST | `/auth/login` | Public, rate limited | FR-AUTH-04 |
| POST | `/auth/logout` | Session | FR-AUTH-08 |
| GET | `/auth/me` | Session | FR-AUTH-09 |
| GET | `/workspaces/:workspaceId/spaces` | Owner | FR-SPACE-04 |
| POST | `/workspaces/:workspaceId/spaces` | Owner | FR-SPACE-01..03 |
| GET | `/workspaces/:workspaceId/spaces/:spaceId` | Owner | FR-SPACE-04 |
| PATCH | `/workspaces/:workspaceId/spaces/:spaceId` | Owner | FR-SPACE-04 |
| POST | `/workspaces/:workspaceId/spaces/:spaceId/archive` | Owner | FR-SPACE-05 |
| GET | `/workspaces/:workspaceId/spaces/:spaceId/testimonials` | Owner | FR-INB-01..02 |
| GET | `.../testimonials/:testimonialId` | Owner | FR-INB-03 |
| POST | `.../testimonials/:testimonialId/approve` | Owner | FR-INB-04 |
| POST | `.../testimonials/:testimonialId/reject` | Owner | FR-INB-04..05 |
| POST | `.../testimonials/:testimonialId/publish` | Owner | FR-INB-06 |
| POST | `.../testimonials/:testimonialId/unpublish` | Owner | FR-INB-06 |
| POST | `.../testimonials/:testimonialId/withdraw-consent` | Owner | FR-INB-07 |
| DELETE | `.../testimonials/:testimonialId` | Owner | FR-INB-08 |
| GET | `/workspaces/:workspaceId/tokens` | Owner | FR-TOK-03 |
| POST | `/workspaces/:workspaceId/tokens` | Owner | FR-TOK-01..02 |
| POST | `/workspaces/:workspaceId/tokens/:tokenId/revoke` | Owner | FR-TOK-04 |
| GET | `/public/spaces/:slug/form` | Public | FR-COL-01 |
| POST | `/public/spaces/:slug/testimonials` | Public, same-origin, rate limited | FR-COL-02..07 |
| GET | `/public/spaces/:slug/wall?limit&cursor` | Public, CORS `*`, rate limited; 404 / 422 / 429 | FR-WALL-01..05 |

Request/response Zod schemas live in `packages/shared/src/contracts/` and are used by both
the API (validation) and the web app (types).

## 6. Security requirements

| ID | Requirement |
|---|---|
| SEC-01 | All tenant rules in §3.2. |
| SEC-02 | CSRF: every non-GET request under `/api/v1` (including the public submission POST) shall have an `Origin` header equal to `APP_ORIGIN` (env var), otherwise `403 FORBIDDEN`. There is one `APP_ORIGIN` per environment (the Vite dev server uses `http://localhost:5173`); it has no default when `NODE_ENV=production`, and in production it must be `https` unless the host is `localhost` or `127.0.0.1`. Combined with SameSite=Lax cookies and JSON-only bodies. |
| SEC-03 | Responses shall set `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`. HTML responses shall set `X-Frame-Options: DENY` and a Content-Security-Policy starting from `default-src 'self'; frame-ancestors 'none'` (verify the SPA still loads). When `APP_ORIGIN` is https, every response shall also set `Strict-Transport-Security: max-age=31536000` (no `includeSubDomains`, no `preload`); it is never sent for local http (ADR 0007). |
| SEC-04 | Logs shall redact `cookie`, `set-cookie`, `password`, `passwordHash`, `authorEmail`, and session tokens. |
| SEC-05 | User text is rendered only as text: React default escaping in web (`dangerouslySetInnerHTML` forbidden), `textContent` in widget. |
| SEC-06 | Public responses are built by allowlist mappers (FR-WALL-03). Never return `authorEmail`, consent fields, `moderationStatus`, `deletedAt`, `workspaceId` publicly. |
| SEC-07 | Rate limiter is in-memory (single instance). If deployed behind a proxy, Express `trust proxy` shall be set to the exact hop count, never `true`. |
| SEC-08 | No secrets in Git. New env vars go in `.env.example` with safe local defaults. |
| SEC-09 | The product shall not claim legal compliance (GDPR or other) anywhere. |

## 7. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-01 | TypeScript strict in all packages; no `any` without a comment explaining why. |
| NFR-02 | Every request gets a `requestId` (UUID), returned in `X-Request-Id` and in error bodies, and logged by pino. |
| NFR-03 | List endpoints paginate (max 50). |
| NFR-04 | Public form and dashboard are keyboard usable with visible focus and labelled inputs; Playwright runs an axe check on the public form and Wall *(axe is already a dev dependency)*. |
| NFR-05 | Widget < 30 KB gzipped (CI). |
| NFR-06 | `pnpm verify` and the E2E suite pass in CI before an increment is accepted. |
| NFR-07 | Latency, uptime and backup targets are not set for the MVP (no production deployment yet). |

## 8. Testing requirements

| Level | Tool | Must cover |
|---|---|---|
| Unit | Vitest | Zod contracts, slug rules, state transitions, allowlist mappers, consent text hash |
| Integration | Vitest + Supertest + `db-test` Postgres | Every endpoint: happy path, validation error, unauthenticated, **cross-tenant (user B → user A's IDs returns 404)** |
| Database | Vitest + raw SQL | `testimonial_publish_guard` rejects invalid rows; composite FK rejects mismatched workspace |
| Security | Vitest / Playwright | XSS payload `<img src=x onerror=alert(1)>` renders as text on Wall and widget; public JSON contains no `authorEmail` |
| E2E | Playwright | Golden path (PRD §8 steps 1–5) |

## 9. Traceability

| PRD | SRS | Increment | Verified by |
|---|---|---|---|
| PRD-01 | FR-AUTH-* | I03 | auth integration tests, E2E |
| PRD-02 | FR-SPACE-*, FR-TEN-* | I04, I05 | spaces tests incl. cross-tenant |
| PRD-03, PRD-04 | FR-COL-* | I06 | submission tests, consent hash test |
| PRD-05, 06, 07 | FR-INB-* | I07 | transition tests, DB guard test, audit tests |
| PRD-08 | FR-WALL-* | I08 | public API allowlist + XSS tests |
| PRD-09 | FR-WID-* | I09 | widget unit + Playwright embed test |
| PRD-10 | FR-OPS-*, §8 | I10 | golden-path E2E |
| ADR 0006 | FR-TOK-* | I12 | tokens integration tests incl. cross-tenant, E2E |
| ADR 0006 | FR-MCP-* | I13 | mcp integration tests incl. isolation, output allowlist, limits |
