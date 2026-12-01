import { describe, expect, it } from "vitest";
import { loadConfig, runtimeDatabaseUrl } from "../../src/config.js";

describe("loadConfig auth settings", () => {
  it("defaults outside production", () => {
    const config = loadConfig({});
    expect(config.APP_ORIGIN).toBe("http://localhost:3000");
    expect(config.SESSION_TTL_DAYS).toBe(7);
    expect(config.AUTH_RATE_LIMIT_MAX).toBe(10);
    expect(config.SUBMISSION_RATE_LIMIT_MAX).toBe(5);
  });

  it("requires APP_ORIGIN in production", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(/APP_ORIGIN/);
    expect(
      loadConfig({ NODE_ENV: "production", APP_ORIGIN: "https://app.example.com" }),
    ).toMatchObject({ APP_ORIGIN: "https://app.example.com" });
  });

  it("rejects a non-https APP_ORIGIN in production unless the host is loopback", () => {
    for (const bad of [
      "http://app.example.com",
      "http://10.0.0.5:3000",
      "http://localhost.example.com",
    ]) {
      expect(() => loadConfig({ NODE_ENV: "production", APP_ORIGIN: bad })).toThrow(/https/);
    }
    for (const ok of [
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "https://app.example.com",
    ]) {
      expect(loadConfig({ NODE_ENV: "production", APP_ORIGIN: ok }).APP_ORIGIN).toBe(ok);
    }
    // Outside production any http origin is fine (Vite dev, tests).
    expect(loadConfig({ APP_ORIGIN: "http://app.example.com" }).APP_ORIGIN).toBe(
      "http://app.example.com",
    );
  });

  it("normalises a trailing slash and rejects anything that is not a bare origin", () => {
    expect(loadConfig({ APP_ORIGIN: "http://localhost:5173/" }).APP_ORIGIN).toBe(
      "http://localhost:5173",
    );
    for (const bad of [
      "https://app.example.com/path",
      "ftp://x.test",
      "https://u:p@x.test",
      "nope",
    ]) {
      expect(() => loadConfig({ APP_ORIGIN: bad })).toThrow(/APP_ORIGIN/);
    }
  });

  it("reads the limiter maximum and session lifetime", () => {
    const config = loadConfig({ AUTH_RATE_LIMIT_MAX: "500", SESSION_TTL_DAYS: "3" });
    expect(config.AUTH_RATE_LIMIT_MAX).toBe(500);
    expect(config.SESSION_TTL_DAYS).toBe(3);
  });
});

describe("loadConfig wall limit", () => {
  it("defaults to 120 and is bounded", () => {
    expect(loadConfig({}).WALL_RATE_LIMIT_MAX).toBe(120);
    expect(() => loadConfig({ WALL_RATE_LIMIT_MAX: "0" })).toThrow(/WALL_RATE_LIMIT_MAX/);
  });
});

describe("loadConfig submission limit", () => {
  it("is configurable and bounded", () => {
    expect(loadConfig({ SUBMISSION_RATE_LIMIT_MAX: "1000" }).SUBMISSION_RATE_LIMIT_MAX).toBe(1000);
    expect(() => loadConfig({ SUBMISSION_RATE_LIMIT_MAX: "0" })).toThrow(
      /SUBMISSION_RATE_LIMIT_MAX/,
    );
  });
});

describe("loadConfig TRUST_PROXY_HOPS", () => {
  it("defaults to 0 (trust nothing)", () => {
    expect(loadConfig({}).TRUST_PROXY_HOPS).toBe(0);
  });

  it("accepts a whole number from 0 to 10", () => {
    for (const [raw, n] of [
      ["0", 0],
      ["1", 1],
      ["10", 10],
    ] as const) {
      expect(loadConfig({ TRUST_PROXY_HOPS: raw }).TRUST_PROXY_HOPS).toBe(n);
    }
  });

  it("rejects true, *, non-numeric, negative, fractional, empty and too-large values", () => {
    for (const bad of [
      "true",
      "false",
      "*",
      "loopback",
      "10.0.0.1",
      "-1",
      "1.5",
      "1e1",
      "",
      " ",
      "11",
    ]) {
      expect(() => loadConfig({ TRUST_PROXY_HOPS: bad }), JSON.stringify(bad)).toThrow(
        /TRUST_PROXY_HOPS/,
      );
    }
  });
});

describe("loadConfig form limit", () => {
  it("defaults to 60 and is bounded", () => {
    expect(loadConfig({}).FORM_RATE_LIMIT_MAX).toBe(60);
    expect(loadConfig({ FORM_RATE_LIMIT_MAX: "1000" }).FORM_RATE_LIMIT_MAX).toBe(1000);
    expect(() => loadConfig({ FORM_RATE_LIMIT_MAX: "0" })).toThrow(/FORM_RATE_LIMIT_MAX/);
  });
});

describe("loadConfig token limit", () => {
  it("defaults to 10 and is bounded (FR-TOK-10)", () => {
    expect(loadConfig({}).TOKEN_RATE_LIMIT_MAX).toBe(10);
    expect(loadConfig({ TOKEN_RATE_LIMIT_MAX: "1000" }).TOKEN_RATE_LIMIT_MAX).toBe(1000);
    expect(() => loadConfig({ TOKEN_RATE_LIMIT_MAX: "0" })).toThrow(/TOKEN_RATE_LIMIT_MAX/);
  });
});

describe("runtimeDatabaseUrl (ADR 0007)", () => {
  const direct = "postgresql://u:p@direct.example/db";
  const pooled = "postgresql://u:p@pooled.example/db";

  it("prefers the pooled string and falls back to DATABASE_URL", () => {
    expect(
      runtimeDatabaseUrl(loadConfig({ DATABASE_URL: direct, DATABASE_URL_POOLED: pooled })),
    ).toBe(pooled);
    expect(runtimeDatabaseUrl(loadConfig({ DATABASE_URL: direct }))).toBe(direct);
    expect(runtimeDatabaseUrl(loadConfig({ DATABASE_URL_POOLED: pooled }))).toBe(pooled);
    expect(runtimeDatabaseUrl(loadConfig({}))).toBeUndefined();
  });

  it("rejects a pooled value that is not a URL", () => {
    expect(() => loadConfig({ DATABASE_URL_POOLED: "not a url" })).toThrow(/DATABASE_URL_POOLED/);
  });
});
