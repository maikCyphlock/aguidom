import { createHmac, timingSafeEqual } from "node:crypto";

// Conexión con la API oficial de WhatsApp (Meta). Sin estas variables el panel
// sigue funcionando y los mensajes se envían a mano.
const env = () => ({
  token: process.env.WHATSAPP_TOKEN,
  phoneId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  secret: process.env.WHATSAPP_APP_SECRET,
  verify: process.env.WHATSAPP_VERIFY_TOKEN,
  version: process.env.WHATSAPP_API_VERSION ?? "v26.0",
});

export const whatsappReady = () => {
  const { token, phoneId, secret } = env();
  return Boolean(token && phoneId && secret);
};

const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Meta firma cada aviso con la clave de la app. Sin firma válida, se ignora. */
export function validSignature(body: string, header: string | null) {
  const { secret } = env();
  if (!secret || !header) return false;
  return same(header, `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
}

export function validVerifyToken(token: string | null) {
  const { verify } = env();
  return Boolean(verify && token && same(token, verify));
}

export type Incoming = { id: string; phone: string; name: string; body: string; at: string };
export type StatusChange = { id: string; status: "sent" | "delivered" | "read" | "failed"; error: string | null };

const MEDIA: Record<string, string> = {
  image: "[Foto]", video: "[Video]", audio: "[Audio]", document: "[Documento]", sticker: "[Sticker]", location: "[Ubicación]", contacts: "[Contacto]",
};

/* eslint-disable @typescript-eslint/no-explicit-any -- la forma la define Meta y se lee con cuidado */
export function readWebhook(payload: any): { messages: Incoming[]; statuses: StatusChange[] } {
  const { phoneId } = env();
  const messages: Incoming[] = [];
  const statuses: StatusChange[] = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value;
      // Una misma app puede tener otros números.
      if (change?.field !== "messages") continue;
      if (value?.metadata?.phone_number_id !== phoneId) {
        console.warn("whatsapp: aviso ignorado, es de otro número (id %s)", value?.metadata?.phone_number_id);
        continue;
      }
      for (const m of value.messages ?? []) {
        // Las reacciones no son una respuesta que haya que atender.
        if (!m?.id || m.type === "reaction") continue;
        if (!m.from) {
          console.warn("whatsapp: mensaje ignorado, llegó sin teléfono (tipo %s)", m.type);
          continue;
        }
        const caption = m[m.type]?.caption;
        const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
        messages.push({
          id: m.id, phone: m.from,
          name: value.contacts?.find((c: any) => c.wa_id === m.from)?.profile?.name ?? "",
          body: text ?? [MEDIA[m.type] ?? "[Mensaje que no se puede mostrar aquí]", caption].filter(Boolean).join(" "),
          at: new Date(Number(m.timestamp) * 1000).toISOString(),
        });
      }
      for (const s of value.statuses ?? []) {
        if (["sent", "delivered", "read", "failed"].includes(s?.status)) {
          statuses.push({ id: s.id, status: s.status, error: s.errors?.[0]?.title ?? null });
        }
      }
    }
  }
  return { messages, statuses };
}

type Outgoing = { phone: string; body: string; template: string | null; params: string[] };

/** Envía y devuelve el id de WhatsApp. Lanza un error con el motivo si Meta lo rechaza. */
export async function sendWhatsApp({ phone, body, template, params }: Outgoing): Promise<string> {
  const { token, phoneId, version } = env();
  const content = template
    ? { type: "template", template: {
        name: template, language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? "es" },
        ...(params.length > 0 && { components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] }),
      } }
    : { type: "text", text: { body, preview_url: true } };
  const response = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: phone, ...content }),
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => null);
  const id = result?.messages?.[0]?.id;
  if (!response.ok || !id) throw new Error(result?.error?.message ?? `WhatsApp respondió ${response.status}`);
  return id;
}
