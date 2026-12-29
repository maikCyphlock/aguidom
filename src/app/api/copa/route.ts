import { serverBackend } from "@/lib/backend";

export const dynamic = "force-dynamic";

/** Lo que se ve de la copa. Sin base de datos, 503: la web muestra un ejemplo y lo dice. */
export async function GET() {
  const db = serverBackend();
  if (!db) return new Response(null, { status: 503 });
  const { data, error } = await db.rpc("copa_public");
  return error ? new Response(null, { status: 500 }) : Response.json(data, { headers: { "Cache-Control": "public, max-age=15" } });
}

/** Un club que quiere entrar o un comercio que quiere patrocinar. */
export async function POST(request: Request) {
  const db = serverBackend();
  if (!db) return Response.json({ error: { message: "Escríbenos por WhatsApp." } }, { status: 503 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response(null, { status: 415 });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  // Casilla trampa: una persona no la ve.
  if (body.web) return Response.json({ error: null });
  const { error } = await db.rpc("copa_request", body);
  return Response.json({ error }, { status: error ? 400 : 200 });
}
