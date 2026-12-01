import type { TokenScope } from "@testimonial-saas/shared";
import type { Db } from "../../db/types.js";

export const LIST_LIMIT = 100;
/** FR-TOK-09. Below LIST_LIMIT, so the list always shows every unrevoked token. */
export const MAX_UNREVOKED_TOKENS = 50;

const SELECT = {
  id: true,
  name: true,
  scope: true,
  lastFour: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
  lastUsedAt: true,
} as const;

/** FR-TOK-05: `workspaceId` is required and in every `where`. */
export function createToken(
  db: Db,
  data: {
    workspaceId: string;
    userId: string;
    tokenHash: string;
    lastFour: string;
    name: string;
    scope: TokenScope;
    expiresAt: Date;
  },
) {
  return db.apiToken.create({ data, select: SELECT });
}

/** FR-TOK-03: every unrevoked token first (capped, so none can be pushed out), then recent revoked ones. */
export async function listTokens(db: Db, workspaceId: string) {
  const unrevoked = await db.apiToken.findMany({
    where: { workspaceId, revokedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LIST_LIMIT,
    select: SELECT,
  });
  const revoked = await db.apiToken.findMany({
    where: { workspaceId, revokedAt: { not: null } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LIST_LIMIT - unrevoked.length,
    select: SELECT,
  });
  return [...unrevoked, ...revoked].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1),
  );
}

/** FR-TOK-09: tokens that are not revoked (expired ones count until revoked). */
export function countUnrevokedTokens(db: Db, workspaceId: string): Promise<number> {
  return db.apiToken.count({ where: { workspaceId, revokedAt: null } });
}

export function findToken(db: Db, workspaceId: string, id: string) {
  return db.apiToken.findFirst({ where: { id, workspaceId }, select: SELECT });
}

/** Only an unrevoked token changes; the count tells the service whether anything happened. */
export async function revokeToken(
  db: Db,
  workspaceId: string,
  id: string,
  now: Date,
): Promise<number> {
  const { count } = await db.apiToken.updateMany({
    where: { id, workspaceId, revokedAt: null },
    data: { revokedAt: now },
  });
  return count;
}

/**
 * FR-MCP-02. The one token lookup that cannot be workspace-scoped: the caller only knows the
 * secret, and the workspace comes from the row (like `findActiveSpaceBySlug`). Matches the unique hash.
 */
export function findTokenByHash(db: Db, tokenHash: string) {
  return db.apiToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      scope: true,
      workspaceId: true,
      userId: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
    },
  });
}

/** FR-MCP-12: at most one write a minute per token. Scoped by workspace like every other write. */
export async function touchLastUsed(
  db: Db,
  workspaceId: string,
  id: string,
  now: Date,
  minIntervalMs: number,
): Promise<void> {
  await db.apiToken.updateMany({
    where: {
      id,
      workspaceId,
      OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - minIntervalMs) } }],
    },
    data: { lastUsedAt: now },
  });
}
