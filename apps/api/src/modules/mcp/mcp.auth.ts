import type { RequestHandler, Response } from "express";
import { AppError } from "../../http/errors.js";
import type { FindMembership } from "../../http/member-context.js";
import type { TokensService, VerifiedToken } from "../tokens/tokens.service.js";

const KEY = "mcp";

/** `Authorization: Bearer <token>` → the token, or null for anything else. */
export function bearerToken(header: string | undefined): string | null {
  const match = /^Bearer ([^\s]+)$/i.exec(header ?? "");
  return match?.[1] ?? null;
}

const unauthenticated = () => new AppError(401, "UNAUTHENTICATED", "Missing or invalid token");

/**
 * FR-MCP-02, 03. Identifies the caller from the bearer token on every call, before any tool code
 * runs. It never reads cookies and never rejects: an unverified request simply has no context, and
 * `requireApiToken` answers it after the failed-attempt limiter has counted it.
 */
export function identifyApiToken(
  tokens: Pick<TokensService, "authenticate">,
  findMembership: FindMembership,
): RequestHandler {
  return async (req, res, next) => {
    try {
      const raw = bearerToken(req.headers.authorization);
      const verified = raw ? await tokens.authenticate(raw, findMembership) : null;
      if (verified) res.locals[KEY] = verified satisfies VerifiedToken;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const isIdentified = (res: Response): boolean => res.locals[KEY] !== undefined;

/** Every failure is the same 401, so a caller cannot tell which check failed. */
export const requireApiToken: RequestHandler = (_req, res, next) => {
  if (isIdentified(res)) {
    next();
    return;
  }
  res.setHeader("WWW-Authenticate", "Bearer");
  next(unauthenticated());
};

/** Only valid behind `requireApiToken`. */
export function getMcpContext(res: Response): VerifiedToken {
  return res.locals[KEY] as VerifiedToken;
}

/** FR-MCP-04: a present `Origin` must be this app's; a missing one is allowed (command-line agents). */
export function mcpOriginGuard(appOrigin: string): RequestHandler {
  return (req, _res, next) => {
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== appOrigin) {
      next(new AppError(403, "FORBIDDEN", "Request origin not allowed"));
      return;
    }
    next();
  };
}
