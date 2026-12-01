import request from "supertest";
import { expect } from "vitest";

// NFR-01: JSON-RPC replies are arbitrary JSON that each test narrows by assertion, so one named
// alias stands in for `any` instead of a type per tool.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

type App = Parameters<typeof request>[0];
let nextId = 1000;

/** One stateless JSON-RPC POST to `/mcp`, the way an MCP client sends it. */
export function mcpRpc(app: App, token: string | null, method: string, params: object = {}) {
  const req = request(app)
    .post("/mcp")
    .set("Accept", "application/json, text/event-stream")
    .set("MCP-Protocol-Version", "2025-11-25");
  if (token !== null) req.set("Authorization", `Bearer ${token}`);
  return req.send({ jsonrpc: "2.0", id: nextId++, method, params });
}

/** The JSON-RPC message from a JSON or single-event SSE response. */
export function mcpMessage(res: request.Response): { result?: Json; error?: Json } {
  if (res.body && Object.keys(res.body).length > 0) return res.body;
  const data = /^data: (.*)$/m.exec(res.text)?.[1];
  return data ? JSON.parse(data) : {};
}

export interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
  structuredContent?: Json;
}

export async function mcpCall(app: App, token: string, name: string, args: object = {}) {
  const res = await mcpRpc(app, token, "tools/call", { name, arguments: args });
  expect(res.status).toBe(200);
  return mcpMessage(res).result as ToolResult;
}

export const toolErrorCode = (r: ToolResult): string => JSON.parse(r.content[0]!.text).code;
