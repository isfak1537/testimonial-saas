import { toNodeHandler } from "@modelcontextprotocol/node";
import { Router } from "express";
import { AppError, badRequest } from "../../http/errors.js";
import type { FindMembership } from "../../http/member-context.js";
import { jsonBody } from "../../http/json-body.js";
import { mcpAuthFailLimiter, mcpCallLimiter } from "../../http/rate-limits.js";
import type { TokensService } from "../tokens/tokens.service.js";
import {
  getMcpContext,
  identifyApiToken,
  isIdentified,
  mcpOriginGuard,
  requireApiToken,
} from "./mcp.auth.js";
import { toAuthInfo } from "./mcp.principal.js";
import { createMcpHttpHandler } from "./mcp.server.js";
import type { McpDeps } from "./mcp.tools.js";

export interface McpRouteOptions extends McpDeps {
  tokens: Pick<TokensService, "authenticate">;
  findMembership: FindMembership;
  limits: { callsPerMinute: number; failedPerWindow: number };
}

/**
 * FR-MCP-01..04, 11. Mounted at `/mcp`, outside `/api/v1`: no cookie, no session, no `Origin`
 * equality check. This is the only place a `TenantContext` is built from a token (ADR 0006 item 5).
 * Order matters: Origin → identify token → failed-attempt limiter (skips verified tokens) → 401 →
 * per-token limiter → 405 → body → handler, so a bad token is refused before its body is read and
 * before any tool code exists for it.
 */
export function mcpRoutes(opts: McpRouteOptions): Router {
  const router = Router();
  const handle = toNodeHandler(createMcpHttpHandler(opts));

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.use(mcpOriginGuard(opts.appOrigin));
  router.use(identifyApiToken(opts.tokens, opts.findMembership));
  router.use(mcpAuthFailLimiter(opts.limits.failedPerWindow, isIdentified));
  router.use(requireApiToken);
  router.use(mcpCallLimiter(opts.limits.callsPerMinute, (res) => getMcpContext(res).tokenId));
  router.use((req, res, next) => {
    if (req.method === "POST") {
      next();
      return;
    }
    res.setHeader("Allow", "POST");
    next(new AppError(405, "BAD_REQUEST", "Method not allowed"));
  });
  router.use(jsonBody);

  router.post("/", (req, res, next) => {
    // FR-MCP-11: a JSON-RPC batch would run many tool calls for one rate-limit unit.
    if (Array.isArray(req.body)) {
      next(badRequest("Batch requests are not supported; send one call per request"));
      return;
    }
    const principal = getMcpContext(res);
    const requestId = String(res.locals["requestId"]);
    Object.assign(req, { auth: toAuthInfo({ ...principal, requestId }) });
    handle(req, res, req.body).catch(next);
  });

  return router;
}
