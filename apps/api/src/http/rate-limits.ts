import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { AppError } from "./errors.js";
import { getTenant } from "./member-context.js";

const AUTH_WINDOW_MS = 15 * 60 * 1000;
const SUBMISSION_WINDOW_MS = 10 * 60 * 1000;
const WALL_WINDOW_MS = 60 * 1000;
const FORM_WINDOW_MS = 60 * 1000;
const TOKEN_WINDOW_MS = 60 * 60 * 1000;
const MCP_WINDOW_MS = 60 * 1000;
const MCP_AUTH_FAIL_WINDOW_MS = 15 * 60 * 1000;

/**
 * FR-AUTH-10. One in-memory bucket per IP shared by sign-up and log-in (mount the same
 * instance on both). The IP is `req.ip`: the socket address unless TRUST_PROXY_HOPS is set (SEC-07).
 */
export function authLimiter(max: number): RequestHandler {
  return rateLimit({
    windowMs: AUTH_WINDOW_MS,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res, next) => {
      const retryAfter = res.getHeader("Retry-After");
      if (retryAfter === undefined) res.setHeader("Retry-After", String(AUTH_WINDOW_MS / 1000));
      next(new AppError(429, "RATE_LIMITED", "Too many attempts, try again later"));
    },
  });
}

/**
 * FR-COL-07. Per-IP bucket for public submissions. Mounted before validation and any database
 * access, so honeypot hits and invalid bodies spend budget too.
 */
export function submissionLimiter(max: number): RequestHandler {
  return rateLimit({
    windowMs: SUBMISSION_WINDOW_MS,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res, next) => {
      const retryAfter = res.getHeader("Retry-After");
      if (retryAfter === undefined)
        res.setHeader("Retry-After", String(SUBMISSION_WINDOW_MS / 1000));
      next(new AppError(429, "RATE_LIMITED", "Too many submissions, try again later"));
    },
  });
}

/** FR-WALL-05. Per-IP bucket for Wall reads, separate from submissions; runs before validation and the database. */
export function wallLimiter(max: number): RequestHandler {
  return rateLimit({
    windowMs: WALL_WINDOW_MS,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res, next) => {
      const retryAfter = res.getHeader("Retry-After");
      if (retryAfter === undefined) res.setHeader("Retry-After", String(WALL_WINDOW_MS / 1000));
      next(new AppError(429, "RATE_LIMITED", "Too many requests, try again later"));
    },
  });
}

/** FR-COL-07. Per-IP bucket for the collection form read, separate from the others; runs before the slug lookup, so unknown and existing slugs spend the same budget. */
export function formLimiter(max: number): RequestHandler {
  return rateLimit({
    windowMs: FORM_WINDOW_MS,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res, next) => {
      const retryAfter = res.getHeader("Retry-After");
      if (retryAfter === undefined) res.setHeader("Retry-After", String(FORM_WINDOW_MS / 1000));
      next(new AppError(429, "RATE_LIMITED", "Too many requests, try again later"));
    },
  });
}

/**
 * FR-TOK-10. One bucket per signed-in user (not per IP), so a hijacked session cannot mint tokens
 * in bulk. Mount behind `requireMember` and before body validation.
 */
export function tokenCreateLimiter(max: number): RequestHandler {
  return rateLimit({
    windowMs: TOKEN_WINDOW_MS,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (_req, res) => getTenant(res).userId,
    handler: (_req, res, next) => {
      const retryAfter = res.getHeader("Retry-After");
      if (retryAfter === undefined) res.setHeader("Retry-After", String(TOKEN_WINDOW_MS / 1000));
      next(new AppError(429, "RATE_LIMITED", "Too many tokens created, try again later"));
    },
  });
}

/**
 * FR-MCP-11. Per-IP bucket for token attempts that did not verify. Mount after the token has been
 * identified: a verified token is skipped, so one IP's failures can never lock out a valid token,
 * and only a bad or missing token spends budget (not 405s, body errors or other limiters' 429s).
 */
export function mcpAuthFailLimiter(
  max: number,
  isVerified: (res: Parameters<RequestHandler>[1]) => boolean,
): RequestHandler {
  return rateLimit({
    windowMs: MCP_AUTH_FAIL_WINDOW_MS,
    limit: max,
    skip: (_req, res) => isVerified(res),
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res, next) => {
      const retryAfter = res.getHeader("Retry-After");
      if (retryAfter === undefined)
        res.setHeader("Retry-After", String(MCP_AUTH_FAIL_WINDOW_MS / 1000));
      next(new AppError(429, "RATE_LIMITED", "Too many attempts, try again later"));
    },
  });
}

/**
 * FR-MCP-11. One bucket per verified token (not per IP). `tokenIdOf` reads the id the token guard
 * stored for this request; mount after that guard.
 */
export function mcpCallLimiter(
  max: number,
  tokenIdOf: (res: Parameters<RequestHandler>[1]) => string,
): RequestHandler {
  return rateLimit({
    windowMs: MCP_WINDOW_MS,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (_req, res) => tokenIdOf(res),
    handler: (_req, res, next) => {
      const retryAfter = res.getHeader("Retry-After");
      if (retryAfter === undefined) res.setHeader("Retry-After", String(MCP_WINDOW_MS / 1000));
      next(new AppError(429, "RATE_LIMITED", "Too many requests, try again later"));
    },
  });
}
