import { serverBackend } from "@/lib/backend";
import { readWebhook, validSignature, validVerifyToken } from "@/lib/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Meta comprueba la dirección una vez, al configurarla. */
export function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  if (query.get("hub.mode") !== "subscribe" || !validVerifyToken(query.get("hub.verify_token"))) return new Response(null, { status: 403 });
  return new Response(query.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
}

/** Mensajes que llegan y cambios de estado de los enviados. */
export async function POST(request: Request) {
  const body = await request.text();
  const signature = request.headers.get("x-hub-signature-256");
  if (!validSignature(body, signature)) {
    console.warn("whatsapp: aviso rechazado, %s", signature ? "la firma no coincide (revisar WHATSAPP_APP_SECRET)" : "llegó sin firma");
    return new Response(null, { status: 401 });
  }
  const db = serverBackend();
  if (!db) return new Response(null, { status: 503 });
  try {
    const { messages, statuses, reactions } = readWebhook(JSON.parse(body));
    for (const m of messages) {
      const { error } = await db.rpc("receive_message", { p_external_id: m.id, p_phone: m.phone, p_name: m.name, p_body: m.body, p_at: m.at,
        p_kind: m.kind, p_media_id: m.mediaId, p_mime: m.mime, p_file_name: m.fileName });
      if (error) throw new Error(error.message);
    }
    for (const s of statuses) {
      const { error } = await db.rpc("update_message_status", { p_external_id: s.id, p_status: s.status, p_error: s.error });
      if (error) throw new Error(error.message);
    }
    for (const r of reactions) {
      const { error } = await db.rpc("react_message", { p_external_id: r.id, p_emoji: r.emoji });
      if (error) throw new Error(error.message);
    }
    console.info("whatsapp: aviso recibido, %d mensajes y %d estados", messages.length, statuses.length);
    return Response.json({ ok: true });
  } catch (error) {
    // Con un error Meta lo vuelve a mandar, y repetirlo no duplica nada.
    console.error("whatsapp:", error);
    return new Response(null, { status: 500 });
  }
}
