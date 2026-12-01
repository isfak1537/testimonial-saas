import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { HSTS_VALUE } from "../../src/http/security-headers.js";
import { createLogger } from "../../src/logger.js";
import { fakePrisma } from "../helpers/fake-prisma.js";
import { testConfig } from "../helpers/test-config.js";

function appFor(origin: string) {
  return createApp({
    config: testConfig({ APP_ORIGIN: origin }),
    logger: createLogger("silent"),
    prisma: fakePrisma(),
  });
}

describe("Strict-Transport-Security (SEC-03, I11)", () => {
  it("is sent on every response when the app origin is https", async () => {
    const app = appFor("https://app.example.com");
    for (const path of ["/api/v1/health", "/api/v1/does-not-exist", "/embed/nothing.js", "/mcp"]) {
      const res = await request(app).get(path);
      expect(res.headers["strict-transport-security"], path).toBe(HSTS_VALUE);
    }
  });

  it("is a one-year max-age without includeSubDomains or preload", () => {
    expect(HSTS_VALUE).toBe("max-age=31536000");
  });

  it.each(["http://localhost:3000", "http://127.0.0.1:3000"])(
    "is not sent when the origin is %s (local http)",
    async (origin) => {
      const res = await request(appFor(origin)).get("/api/v1/health");
      expect(res.status).toBe(200);
      expect(res.headers["strict-transport-security"]).toBeUndefined();
    },
  );
});
