import { database } from "@/lib/backend";
import { call } from "@/server/api";
import { adminOf } from "@/server/session";

/** Todo lo que hace el panel. Exige la sesión de un administrador. */
export async function POST(request: Request) {
  const db = database();
  if (!db) return Response.json({ error: { message: "Sin base de datos" } }, { status: 503 });
  // Un formulario de otra página no puede mandar JSON.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response(null, { status: 415 });
  const admin = await adminOf(db, request);
  if (!admin) return Response.json({ error: { message: "Tu sesión terminó. Vuelve a entrar.", code: "42501" } }, { status: 401 });
  const { name, args } = await request.json().catch(() => ({}));
  return Response.json(await call(db, { role: "admin", id: admin }, String(name), args));
}
