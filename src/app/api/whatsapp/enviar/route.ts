import { serverBackend } from "@/lib/backend";
import { sendWhatsApp, whatsappReady } from "@/lib/whatsapp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** El panel pregunta si puede enviar o si toca hacerlo a mano. */
export const GET = () => Response.json({ connected: whatsappReady() });

/**
 * Envía un mensaje que el panel ya dejó en cola. No pide sesión porque solo recibe
 * su id: ponerlo en cola exige ser administrador, y cada uno se toma una sola vez.
 */
export async function POST(request: Request) {
  const { id } = await request.json().catch(() => ({}));
  const db = serverBackend();
  if (!db || !whatsappReady()) return Response.json({ error: "WhatsApp no está conectado." }, { status: 503 });
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Mensaje no válido." }, { status: 400 });

  const { data, error } = await db.rpc("claim_message", { p_id: id });
  if (error) {
    console.error("whatsapp:", error);
    return Response.json({ error: "No pudimos enviar el mensaje." }, { status: 502 });
  }
  const message = (data as { phone: string; body: string; template: string | null; params: string[] }[])[0];
  if (!message) return Response.json({ error: "Ese mensaje ya se envió." }, { status: 409 });

  let externalId: string | null = null;
  let reason: string | null = null;
  try {
    externalId = await sendWhatsApp(message);
  } catch (cause) {
    reason = (cause as Error).message;
    console.error("whatsapp:", cause);
  }
  const saved = await db.rpc("finish_message", { p_id: id, p_external_id: externalId, p_error: reason });
  if (saved.error) console.error("whatsapp:", saved.error);
  return reason ? Response.json({ error: "WhatsApp no aceptó el mensaje." }, { status: 502 }) : Response.json({ ok: true });
}
