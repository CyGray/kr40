import {
  authorizationServerMetadata,
  getOAuthOrigin,
  oauthMetadataOptionsResponse,
  oauthMetadataResponse,
} from "@/src/server/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export function GET(request: Request): Response {
  try {
    return oauthMetadataResponse(authorizationServerMetadata(getOAuthOrigin(request)));
  } catch {
    return new Response(JSON.stringify({ error: "server_error" }), {
      status: 500,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
    });
  }
}

export function OPTIONS(): Response {
  return oauthMetadataOptionsResponse();
}
