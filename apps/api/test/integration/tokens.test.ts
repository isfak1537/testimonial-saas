import { createHash } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { authApp } from "../helpers/auth-app.js";
import { TEST_ORIGIN } from "../helpers/test-config.js";
import { signupUser, type TestUser } from "../helpers/tenants.js";
import { disconnectTestPrisma, testPrisma, truncateAll } from "../helpers/test-db.js";

const prisma = testPrisma();
const { app, logs } = authApp();

let owner: TestUser;
let other: TestUser;

beforeEach(async () => {
  await truncateAll(prisma);
  owner = await signupUser(app, "owner@example.com");
  other = await signupUser(app, "other@example.com");
});

afterAll(async () => {
  await disconnectTestPrisma();
});

const base = (u: TestUser) => `/api/v1/workspaces/${u.workspaceId}/tokens`;
const get = (path: string, u = owner) => request(app).get(path).set("Cookie", `sid=${u.token}`);
const post = (path: string, body: unknown, u = owner) =>
  request(app)
    .post(path)
    .set("Origin", TEST_ORIGIN)
    .set("Cookie", `sid=${u.token}`)
    .send(body as object);

async function createToken(body: Record<string, unknown> = { name: "Claude" }, u = owner) {
  const res = await post(base(u), body, u);
  expect(res.status).toBe(201);
  return res.body as { id: string; token: string } & Record<string, unknown>;
}

describe("create (FR-TOK-01, 02)", () => {
  it("returns the token string once and stores only its hash", async () => {
    const res = await post(base(owner), { name: "  Claude  " });
    expect(res.status).toBe(201);
    expect(res.body.token).toMatch(/^tsk_[A-Za-z0-9_-]{43}$/);
    expect(res.body).toMatchObject({
      name: "Claude",
      scope: "READ",
      status: "active",
      revokedAt: null,
      lastUsedAt: null,
      lastFour: (res.body.token as string).slice(-4),
    });
    expect(Object.keys(res.body).sort()).toEqual(
      "createdAt expiresAt id lastFour lastUsedAt name revokedAt scope status token".split(" "),
    );
    const days =
      (Date.parse(res.body.expiresAt) - Date.parse(res.body.createdAt)) / (24 * 3600 * 1000);
    expect(Math.round(days)).toBe(90);

    const row = await prisma.apiToken.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.tokenHash).toBe(createHash("sha256").update(res.body.token).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(res.body.token);
    expect(row.workspaceId).toBe(owner.workspaceId);
  });

  it("accepts WRITE and a custom expiry", async () => {
    const res = await post(base(owner), { name: "w", scope: "WRITE", expiresInDays: 7 });
    expect(res.status).toBe(201);
    expect(res.body.scope).toBe("WRITE");
    const days =
      (Date.parse(res.body.expiresAt) - Date.parse(res.body.createdAt)) / (24 * 3600 * 1000);
    expect(Math.round(days)).toBe(7);
  });

  it.each([
    { name: "" },
    { name: "a", scope: "ADMIN" },
    { name: "a", expiresInDays: 0 },
    { name: "a", expiresInDays: 366 },
    { name: "a", workspaceId: "00000000-0000-4000-8000-000000000000" },
    { name: "a", userId: "00000000-0000-4000-8000-000000000000" },
    { name: "a", tokenHash: "x" },
  ])("rejects %j with 422 and stores nothing", async (body) => {
    const res = await post(base(owner), body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
    expect(await prisma.apiToken.count()).toBe(0);
  });

  it("needs a session and the Origin header", async () => {
    expect(
      (await request(app).post(base(owner)).set("Origin", TEST_ORIGIN).send({ name: "a" })).status,
    ).toBe(401);
    const noOrigin = await request(app)
      .post(base(owner))
      .set("Cookie", `sid=${owner.token}`)
      .send({ name: "a" });
    expect(noOrigin.status).toBe(403);
    expect(await prisma.apiToken.count()).toBe(0);
  });
});

describe("list (FR-TOK-03)", () => {
  it("lists newest first without the token string or hash, with a status", async () => {
    const a = await createToken({ name: "first" });
    const b = await createToken({ name: "second" });
    const expired = await prisma.apiToken.create({
      data: {
        tokenHash: "h-expired",
        lastFour: "wxyz",
        name: "old",
        workspaceId: owner.workspaceId,
        userId: (
          await prisma.workspaceMember.findFirstOrThrow({
            where: { workspaceId: owner.workspaceId },
          })
        ).userId,
        createdAt: new Date(Date.now() - 20 * 24 * 3600 * 1000),
        expiresAt: new Date(Date.now() - 10 * 24 * 3600 * 1000),
      },
    });
    await post(`${base(owner)}/${a.id}/revoke`, {});

    const res = await get(base(owner));
    expect(res.status).toBe(200);
    const items = res.body.items as { id: string; status: string; name: string }[];
    expect(items.map((i) => i.name)).toEqual(["second", "first", "old"]);
    expect(items.find((i) => i.id === b.id)?.status).toBe("active");
    expect(items.find((i) => i.id === a.id)?.status).toBe("revoked");
    expect(items.find((i) => i.id === expired.id)?.status).toBe("expired");
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(a.token);
    expect(text).not.toContain(b.token);
    expect(text).not.toContain("tokenHash");
    expect(text).not.toContain("h-expired");
  });
});

describe("revoke (FR-TOK-04, 06)", () => {
  it("revokes once, repeats as a no-op, and writes exactly one audit row", async () => {
    const t = await createToken();
    const first = await post(`${base(owner)}/${t.id}/revoke`, {});
    expect(first.status).toBe(200);
    expect(first.body.status).toBe("revoked");
    expect(first.body.revokedAt).not.toBeNull();
    expect(JSON.stringify(first.body)).not.toContain(t.token);

    const again = await post(`${base(owner)}/${t.id}/revoke`, {});
    expect(again.status).toBe(200);
    expect(again.body.revokedAt).toBe(first.body.revokedAt);

    const audits = await prisma.auditLog.findMany({ where: { action: "api_token.revoke" } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      workspaceId: owner.workspaceId,
      targetType: "ApiToken",
      targetId: t.id,
      metadata: {},
    });
  });

  it("an expired token can still be revoked", async () => {
    const t = await createToken();
    await prisma.apiToken.update({
      where: { id: t.id },
      data: { createdAt: new Date(Date.now() - 5000), expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await post(`${base(owner)}/${t.id}/revoke`, {});
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("revoked");
  });

  it("gives 404 for a malformed or unknown id", async () => {
    expect((await post(`${base(owner)}/not-a-uuid/revoke`, {})).status).toBe(404);
    expect(
      (await post(`${base(owner)}/00000000-0000-4000-8000-000000000000/revoke`, {})).status,
    ).toBe(404);
  });
});

describe("audit and secrecy (FR-TOK-06, 07)", () => {
  it("writes one create row with only scope and expiry, and never the token or name", async () => {
    const t = await createToken({ name: "My Private Agent Name", scope: "WRITE" });
    const rows = await prisma.auditLog.findMany({ where: { action: "api_token.create" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      workspaceId: owner.workspaceId,
      targetType: "ApiToken",
      targetId: t.id,
    });
    expect(Object.keys(rows[0]!.metadata as object).sort()).toEqual(["expiresAt", "scope"]);
    const all = JSON.stringify(await prisma.auditLog.findMany());
    expect(all).not.toContain(t.token);
    expect(all).not.toContain("My Private Agent Name");
  });

  it("never logs the token string", async () => {
    const t = await createToken();
    await get(base(owner));
    await post(`${base(owner)}/${t.id}/revoke`, {});
    expect(logs()).not.toContain(t.token);
    expect(logs()).not.toContain(createHash("sha256").update(t.token).digest("hex"));
  });
});

describe("tenant isolation (FR-TOK-05)", () => {
  it("another user cannot list, revoke or create in this workspace", async () => {
    const t = await createToken({ name: "mine" });

    expect((await get(base(owner), other)).status).toBe(404);
    expect((await post(base(owner), { name: "x" }, other)).status).toBe(404);
    expect((await post(`${base(owner)}/${t.id}/revoke`, {}, other)).status).toBe(404);

    // Through their own workspace URL the id is not theirs either.
    expect((await post(`${base(other)}/${t.id}/revoke`, {}, other)).status).toBe(404);
    expect((await get(base(other), other)).body.items).toEqual([]);

    const row = await prisma.apiToken.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.revokedAt).toBeNull();
    expect(await prisma.apiToken.count()).toBe(1);
  });

  it("deleting the membership deletes the token", async () => {
    await createToken();
    await prisma.workspaceMember.deleteMany({ where: { workspaceId: owner.workspaceId } });
    expect(await prisma.apiToken.count()).toBe(0);
  });

  it("the database refuses a token for a user who is not a member", async () => {
    const otherMember = await prisma.workspaceMember.findFirstOrThrow({
      where: { workspaceId: other.workspaceId },
    });
    await expect(
      prisma.apiToken.create({
        data: {
          tokenHash: "h",
          lastFour: "abcd",
          name: "x",
          workspaceId: owner.workspaceId,
          userId: otherMember.userId,
          expiresAt: new Date(Date.now() + 1000),
        },
      }),
    ).rejects.toThrow();
  });

  it("the database refuses an expiry before creation", async () => {
    const m = await prisma.workspaceMember.findFirstOrThrow({
      where: { workspaceId: owner.workspaceId },
    });
    await expect(
      prisma.apiToken.create({
        data: {
          tokenHash: "h2",
          lastFour: "abcd",
          name: "x",
          workspaceId: owner.workspaceId,
          userId: m.userId,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() - 60_000),
        },
      }),
    ).rejects.toThrow();
  });
});

async function seedTokens(
  workspaceId: string,
  count: number,
  extra: { revokedAt?: Date; createdAt?: Date } = {},
) {
  const member = await prisma.workspaceMember.findFirstOrThrow({ where: { workspaceId } });
  const base = extra.createdAt ?? new Date(Date.now() - 60_000);
  await prisma.apiToken.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      tokenHash: `seed-${extra.revokedAt ? "r" : "u"}-${workspaceId}-${i}`,
      lastFour: "seed",
      name: `seed ${i}`,
      workspaceId,
      userId: member.userId,
      createdAt: new Date(base.getTime() + i),
      expiresAt: new Date(Date.now() + 3600_000),
      revokedAt: extra.revokedAt ?? null,
    })),
  });
}

describe("cap on unrevoked tokens (FR-TOK-09)", () => {
  it("refuses the 51st unrevoked token with 409 and frees a slot on revoke", async () => {
    await seedTokens(owner.workspaceId, 50);
    const refused = await post(base(owner), { name: "one too many" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("INVALID_STATE");
    expect(await prisma.apiToken.count({ where: { workspaceId: owner.workspaceId } })).toBe(50);
    expect(await prisma.auditLog.count({ where: { action: "api_token.create" } })).toBe(0);

    const first = await prisma.apiToken.findFirstOrThrow({
      where: { workspaceId: owner.workspaceId },
    });
    expect((await post(`${base(owner)}/${first.id}/revoke`, {})).status).toBe(200);
    expect((await post(base(owner), { name: "fits now" })).status).toBe(201);
  });

  it("revoked tokens do not count, and another workspace has its own cap", async () => {
    await seedTokens(owner.workspaceId, 60, { revokedAt: new Date() });
    expect((await post(base(owner), { name: "ok" })).status).toBe(201);
    await seedTokens(other.workspaceId, 49);
    expect((await post(base(other), { name: "ok" }, other)).status).toBe(201);
  });

  it("concurrent creations cannot exceed the cap", async () => {
    await seedTokens(owner.workspaceId, 48);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => post(base(owner), { name: `race ${i}` })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect(
      await prisma.apiToken.count({ where: { workspaceId: owner.workspaceId, revokedAt: null } }),
    ).toBe(50);
  });

  it("the list shows every unrevoked token even when many newer ones are revoked", async () => {
    await seedTokens(owner.workspaceId, 3, { createdAt: new Date(Date.now() - 10 * 60_000) });
    await seedTokens(owner.workspaceId, 150, { revokedAt: new Date() });
    const res = await get(base(owner));
    const items = res.body.items as { status: string }[];
    expect(items).toHaveLength(100);
    expect(items.filter((i) => i.status !== "revoked")).toHaveLength(3);
  });
});

describe("creation rate limit (FR-TOK-10)", () => {
  it("limits per user before validation, with Retry-After, and not other users", async () => {
    const limited = authApp({ TOKEN_RATE_LIMIT_MAX: 2 }).app;
    const send = (path: string, body: unknown, u: TestUser) =>
      request(limited)
        .post(path)
        .set("Origin", TEST_ORIGIN)
        .set("Cookie", `sid=${u.token}`)
        .send(body as object);

    expect((await send(base(owner), { name: "a" }, owner)).status).toBe(201);
    // An invalid body spends budget too: the limiter runs before validation.
    expect((await send(base(owner), { name: "" }, owner)).status).toBe(422);
    const third = await send(base(owner), { name: "c" }, owner);
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe("RATE_LIMITED");
    expect(third.headers["retry-after"]).toBeDefined();
    expect(await prisma.apiToken.count({ where: { workspaceId: owner.workspaceId } })).toBe(1);

    expect((await send(base(other), { name: "b" }, other)).status).toBe(201);
    // Revoking and listing are not limited.
    expect(
      (await request(limited).get(base(owner)).set("Cookie", `sid=${owner.token}`)).status,
    ).toBe(200);
  });
});
