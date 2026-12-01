import { describe, expect, it } from "vitest";
import { createTokenBody } from "./tokens.js";

describe("createTokenBody (FR-TOK-01)", () => {
  it("defaults to READ and 90 days, and trims the name", () => {
    expect(createTokenBody.parse({ name: "  Claude  " })).toEqual({
      name: "Claude",
      scope: "READ",
      expiresInDays: 90,
    });
  });

  it("accepts WRITE and the 1 and 365 day limits", () => {
    expect(createTokenBody.parse({ name: "a", scope: "WRITE", expiresInDays: 1 }).scope).toBe(
      "WRITE",
    );
    expect(createTokenBody.safeParse({ name: "a", expiresInDays: 365 }).success).toBe(true);
  });

  it.each([
    { name: "" },
    { name: "   " },
    { name: "x".repeat(81) },
    { name: "a", scope: "ADMIN" },
    { name: "a", scope: "read" },
    { name: "a", expiresInDays: 0 },
    { name: "a", expiresInDays: 366 },
    { name: "a", expiresInDays: 1.5 },
    { name: "a", expiresInDays: "30" },
    {},
  ])("rejects %j", (body) => {
    expect(createTokenBody.safeParse(body).success).toBe(false);
  });

  it.each(["workspaceId", "userId", "tokenHash", "revokedAt", "id"])("rejects key %s", (key) => {
    expect(createTokenBody.safeParse({ name: "a", [key]: "x" }).success).toBe(false);
  });
});
