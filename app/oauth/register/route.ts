import { handleGeminiRegistration } from "@/src/server/oauth/registration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export function POST(request: Request): Promise<Response> {
  return handleGeminiRegistration(request);
}
