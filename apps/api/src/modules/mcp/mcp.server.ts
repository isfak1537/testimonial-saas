import { createMcpHandler, McpServer, type McpHttpHandler } from "@modelcontextprotocol/server";
import { principalFrom } from "./mcp.principal.js";
import { registerReadTools, type McpDeps } from "./mcp.tools.js";

export const MCP_SERVER_NAME = "testimonial-saas";
export const MCP_SERVER_VERSION = "1.0.0";

/**
 * FR-MCP-01. One fresh `McpServer` per HTTP request, built around the verified principal, so
 * nothing is shared between requests or tokens. The factory fails closed: no principal, no server.
 */
export function createMcpHttpHandler(deps: McpDeps): McpHttpHandler {
  return createMcpHandler(
    (ctx) => {
      const principal = principalFrom(ctx.authInfo);
      if (!principal) throw new Error("MCP request without a verified principal");
      const server = new McpServer({ name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION });
      registerReadTools(server, deps, principal);
      return server;
    },
    { legacy: "stateless", responseMode: "json" },
  );
}
