import { createTokenBody, type CreateTokenBody } from "@testimonial-saas/shared";
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { notFound } from "../../http/errors.js";
import { getTenant } from "../../http/member-context.js";
import { validate } from "../../http/validate.js";
import type { TokensService } from "./tokens.service.js";

const uuid = z.uuid();

/** A malformed id is a 404, like an unknown one (FR-TOK-04). */
function tokenId(req: Request): string {
  const id: unknown = req.params["tokenId"];
  if (typeof id !== "string" || !uuid.safeParse(id).success) throw notFound();
  return id;
}

/** Mounted at `/tokens` on the shared tenant router, so requireSession + requireMember apply. */
export function tokensRoutes(tokens: TokensService, createLimiter: RequestHandler): Router {
  const router = Router({ mergeParams: true });

  router.get("/", async (_req, res) => {
    res.json(await tokens.list(getTenant(res).workspaceId));
  });

  router.post("/", createLimiter, validate({ body: createTokenBody }), async (_req, res) => {
    const { body } = res.locals["validated"] as { body: CreateTokenBody };
    res.status(201).json(await tokens.create(getTenant(res), body));
  });

  router.post("/:tokenId/revoke", async (req, res) => {
    res.json(await tokens.revoke(getTenant(res), tokenId(req)));
  });

  return router;
}
