import { describe, expect, it } from "vitest";
import { toToken, tokenStatus } from "../../src/modules/tokens/tokens.mappers.js";
import { hashApiToken, lastFour, newApiToken } from "../../src/modules/tokens/token-string.js";

const now = new Date("2026-12-10T00:00:00Z");
const row = {
  id: "id",
  name: "Claude",
  scope: "READ" as const,
  lastFour: "abcd",
  createdAt: new Date("2026-12-01T00:00:00Z"),
  expiresAt: new Date("2027-03-01T00:00:00Z"),
  revokedAt: null,
  lastUsedAt: null,
};

describe("token string (FR-TOK-02)", () => {
  it("has the tsk_ prefix and 32 random bytes, and never repeats", () => {
    const a = newApiToken();
    expect(a).toMatch(/^tsk_[A-Za-z0-9_-]{43}$/);
    expect(newApiToken()).not.toBe(a);
  });

  it("hashes with SHA-256 hex and keeps the last four characters", () => {
    const token = newApiToken();
    expect(hashApiToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiToken(token)).not.toContain(token);
    expect(lastFour(token)).toBe(token.slice(-4));
  });
});

describe("tokenStatus (FR-TOK-03)", () => {
  it("is active, expired or revoked, and revoked wins", () => {
    expect(tokenStatus(row, now)).toBe("active");
    expect(tokenStatus({ ...row, expiresAt: now }, now)).toBe("expired");
    expect(tokenStatus({ ...row, revokedAt: now }, now)).toBe("revoked");
    expect(tokenStatus({ ...row, revokedAt: now, expiresAt: new Date(0) }, now)).toBe("revoked");
  });
});

describe("toToken", () => {
  it("exposes only the allowlisted fields", () => {
    const dto = toToken(
      { ...row, tokenHash: "secret", workspaceId: "w", userId: "u" } as typeof row,
      now,
    );
    expect(Object.keys(dto).sort()).toEqual(
      "createdAt expiresAt id lastFour lastUsedAt name revokedAt scope status".split(" "),
    );
  });
});
