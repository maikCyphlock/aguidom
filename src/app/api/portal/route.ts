import { database } from "@/lib/backend";
import { call } from "@/server/api";

/** Lo que hace una familia. La llave es su enlace personal, que viaja en los datos. */
export async function POST(request: Request) {
  const db = database();
  if (!db) return Response.json({ error: { message: "Sin base de datos" } }, { status: 503 });
  const { name, args } = await request.json().catch(() => ({}));
  return Response.json(await call(db, { role: "portal" }, String(name), args));
}
