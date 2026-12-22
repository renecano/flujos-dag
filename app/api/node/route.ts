import Anthropic from "@anthropic-ai/sdk";
import { checkAccess } from "@/lib/server/access";
import { errorResponse, nodeRequestSchema, runAgentWithClaude } from "@/lib/server/claude";

export const maxDuration = 300;

export async function POST(request: Request) {
  const denied = checkAccess(request);
  if (denied) return denied;
  const body = nodeRequestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: "Los datos del paso no son válidos o son demasiado largos.", permanent: true }, { status: 400 });
  }
  try {
    // Los reintentos los hace el motor del flujo, donde se pueden ver.
    return Response.json({ text: await runAgentWithClaude(body.data, new Anthropic({ maxRetries: 0 })) });
  } catch (error) {
    return errorResponse(error);
  }
}
