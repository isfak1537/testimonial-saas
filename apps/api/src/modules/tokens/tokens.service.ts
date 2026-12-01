import type {
  CreatedTokenDto,
  CreateTokenBody,
  TokenDto,
  TokenListResponse,
} from "@testimonial-saas/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { AppError, notFound } from "../../http/errors.js";
import type { TenantContext } from "../../http/member-context.js";
import { writeTokenAudit } from "../audit/audit.repo.js";
import { hashApiToken, lastFour, newApiToken } from "./token-string.js";
import { toToken } from "./tokens.mappers.js";
import * as repo from "./tokens.repo.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export function createTokensService(prisma: PrismaClient, clock: () => Date = () => new Date()) {
  return {
    /** FR-TOK-03. */
    async list(workspaceId: string): Promise<TokenListResponse> {
      const now = clock();
      const rows = await repo.listTokens(prisma, workspaceId);
      return { items: rows.map((row) => toToken(row, now)) };
    },

    /** FR-TOK-01, 02, 06. The token string leaves this function once, in the return value. */
    async create(tenant: TenantContext, input: CreateTokenBody): Promise<CreatedTokenDto> {
      const now = clock();
      const token = newApiToken();
      const expiresAt = new Date(now.getTime() + input.expiresInDays * DAY_MS);
      return prisma.$transaction(async (tx) => {
        // Serialise creations per workspace, so concurrent requests cannot pass the cap together.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenant.workspaceId}))`;
        if (
          (await repo.countUnrevokedTokens(tx, tenant.workspaceId)) >= repo.MAX_UNREVOKED_TOKENS
        ) {
          throw new AppError(
            409,
            "INVALID_STATE",
            `A workspace can have at most ${repo.MAX_UNREVOKED_TOKENS} tokens that are not revoked. Revoke one first.`,
          );
        }
        const row = await repo.createToken(tx, {
          workspaceId: tenant.workspaceId,
          userId: tenant.userId,
          tokenHash: hashApiToken(token),
          lastFour: lastFour(token),
          name: input.name,
          scope: input.scope,
          expiresAt,
        });
        await writeTokenAudit(tx, tenant, {
          action: "api_token.create",
          targetId: row.id,
          metadata: { scope: row.scope, expiresAt: row.expiresAt.toISOString() },
        });
        return { ...toToken(row, now), token };
      });
    },

    /** FR-TOK-04, 06. Repeating a revoke is a 200 that changes and records nothing. */
    async revoke(tenant: TenantContext, id: string): Promise<TokenDto> {
      const now = clock();
      return prisma.$transaction(async (tx) => {
        const count = await repo.revokeToken(tx, tenant.workspaceId, id, now);
        if (count > 0) {
          await writeTokenAudit(tx, tenant, {
            action: "api_token.revoke",
            targetId: id,
            metadata: {},
          });
        }
        const row = await repo.findToken(tx, tenant.workspaceId, id);
        if (!row) throw notFound();
        return toToken(row, now);
      });
    },
  };
}

export type TokensService = ReturnType<typeof createTokensService>;
