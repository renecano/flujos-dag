import { liveModeEnabled } from "@/lib/server/access";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ live: liveModeEnabled() });
}
