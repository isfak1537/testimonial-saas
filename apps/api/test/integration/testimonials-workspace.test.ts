import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createSpacesService } from "../../src/modules/spaces/spaces.service.js";
import { createTestimonialsService } from "../../src/modules/testimonials/testimonials.service.js";
import { createSpace, createTestimonial, createUserWithWorkspace } from "../helpers/factories.js";
import { disconnectTestPrisma, testPrisma, truncateAll } from "../helpers/test-db.js";

const prisma = testPrisma();
const testimonials = createTestimonialsService(prisma);
const spaces = createSpacesService(prisma);

let a: Awaited<ReturnType<typeof createUserWithWorkspace>>;
let b: Awaited<ReturnType<typeof createUserWithWorkspace>>;
let aSpace1: { id: string };
let aSpace2: { id: string };
let bSpace: { id: string };

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600 * 1000);

beforeEach(async () => {
  await truncateAll(prisma);
  a = await createUserWithWorkspace(prisma);
  b = await createUserWithWorkspace(prisma);
  aSpace1 = await createSpace(prisma, a.workspace.id);
  aSpace2 = await createSpace(prisma, a.workspace.id);
  bSpace = await createSpace(prisma, b.workspace.id);
});

afterAll(async () => {
  await disconnectTestPrisma();
});

const t = (
  space: { id: string },
  workspaceId: string,
  o: Parameters<typeof createTestimonial>[3] = {},
) => createTestimonial(prisma, workspaceId, space.id, o);

describe("listForWorkspace (FR-MCP-05, 08)", () => {
  it("lists only this workspace, across Spaces, never deleted rows", async () => {
    await t(aSpace1, a.workspace.id, { content: "a1 is long enough text" });
    await t(aSpace2, a.workspace.id, { content: "a2 is long enough text" });
    await t(aSpace1, a.workspace.id, { deletedAt: new Date() });
    await t(bSpace, b.workspace.id, { content: "b secret text is here" });

    const res = await testimonials.listForWorkspace(a.workspace.id, { limit: 20 });
    expect(res.items).toHaveLength(2);
    expect(JSON.stringify(res)).not.toContain("b secret");
    expect(res.items.every((i) => [aSpace1.id, aSpace2.id].includes(i.spaceId))).toBe(true);
  });

  it("treats another workspace's spaceId as not found", async () => {
    await expect(
      testimonials.listForWorkspace(a.workspace.id, { limit: 20, spaceId: bSpace.id }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  });

  it("filters by space, status, published, rating and dates", async () => {
    await t(aSpace1, a.workspace.id, {
      rating: 5,
      moderationStatus: "APPROVED",
      createdAt: daysAgo(1),
    });
    await t(aSpace1, a.workspace.id, { rating: 2, createdAt: daysAgo(10) });
    await t(aSpace2, a.workspace.id, {
      rating: 4,
      moderationStatus: "APPROVED",
      publishedAt: new Date(),
      createdAt: daysAgo(2),
    });
    const ids = async (q: object) =>
      (await testimonials.listForWorkspace(a.workspace.id, { limit: 20, ...q })).items.map(
        (i) => i.rating,
      );
    expect(await ids({ spaceId: aSpace2.id })).toEqual([4]);
    expect(await ids({ status: "APPROVED" })).toEqual([5, 4]);
    expect(await ids({ published: true })).toEqual([4]);
    expect(await ids({ published: false })).toEqual([5, 2]);
    expect(await ids({ minRating: 4 })).toEqual([5, 4]);
    expect(await ids({ maxRating: 2 })).toEqual([2]);
    expect(await ids({ from: daysAgo(3) })).toEqual([5, 4]);
    expect(await ids({ to: daysAgo(5) })).toEqual([2]);
  });

  it("pages newest first with a cursor", async () => {
    for (let i = 0; i < 5; i++)
      await t(aSpace1, a.workspace.id, { createdAt: daysAgo(i), rating: i + 1 });
    const first = await testimonials.listForWorkspace(a.workspace.id, { limit: 2 });
    expect(first.items.map((i) => i.rating)).toEqual([1, 2]);
    expect(first.nextCursor).not.toBeNull();
    const second = await testimonials.listForWorkspace(a.workspace.id, {
      limit: 2,
      cursor: first.nextCursor!,
    });
    expect(second.items.map((i) => i.rating)).toEqual([3, 4]);
    const last = await testimonials.listForWorkspace(a.workspace.id, {
      limit: 2,
      cursor: second.nextCursor!,
    });
    expect(last.items.map((i) => i.rating)).toEqual([5]);
    expect(last.nextCursor).toBeNull();
  });

  it("a cursor from workspace B cannot reach B's rows", async () => {
    const row = await t(bSpace, b.workspace.id, { content: "b secret cursor text" });
    await t(aSpace1, a.workspace.id);
    const bPage = await testimonials.listForWorkspace(b.workspace.id, { limit: 1 });
    expect(bPage.items[0]?.id).toBe(row.id);
    const cursor = Buffer.from(`${new Date(Date.now() + 1000).toISOString()}|${row.id}`).toString(
      "base64url",
    );
    const res = await testimonials.listForWorkspace(a.workspace.id, { limit: 20, cursor });
    expect(JSON.stringify(res)).not.toContain("b secret");
  });
});

describe("digest (FR-MCP-09)", () => {
  it("equals a direct count and keeps withdrawn text out of recent", async () => {
    await t(aSpace1, a.workspace.id, {
      rating: 5,
      moderationStatus: "APPROVED",
      createdAt: daysAgo(1),
    });
    await t(aSpace1, a.workspace.id, { rating: 3, createdAt: daysAgo(2) });
    await t(aSpace2, a.workspace.id, {
      rating: 1,
      moderationStatus: "REJECTED",
      createdAt: daysAgo(3),
    });
    await t(aSpace2, a.workspace.id, {
      rating: 5,
      createdAt: daysAgo(1),
      consentWithdrawnAt: new Date(),
      content: "withdrawn text must not show",
    });
    await t(aSpace1, a.workspace.id, { rating: 2, createdAt: daysAgo(30) }); // outside 7 days
    await t(aSpace1, a.workspace.id, { rating: 4, createdAt: daysAgo(1), deletedAt: new Date() });
    await t(bSpace, b.workspace.id, { rating: 5, createdAt: daysAgo(1) });

    const d = await testimonials.digest(a.workspace.id, { days: 7, recentLimit: 10 });
    expect(d.total).toBe(4);
    expect(d).toMatchObject({ pending: 2, approved: 1, rejected: 1, consentWithdrawn: 1 });
    expect(d.ratingHistogram).toEqual([1, 0, 1, 0, 2]);
    expect(d.averageRating).toBeCloseTo((5 + 3 + 1 + 5) / 4);
    expect(d.recent).toHaveLength(3);
    expect(JSON.stringify(d.recent)).not.toContain("withdrawn text must not show");

    const direct = await prisma.testimonial.count({
      where: { workspaceId: a.workspace.id, deletedAt: null, createdAt: { gte: d.from } },
    });
    expect(d.total).toBe(direct);
  });

  it("limits to one Space, caps recent, and handles an empty period", async () => {
    for (let i = 0; i < 4; i++) await t(aSpace1, a.workspace.id, { createdAt: daysAgo(1) });
    await t(aSpace2, a.workspace.id, { createdAt: daysAgo(1) });
    const d = await testimonials.digest(a.workspace.id, {
      spaceId: aSpace1.id,
      days: 7,
      recentLimit: 3,
    });
    expect(d.total).toBe(4);
    expect(d.recent).toHaveLength(3);

    const empty = await testimonials.digest(b.workspace.id, {
      spaceId: bSpace.id,
      days: 7,
      recentLimit: 10,
    });
    expect(empty).toMatchObject({
      total: 0,
      averageRating: null,
      ratingHistogram: [0, 0, 0, 0, 0],
    });
  });

  it("another workspace's spaceId is not found", async () => {
    await expect(
      testimonials.digest(a.workspace.id, { spaceId: bSpace.id, days: 7, recentLimit: 10 }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("overview and Space counts (FR-MCP-10)", () => {
  it("counts only this workspace and skips deleted rows", async () => {
    await t(aSpace1, a.workspace.id);
    await t(aSpace1, a.workspace.id, { moderationStatus: "APPROVED", publishedAt: new Date() });
    await t(aSpace1, a.workspace.id, { moderationStatus: "REJECTED" });
    await t(aSpace1, a.workspace.id, { deletedAt: new Date() });
    await t(bSpace, b.workspace.id);
    await prisma.space.update({ where: { id: aSpace2.id }, data: { archivedAt: new Date() } });

    expect(await testimonials.overview(a.workspace.id)).toEqual({
      pending: 1,
      approved: 1,
      rejected: 1,
      published: 1,
    });
    expect(await spaces.counts(a.workspace.id)).toEqual({ active: 1, archived: 1 });
    expect(await spaces.counts(b.workspace.id)).toEqual({ active: 1, archived: 0 });
  });
});
