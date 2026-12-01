import { z } from "zod";

// SRS FR-TOK-01. Strict: workspaceId, userId, tokenHash, ... give 422 (FR-TEN-03).
export const TOKEN_SCOPES = ["READ", "WRITE"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const DEFAULT_TOKEN_EXPIRY_DAYS = 90;

export const createTokenBody = z.strictObject({
  name: z.string().trim().min(1).max(80),
  scope: z.enum(TOKEN_SCOPES).default("READ"),
  expiresInDays: z
    .number()
    .int("Must be a whole number")
    .min(1)
    .max(365)
    .default(DEFAULT_TOKEN_EXPIRY_DAYS),
});

export type CreateTokenBody = z.infer<typeof createTokenBody>;

export type TokenStatus = "active" | "expired" | "revoked";

/** FR-TOK-03. Never contains the token string or its hash. */
export interface TokenDto {
  id: string;
  name: string;
  scope: TokenScope;
  lastFour: string;
  status: TokenStatus;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

export interface TokenListResponse {
  items: TokenDto[];
}

/** FR-TOK-02: the only response that carries the token string. */
export interface CreatedTokenDto extends TokenDto {
  token: string;
}
