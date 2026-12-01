import { SLUG_PATTERN, type CreateSpaceBody, type UpdateSpaceBody } from "@testimonial-saas/shared";
import type { Db } from "../../db/types.js";
import { afterCursor } from "../../http/pagination.js";

// Every function takes `workspaceId` and uses it in every `where` (FR-TEN-04).

export function listSpaces(
  db: Db,
  workspaceId: string,
  opts: { limit: number; cursor?: string; includeArchived: boolean },
) {
  return db.space.findMany({
    where: {
      workspaceId,
      ...(opts.includeArchived ? {} : { archivedAt: null }),
      ...afterCursor(opts.cursor),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
  });
}

/** FR-MCP-10: how many Spaces are active and archived in this workspace. */
export async function countSpaces(db: Db, workspaceId: string) {
  const [active, archived] = await Promise.all([
    db.space.count({ where: { workspaceId, archivedAt: null } }),
    db.space.count({ where: { workspaceId, archivedAt: { not: null } } }),
  ]);
  return { active, archived };
}

export function findSpace(db: Db, workspaceId: string, id: string) {
  return db.space.findFirst({ where: { id, workspaceId } });
}

export function createSpace(db: Db, workspaceId: string, data: CreateSpaceBody) {
  return db.space.create({ data: { ...data, workspaceId } });
}

/** Returns how many rows changed: 0 when missing, in another workspace, or archived. */
export async function updateActiveSpace(
  db: Db,
  workspaceId: string,
  id: string,
  data: UpdateSpaceBody,
): Promise<number> {
  const { count } = await db.space.updateMany({
    where: { id, workspaceId, archivedAt: null },
    data,
  });
  return count;
}

/** Sets `archivedAt` once; an already archived Space keeps its first timestamp. */
export async function archiveActiveSpace(
  db: Db,
  workspaceId: string,
  id: string,
  at: Date,
): Promise<number> {
  const { count } = await db.space.updateMany({
    where: { id, workspaceId, archivedAt: null },
    data: { archivedAt: at },
  });
  return count;
}

/**
 * The one lookup that is not tenant-scoped: public visitors only know the global slug (FR-COL-01).
 * Archived Spaces are invisible. Returns the fields the public flow needs, nothing else.
 */
export function findActiveSpaceBySlug(db: Db, slug: string) {
  // Anything that cannot be a slug is a 404 without a query (a NUL byte would be a Postgres error).
  if (!SLUG_PATTERN.test(slug)) return Promise.resolve(null);
  return db.space.findFirst({
    where: { slug, archivedAt: null },
    select: {
      id: true,
      workspaceId: true,
      name: true,
      headline: true,
      message: true,
      prompts: true,
    },
  });
}
