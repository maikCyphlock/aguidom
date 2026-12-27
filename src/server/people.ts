import { type Settings, addDays, isDay, today } from "./billing";
import { type Row, RuleError, type Tx } from "./d1";

// CRM: interesados y conversaciones. La persona se reconoce por su WhatsApp, así
// su historia sigue siendo la misma cuando pasa a ser representante.

const now = () => new Date().toISOString();
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const settingsOf = async (tx: Tx) => (await tx.first<Settings>("select * from settings"))!;
type Args = Record<string, unknown>;

/** Mismo criterio que whatsappNumber() en el panel: 0412 1234567 -> 584121234567. */
export function phoneKey(phone: unknown) {
  const digits = String(phone ?? "").replace(/\D/g, "").replace(/^00/, "");
  if (digits.startsWith("0")) return `58${digits.slice(1)}`;
  return digits.length === 10 && digits.startsWith("4") ? `58${digits}` : digits;
}

type Prospect = { id: string; status: string; trial_on: string | null };
async function open(tx: Tx, prospectId: unknown) {
  const p = await tx.first<Prospect>("select * from prospects where id = ?", prospectId);
  if (p?.status !== "open") throw new RuleError("Este interesado ya no está abierto");
  return p;
}
/** Después de escribirle toca esperar a la prueba o unos días. */
const contacted = (p: Prospect, settings: Settings) => {
  const day = today(settings.timezone);
  return { contacted_on: day, follow_up_on: p.trial_on && p.trial_on >= day ? addDays(p.trial_on, 1) : addDays(day, settings.follow_up_days) };
};

export async function scheduleTrial(tx: Tx, prospectId: unknown, trialOn: unknown) {
  const day = today((await settingsOf(tx)).timezone);
  if (!isDay(trialOn) || trialOn < day) throw new RuleError("La clase de prueba tiene que ser hoy o después");
  const p = await open(tx, prospectId);
  // La víspera, para recordarla.
  const eve = addDays(trialOn, -1);
  tx.update("prospects", p.id, { trial_on: trialOn, follow_up_on: eve > day ? eve : day });
}
export async function markContacted(tx: Tx, prospectId: unknown) {
  const p = await open(tx, prospectId);
  tx.update("prospects", p.id, contacted(p, await settingsOf(tx)));
}
export async function closeProspect(tx: Tx, prospectId: unknown, reason: unknown) {
  if (!text(reason)) throw new RuleError("Indica por qué no se inscribió");
  const p = await open(tx, prospectId);
  tx.update("prospects", p.id, { status: "lost", lost_reason: text(reason), closed_at: now() });
}
export async function reopenProspect(tx: Tx, prospectId: unknown) {
  const p = await tx.first<Prospect>("select * from prospects where id = ?", prospectId);
  if (p?.status !== "lost") throw new RuleError("Solo se puede retomar a quien no se inscribió");
  const day = today((await settingsOf(tx)).timezone);
  tx.update("prospects", p.id, { status: "open", lost_reason: null, closed_at: null, trial_on: p.trial_on && p.trial_on >= day ? p.trial_on : null, follow_up_on: day });
}

/** Escribirle a alguien mueve su próximo seguimiento, venga de donde venga el mensaje. */
export async function noteContact(tx: Tx, key: string) {
  const settings = await settingsOf(tx);
  for (const p of await tx.all<Prospect>("select * from prospects where status = 'open' and phone_key = ?", key)) tx.update("prospects", p.id, contacted(p, settings));
}

/** Quien escribe vuelve a tocar hoy; si no está en ninguna lista, entra como interesado cuando `add` lo permite. */
async function knock(tx: Tx, key: string, add: { name: string; phone: string; source: string; again: boolean } | null) {
  const day = today((await settingsOf(tx)).timezone);
  const known = await tx.all<Prospect>("select * from prospects where phone_key = ?", key);
  const live = known.filter((p) => p.status === "open");
  for (const p of live) tx.update("prospects", p.id, { follow_up_on: day });
  if (!add || live.length > 0 || (known.length > 0 && !add.again)) return;
  if (await tx.first("select 1 from representatives where phone_key = ?", key)) return;
  const source = await tx.first<{ id: string }>("select id from lead_sources where label = ?", add.source);
  tx.insert("prospects", { id: crypto.randomUUID(), full_name: add.name, phone: add.phone, phone_key: key, source_id: source?.id ?? null, follow_up_on: day, created_at: now() });
}

/** Formulario de la web. Quien ya está en la lista suma una nota y vuelve a tocar escribirle. */
export async function addWebProspect(tx: Tx, a: Args) {
  const key = phoneKey(a.p_phone);
  if (!/^\d{7,15}$/.test(key)) return;
  await knock(tx, key, { name: text(a.p_name), phone: text(a.p_phone), source: "Página web", again: true });
  tx.insert("person_notes", { id: crypto.randomUUID(), phone: key, body: `Desde la web: ${a.p_message}`, at: now() });
}

// Mensajes ------------------------------------------------------------------

const KINDS: Record<string, string> = { image: "Foto", video: "Video", audio: "Audio", document: "Documento", sticker: "Sticker" };
/** Lo que se ve en la lista de conversaciones. */
const preview = (kind: string, body: unknown, fileName: unknown) =>
  [KINDS[kind], text(body) || (kind === "document" ? text(fileName) : "")].filter(Boolean).join(": ").slice(0, 200);

function touch(tx: Tx, key: string, name: unknown, body: string, inbound: boolean, at: string) {
  tx.write(`insert into conversations as c (phone, name, unread, last_body, last_message_at, last_inbound_at) values (?1, ?2, ?3, ?4, ?5, ?6)
    on conflict (phone) do update set
      name = coalesce(excluded.name, c.name),
      unread = case when ?3 then c.unread + 1 else 0 end,
      last_body = case when excluded.last_message_at >= c.last_message_at then excluded.last_body else c.last_body end,
      last_message_at = max(c.last_message_at, excluded.last_message_at),
      last_inbound_at = max(coalesce(c.last_inbound_at, excluded.last_inbound_at), coalesce(excluded.last_inbound_at, c.last_inbound_at))`,
  key, text(name) || null, inbound, body, at, inbound ? at : null);
}

/** Mensaje que llega de WhatsApp. False si ya se había guardado. */
export async function receiveMessage(tx: Tx, a: Args) {
  const key = phoneKey(a.p_phone);
  if (await tx.first("select 1 from messages where external_id = ?", a.p_external_id)) return false;
  const kind = String(a.p_kind ?? "text");
  const at = new Date(String(a.p_at)).toISOString();
  touch(tx, key, a.p_name, preview(kind, a.p_body, a.p_file_name), true, at);
  tx.insert("messages", { id: crypto.randomUUID(), phone: key, inbound: 1, body: String(a.p_body ?? ""), status: "received", external_id: a.p_external_id, at,
    kind, media_id: a.p_media_id, mime: a.p_mime, file_name: a.p_file_name });
  const auto = (await settingsOf(tx)).auto_prospects;
  await knock(tx, key, auto ? { name: text(a.p_name) || `+${key}`, phone: `+${key}`, source: "WhatsApp", again: false } : null);
  return true;
}

/** Deja un mensaje listo para que el servidor lo envíe. */
export async function queueMessage(tx: Tx, a: Args) {
  const key = phoneKey(a.p_phone);
  const kind = String(a.p_kind ?? "text");
  if (kind === "text" && !text(a.p_body)) throw new RuleError("El mensaje está vacío");
  const talk = await tx.first<{ last_inbound_at: string | null }>("select last_inbound_at from conversations where phone = ?", key);
  let template: string | null = null;
  if (!talk?.last_inbound_at || Date.parse(talk.last_inbound_at) <= Date.now() - 864e5) {
    if (kind !== "text") throw new RuleError("Pasaron más de 24 horas desde su último mensaje. Envía el archivo desde tu teléfono.");
    template = (await tx.first<{ meta_name: string | null }>("select meta_name from message_templates where key = ?", a.p_template))?.meta_name ?? null;
    if (!template) throw new RuleError("Pasaron más de 24 horas desde su último mensaje. Envíalo a mano o usa un mensaje aprobado por Meta.");
  }
  const id = crypto.randomUUID();
  touch(tx, key, null, preview(kind, a.p_body, a.p_file_name), false, now());
  tx.insert("messages", { id, phone: key, inbound: 0, body: text(a.p_body), status: "queued", template, params: JSON.stringify(a.p_params ?? []), at: now(), kind, mime: a.p_mime, file_name: a.p_file_name });
  return id;
}

/** El servidor toma el mensaje una sola vez: repetir el pedido no lo envía dos veces. */
export async function claimMessage(tx: Tx, messageId: unknown) {
  const m = await tx.first<Row>("select phone, body, template, params, kind, mime, file_name from messages where id = ? and status = 'queued'", messageId);
  if (!m) return [];
  tx.update("messages", String(messageId), { status: "sending" });
  return [{ ...m, params: JSON.parse(m.params as string) }];
}
export async function finishMessage(tx: Tx, a: Args) {
  const m = await tx.first<{ phone: string }>("select phone from messages where id = ? and status = 'sending'", a.p_id);
  if (!m) return;
  tx.update("messages", String(a.p_id), { status: a.p_error ? "failed" : "sent", external_id: a.p_external_id, error: a.p_error, media_id: a.p_media_id });
  if (!a.p_error) await noteContact(tx, m.phone);
}

const ORDER = ["received", "queued", "sending", "sent", "delivered", "read", "failed"];
/** Entregado, leído o fallido. Los avisos pueden llegar desordenados: nunca retrocede. */
export async function updateMessageStatus(tx: Tx, a: Args) {
  const next = String(a.p_status);
  const m = await tx.first<{ id: string; status: string }>("select id, status from messages where external_id = ? and not inbound", a.p_external_id);
  if (!m || !["sent", "delivered", "read", "failed"].includes(next) || ORDER.indexOf(next) <= ORDER.indexOf(m.status)) return;
  if (next === "failed" && ["delivered", "read"].includes(m.status)) return;
  tx.update("messages", m.id, { status: next, error: a.p_error });
}
export async function reactMessage(tx: Tx, a: Args) {
  tx.write("update messages set reaction = ? where external_id = ?", a.p_emoji || null, a.p_external_id);
}

/** Mensaje que se envió a mano desde WhatsApp y que alguien confirma en el panel. */
export async function logManualMessage(tx: Tx, a: Args) {
  const key = phoneKey(a.p_phone);
  if (!text(a.p_body)) throw new RuleError("El mensaje está vacío");
  touch(tx, key, null, text(a.p_body).slice(0, 200), false, now());
  tx.insert("messages", { id: crypto.randomUUID(), phone: key, inbound: 0, body: text(a.p_body), status: "sent", at: now() });
  await noteContact(tx, key);
}
export async function markRead(tx: Tx, phone: unknown) {
  tx.write("update conversations set unread = 0 where phone = ?", phoneKey(phone));
}

// Archivos ------------------------------------------------------------------
// La base guarda solo el id. El archivo vive en Meta y se pide al abrirlo; aquí
// queda lo que el club decide conservar, de a 1 MB como máximo.

/** Permiso de 5 minutos para que el servidor traiga un archivo de Meta. */
export async function openMedia(tx: Tx, messageId: unknown) {
  if (!(await tx.first("select 1 from messages where id = ? and media_id is not null", messageId))) throw new RuleError("Ese archivo ya no está disponible.");
  const ticket = crypto.randomUUID();
  tx.write("delete from media_tickets where expires_at < ?", now());
  tx.insert("media_tickets", { id: ticket, message_id: messageId, expires_at: new Date(Date.now() + 5 * 60_000).toISOString() });
  return ticket;
}
export async function readMediaTicket(tx: Tx, ticket: unknown) {
  return (await tx.first<{ media_id: string }>("select m.media_id from media_tickets t join messages m on m.id = t.message_id where t.id = ? and t.expires_at > ?", ticket, now()))?.media_id ?? null;
}
/** Conserva el archivo de un mensaje. Sin datos, deja de conservarlo. */
export async function keepMedia(tx: Tx, messageId: unknown, base64: unknown) {
  if (!(await tx.first("select 1 from messages where id = ? and kind <> 'text'", messageId))) throw new RuleError("Ese mensaje no tiene archivo.");
  tx.update("messages", String(messageId), { kept: base64 ? 1 : 0 });
  if (!base64) return tx.write("delete from kept_media where message_id = ?", messageId);
  if (String(base64).length > 1_400_000) throw new RuleError("Pesa más de 1 MB. Descárgalo a tu teléfono.");
  tx.write("insert into kept_media (message_id, data) values (?, ?) on conflict (message_id) do nothing", messageId, base64);
}
export const readKeptMedia = async (tx: Tx, messageId: unknown) =>
  (await tx.first<{ data: string }>("select data from kept_media where message_id = ?", messageId))?.data ?? null;
