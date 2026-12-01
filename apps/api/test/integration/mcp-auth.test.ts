import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { findMembership } from "../../src/modules/workspaces/members.repo.js";
import { createTokensService } from "../../src/modules/tokens/tokens.service.js";
import { authApp } from "../helpers/auth-app.js";
import { TEST_ORIGIN } from "../helpers/test-config.js";
import { signupUser, type TestUser } from "../helpers/tenants.js";
import { disconnectTestPrisma, testPrisma, truncateAll } from "../helpers/test-db.js";

const prisma = testPrisma();
const { app } = authApp();
const membership = (workspaceId: string, userId: string) =>
  findMembership(prisma, workspaceId, userId);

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

async function create(u: TestUser, body: Record<string, unknown> = { name: "agent" }) {
  const res = await request(app)
    .post(`/api/v1/workspaces/${u.workspaceId}/tokens`)
    .set("Origin", TEST_ORIGIN)
    .set("Cookie", `sid=${u.token}`)
    .send(body);
  expect(res.status).toBe(201);
  return res.body as { id: string; token: string };
}

describe("tokensService.authenticate (FR-MCP-02)", () => {
  it("returns the token's own workspace, user and scope", async () => {
    const t = await create(owner, { name: "w", scope: "WRITE" });
    const verified = await createTokensService(prisma).authenticate(t.token, membership);
    const member = await prisma.workspaceMember.findFirstOrThrow({
      where: { workspaceId: owner.workspaceId },
    });
    expect(verified).toEqual({
      tokenId: t.id,
      scope: "WRITE",
      tenant: { userId: member.userId, workspaceId: owner.workspaceId, role: "OWNER" },
    });
  });

  it("gives each token its own workspace", async () => {
    const a = await create(owner);
    const b = await create(other);
    const svc = createTokensService(prisma);
    expect((await svc.authenticate(a.token, membership))?.tenant.workspaceId).toBe(
      owner.workspaceId,
    );
    expect((await svc.authenticate(b.token, membership))?.tenant.workspaceId).toBe(
      other.workspaceId,
    );
  });

  it.each([
    ["an unknown token", "tsk_" + "A".repeat(43)],
    ["a token without the prefix", "A".repeat(43)],
    ["an empty string", ""],
    ["a session token", "sid-token"],
  ])("rejects %s", async (_name, raw) => {
    expect(await createTokensService(prisma).authenticate(raw, membership)).toBeNull();
  });

  it("rejects a revoked token", async () => {
    const t = await create(owner);
    await request(app)
      .post(`/api/v1/workspaces/${owner.workspaceId}/tokens/${t.id}/revoke`)
      .set("Origin", TEST_ORIGIN)
      .set("Cookie", `sid=${owner.token}`)
      .send({});
    expect(await createTokensService(prisma).authenticate(t.token, membership)).toBeNull();
  });

  it("rejects an expired token", async () => {
    const t = await create(owner);
    const later = () => new Date(Date.now() + 91 * 24 * 3600 * 1000);
    expect(await createTokensService(prisma, later).authenticate(t.token, membership)).toBeNull();
    expect(await createTokensService(prisma).authenticate(t.token, membership)).not.toBeNull();
  });

  it("rejects when the membership is gone, even if the token row is still there", async () => {
    const t = await create(owner);
    expect(await createTokensService(prisma).authenticate(t.token, async () => null)).toBeNull();
    expect(
      await createTokensService(prisma).authenticate(t.token, async () => ({ role: "OWNER" })),
    ).not.toBeNull();
  });

  it("rejects once the membership is deleted (the token cascades away)", async () => {
    const t = await create(owner);
    await prisma.workspaceMember.deleteMany({ where: { workspaceId: owner.workspaceId } });
    expect(await createTokensService(prisma).authenticate(t.token, membership)).toBeNull();
  });
});

describe("lastUsedAt (FR-MCP-12)", () => {
  it("is set on first use and then at most once a minute", async () => {
    const t = await create(owner);
    let now = new Date();
    const svc = createTokensService(prisma, () => now);
    const read = async () =>
      (await prisma.apiToken.findUniqueOrThrow({ where: { id: t.id } })).lastUsedAt;

    expect(await read()).toBeNull();
    await svc.authenticate(t.token, membership);
    const first = await read();
    expect(first).toEqual(now);

    now = new Date(now.getTime() + 30_000);
    await svc.authenticate(t.token, membership);
    expect(await read()).toEqual(first);

    now = new Date(now.getTime() + 31_000);
    await svc.authenticate(t.token, membership);
    expect(await read()).toEqual(now);
  });
});
