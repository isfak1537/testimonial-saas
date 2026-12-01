import type { AuthInfo } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { VerifiedToken } from "../tokens/tokens.service.js";

/** What a tool handler knows about its caller: verified by the token guard, never from a tool argument. */
export interface McpPrincipal extends VerifiedToken {
  requestId: string;
}

const extraSchema = z.object({
  workspaceId: z.uuid(),
  userId: z.uuid(),
  requestId: z.string(),
});

/**
 * FR-MCP-02. The SDK passes `AuthInfo` through untouched, so the raw token is never put in it
 * (`token` is empty) and the tenant travels in `extra`.
 */
export function toAuthInfo(p: McpPrincipal): AuthInfo {
  return {
    token: "",
    clientId: p.tokenId,
    scopes: [p.scope],
    extra: { workspaceId: p.tenant.workspaceId, userId: p.tenant.userId, requestId: p.requestId },
  };
}

/** Fails closed: anything missing or malformed is no principal, so the factory builds no server. */
export function principalFrom(authInfo: AuthInfo | undefined): McpPrincipal | null {
  if (!authInfo) return null;
  const scope = authInfo.scopes[0];
  const extra = extraSchema.safeParse(authInfo.extra);
  if (!extra.success || !authInfo.clientId || (scope !== "READ" && scope !== "WRITE")) return null;
  return {
    tokenId: authInfo.clientId,
    scope,
    requestId: extra.data.requestId,
    tenant: { userId: extra.data.userId, workspaceId: extra.data.workspaceId, role: "OWNER" },
  };
}
