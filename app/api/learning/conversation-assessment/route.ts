import { handlePwaAssessment } from "../_assessment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: Request): Promise<Response> {
  return handlePwaAssessment(request, false);
}
