import { serverBackend } from "@/lib/backend";
import { downloadMedia } from "@/lib/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Trae de Meta una foto, audio o documento, por pedazos. El permiso lo da la base
 * solo a un administrador y vence en 5 minutos.
 */
export async function POST(request: Request) {
  const { ticket, from = 0 } = await request.json().catch(() => ({}));
  const db = serverBackend();
  if (!db) return Response.json({ error: "WhatsApp no está conectado." }, { status: 503 });
  if (typeof ticket !== "string" || !/^[0-9a-f-]{36}$/i.test(ticket) || !Number.isSafeInteger(from) || from < 0) return Response.json({ error: "Archivo no válido." }, { status: 400 });
  try {
    const { data, error } = await db.rpc("read_media_ticket", { p_ticket: ticket });
    if (error) throw new Error(error.message);
    if (!data) return Response.json({ error: "El permiso venció. Ábrelo de nuevo." }, { status: 403 });
    const part = await downloadMedia(String(data), from);
    if (!part) return Response.json({ error: "Ya no está en WhatsApp." }, { status: 410 });
    // Nunca con el tipo que declara quien lo envió: el navegador no debe interpretarlo.
    return new Response(part.bytes, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-Total": String(part.total) } });
  } catch (error) {
    console.error("whatsapp:", error);
    return Response.json({ error: error instanceof RangeError ? error.message : "No pudimos abrir el archivo." }, { status: 502 });
  }
}
