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

export type Kind = "text" | "image" | "video" | "audio" | "document" | "sticker";
type Media = { kind: Kind; mediaId: string | null; mime: string | null; fileName: string | null };
export type Incoming = { id: string; phone: string; name: string; body: string; at: string } & Media;
export type StatusChange = { id: string; status: "sent" | "delivered" | "read" | "failed"; error: string | null };
export type Reaction = { id: string; emoji: string };

const FILES = ["image", "video", "audio", "document", "sticker"];

/* eslint-disable @typescript-eslint/no-explicit-any -- la forma la define Meta y se lee con cuidado */
function readBody(m: any): string {
  if (m.type === "location") {
    const { latitude, longitude, name } = m.location ?? {};
    return [name ?? "Ubicación", `https://www.google.com/maps?q=${latitude},${longitude}`].join("\n");
  }
  if (m.type === "contacts") {
    return (m.contacts ?? []).map((c: any) => ["Contacto", c.name?.formatted_name, ...(c.phones ?? []).map((p: any) => p.phone)].filter(Boolean).join("\n")).join("\n\n");
  }
  return m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title
    ?? m[m.type]?.caption ?? (FILES.includes(m.type) ? "" : "[Mensaje que no se puede mostrar aquí]");
}

export function readWebhook(payload: any): { messages: Incoming[]; statuses: StatusChange[]; reactions: Reaction[] } {
  const { phoneId } = env();
  const messages: Incoming[] = [];
  const statuses: StatusChange[] = [];
  const reactions: Reaction[] = [];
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
        if (!m?.id) continue;
        // Una reacción no es una respuesta que haya que atender: se pega al mensaje.
        if (m.type === "reaction") {
          if (m.reaction?.message_id) reactions.push({ id: m.reaction.message_id, emoji: m.reaction.emoji ?? "" });
          continue;
        }
        if (!m.from) {
          console.warn("whatsapp: mensaje ignorado, llegó sin teléfono (tipo %s)", m.type);
          continue;
        }
        const file = FILES.includes(m.type) ? m[m.type] : null;
        messages.push({
          id: m.id, phone: m.from,
          name: value.contacts?.find((c: any) => c.wa_id === m.from)?.profile?.name ?? "",
          body: readBody(m),
          at: new Date(Number(m.timestamp) * 1000).toISOString(),
          kind: file ? m.type : "text", mediaId: file?.id ?? null, mime: file?.mime_type ?? null, fileName: file?.filename ?? null,
        });
      }
      for (const s of value.statuses ?? []) {
        if (["sent", "delivered", "read", "failed"].includes(s?.status)) {
          statuses.push({ id: s.id, status: s.status, error: s.errors?.[0]?.title ?? null });
        }
      }
    }
  }
  return { messages, statuses, reactions };
}

const graph = (path: string) => `https://graph.facebook.com/${env().version}/${path}`;
const bearer = () => ({ Authorization: `Bearer ${env().token}` });

type Outgoing = { phone: string; body: string; template: string | null; params: string[]; kind?: Kind; mime?: string | null; file_name?: string | null };

function content({ body, template, params, kind = "text", mime, file_name }: Outgoing, mediaId: string | null) {
  if (template) {
    return { type: "template", template: {
      name: template, language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? "es" },
      ...(params.length > 0 && { components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] }),
    } };
  }
  if (kind === "text") return { type: "text", text: { body, preview_url: true } };
  return { type: kind, [kind]: {
    id: mediaId,
    // Solo el audio en Ogg sale como nota de voz.
    ...(kind === "audio" ? mime?.startsWith("audio/ogg") && { voice: true } : body && { caption: body }),
    ...(kind === "document" && file_name && { filename: file_name }),
  } };
}

/** Envía y devuelve el id de WhatsApp. Lanza un error con el motivo si Meta lo rechaza. */
export async function sendWhatsApp(message: Outgoing, mediaId: string | null = null): Promise<string> {
  const response = await fetch(graph(`${env().phoneId}/messages`), {
    method: "POST",
    headers: { ...bearer(), "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: message.phone, ...content(message, mediaId) }),
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => null);
  const id = result?.messages?.[0]?.id;
  if (!response.ok || !id) throw new Error(result?.error?.message ?? `WhatsApp respondió ${response.status}`);
  return id;
}

/** Deja un archivo en Meta y devuelve su id. */
export async function uploadMedia(file: Blob, mime: string, name: string): Promise<string> {
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", mime);
  form.set("file", new Blob([file], { type: mime }), name);
  const response = await fetch(graph(`${env().phoneId}/media`), { method: "POST", headers: bearer(), body: form, signal: AbortSignal.timeout(25_000) });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.id) throw new Error(result?.error?.message ?? `WhatsApp respondió ${response.status}`);
  return result.id;
}

export const PART = 3 * 1024 * 1024;
const MAX_FILE = 25 * 1024 * 1024;

/** Un pedazo de un archivo de Meta, desde el byte `from`. Null si Meta ya lo borró. */
export async function downloadMedia(mediaId: string, from: number): Promise<{ bytes: ArrayBuffer; total: number } | null> {
  const info = await fetch(graph(encodeURIComponent(mediaId)), { headers: bearer(), signal: AbortSignal.timeout(10_000) });
  if (info.status === 400 || info.status === 404) return null;
  const { url, file_size } = await info.json().catch(() => ({}));
  if (!info.ok || !url) throw new Error(`WhatsApp respondió ${info.status}`);
  if (Number(file_size) > MAX_FILE) throw new RangeError("El archivo es demasiado pesado para verlo aquí.");
  const response = await fetch(url, { headers: { ...bearer(), Range: `bytes=${from}-${from + PART - 1}` }, signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error(`WhatsApp respondió ${response.status}`);
  const all = await response.arrayBuffer();
  // Si Meta no entiende el pedazo, manda todo y se corta aquí.
  if (response.status !== 206) return { bytes: all.slice(from, from + PART), total: all.byteLength };
  return { bytes: all, total: Number(response.headers.get("content-range")?.split("/")[1]) || Number(file_size) };
}
