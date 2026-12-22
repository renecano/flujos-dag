import { createHash, timingSafeEqual } from "node:crypto";

type Env = Record<string, string | undefined>;

/** El modo real exige clave y código: sin código, cualquier visitante gastaría el saldo. */
export function liveModeEnabled(env: Env = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY && env.APP_ACCESS_CODE);
}

const digest = (text: string) => createHash("sha256").update(text).digest();

export function checkAccess(request: Request, env: Env = process.env): Response | null {
  if (!liveModeEnabled(env)) {
    return Response.json({ error: "Este servidor solo tiene modo demo.", permanent: true }, { status: 503 });
  }
  const given = request.headers.get("x-access-code") ?? "";
  if (!timingSafeEqual(digest(given), digest(env.APP_ACCESS_CODE!))) {
    return Response.json({ error: "El código de acceso no es correcto.", permanent: true }, { status: 401 });
  }
  return null;
}
