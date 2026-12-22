import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { checkAccess } from "@/lib/server/access";
import { errorResponse, planWithClaude } from "@/lib/server/claude";

export const maxDuration = 300;

const bodySchema = z.object({ description: z.string().trim().min(5).max(4000) });

export async function POST(request: Request) {
  const denied = checkAccess(request);
  if (denied) return denied;
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: "La descripción debe tener entre 5 y 4000 caracteres.", permanent: true }, { status: 400 });
  }
  try {
    return Response.json(await planWithClaude(body.data.description, new Anthropic()));
  } catch (error) {
    return errorResponse(error);
  }
}
