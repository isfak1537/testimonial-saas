import type { Db } from "../../db/types.js";
import type { TenantContext } from "../../http/member-context.js";

/** Ids and states only: nothing a visitor typed. */
export interface AuditMetadata {
  spaceId: string;
  from: string;
  to: string;
  /** FR-MCP-15: set when an agent made the change through `/mcp`; absent for the dashboard. */
  via?: "mcp";
  tokenId?: string;
}

export type AuditAction =
  | "testimonial.approve"
  | "testimonial.reject"
  | "testimonial.publish"
  | "testimonial.unpublish"
  | "testimonial.withdraw_consent"
  | "testimonial.delete";

/**
 * FR-INB-10. `workspaceId` and `actorUserId` come from the verified membership (`getTenant`),
 * never from a parameter a caller could fill from input. Pass the transaction client so the row
 * commits or rolls back with the change it records. `metadata` must carry no personal data.
 */
export function writeAudit(
  db: Db,
  actor: Pick<TenantContext, "workspaceId" | "userId">,
  entry: { action: AuditAction; targetId: string; metadata: AuditMetadata },
) {
  return db.auditLog.create({
    data: {
      workspaceId: actor.workspaceId,
      actorUserId: actor.userId,
      action: entry.action,
      targetType: "Testimonial",
      targetId: entry.targetId,
      metadata: { ...entry.metadata },
    },
    select: { id: true },
  });
}

/** FR-TOK-06: ids and settings only. Never the token, its hash or the owner-typed name. */
export type TokenAuditEntry =
  | { action: "api_token.create"; targetId: string; metadata: { scope: string; expiresAt: string } }
  | { action: "api_token.revoke"; targetId: string; metadata: Record<string, never> };

/** Same contract as `writeAudit`: pass the transaction client; the actor is the verified membership. */
export function writeTokenAudit(
  db: Db,
  actor: Pick<TenantContext, "workspaceId" | "userId">,
  entry: TokenAuditEntry,
) {
  return db.auditLog.create({
    data: {
      workspaceId: actor.workspaceId,
      actorUserId: actor.userId,
      action: entry.action,
      targetType: "ApiToken",
      targetId: entry.targetId,
      metadata: { ...entry.metadata },
    },
    select: { id: true },
  });
}
