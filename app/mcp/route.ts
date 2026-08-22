import { createMcpHandler, withMcpAuth } from "mcp-handler";

import { registerMcpTools } from "../../src/mcp/server";
import { verifyMcpBearerToken } from "../../src/server/mcp-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const mcpHandler = createMcpHandler(
  (server) => {
    registerMcpTools(server);
  },
  {
    serverInfo: { name: "kr40", version: "0.5.0" },
    capabilities: { tools: {} },
  },
  {
    basePath: "/",
    disableSse: true,
    maxDuration: 60,
  },
);

const authenticatedMcpHandler = withMcpAuth(mcpHandler, verifyMcpBearerToken, { required: true });

async function noStore(request: Request): Promise<Response> {
  const response = await authenticatedMcpHandler(request);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("Pragma", "no-cache");
  headers.set("Vary", "Authorization");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const GET = noStore;
export const POST = noStore;
export const DELETE = noStore;
