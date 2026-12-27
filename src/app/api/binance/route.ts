import { serverBackend } from "@/lib/backend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Trae lo recibido en Binance y aprueba lo que coincide. Es público porque no
 * recibe nada: la base decide el turno y qué pago es de quién.
 */
export async function POST() {
  const { BINANCE_PUENTE_URL: url, BINANCE_PUENTE_CLAVE: password } = process.env;
  const db = serverBackend();
  if (!db || !url || !password) return Response.json({ approved: 0 }, { status: 503 });
  try {
    const turn = await db.rpc("claim_binance_sync");
    if (turn.error) throw new Error(turn.error.message);
    if (!turn.data) return Response.json({ approved: 0, wait: true });
    const response = await fetch(`${url}?desde=${Date.parse(turn.data as string)}`, {
      headers: { authorization: `Bearer ${password}` }, cache: "no-store", signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error(`El puente respondió ${response.status}`);
    const { data, error } = await db.rpc("save_binance", { p_received: await response.json() });
    if (error) throw new Error(error.message);
    return Response.json({ approved: data });
  } catch (error) {
    console.error("binance:", error);
    return Response.json({ approved: 0 }, { status: 502 });
  }
}
