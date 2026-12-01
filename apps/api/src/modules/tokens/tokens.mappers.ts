import type { TokenDto, TokenScope, TokenStatus } from "@testimonial-saas/shared";

interface TokenRow {
  id: string;
  name: string;
  scope: TokenScope;
  lastFour: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
}

/** FR-TOK-03: revoked wins over expired. */
export function tokenStatus(
  row: Pick<TokenRow, "revokedAt" | "expiresAt">,
  now: Date,
): TokenStatus {
  if (row.revokedAt) return "revoked";
  return row.expiresAt.getTime() <= now.getTime() ? "expired" : "active";
}

/** Allowlist mapper: never `tokenHash`, `workspaceId` or `userId`, never a spread of the row. */
export function toToken(row: TokenRow, now: Date): TokenDto {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    lastFour: row.lastFour,
    status: tokenStatus(row, now),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}
