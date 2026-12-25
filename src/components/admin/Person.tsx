"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActionDialog, text } from "./ActionDialog";
import { useAdmin } from "./AdminApp";
import { type Data, type Message, type Note, type Subscription, ask } from "./api";
import { fromToday, money, shortDate } from "./format";
import { Avatar, Badge, BillingBadge, Field, Icon, type IconName } from "./ui";
import { type Suggestion, familyMessage, manualLink, whatsappNumber } from "./whatsapp";

/** Todas las suscripciones de quien tiene ese WhatsApp. */
export const familyOf = (data: Data, phone: string) =>
  data.subscriptions.filter((s) => whatsappNumber(s.phone) === whatsappNumber(phone));

export function personName(data: Data, phone: string) {
  const key = whatsappNumber(phone);
  return familyOf(data, key)[0]?.representative_name
    ?? data.prospects.find((p) => whatsappNumber(p.phone) === key)?.full_name
    ?? data.conversations.find((c) => c.phone === key)?.name
    ?? `+${key}`;
}

/** Cabecera común de una persona, con el botón para volver a la lista. */
export const PersonHead = ({ name, sub, back, onBack, children }: { name: string; sub: string; back: string; onBack: () => void; children?: ReactNode }) => (
  <>
    <button className="ag-button ag-button--plain crm-back" onClick={onBack}><Icon name="back" />{back}</button>
    <div className="adm-person">
      <Avatar name={name} />
      <div><h2>{name}</h2><p className="adm-muted">{sub}</p></div>
      {children}
    </div>
  </>
);

/** Familia ya inscrita, o alguien que solo ha escrito. */
export function Family({ phone, back, onBack }: { phone: string; back: string; onBack: () => void }) {
  const { data } = useAdmin();
  const family = familyOf(data, phone);
  return (
    <section className="adm-card crm-person" aria-label={personName(data, phone)}>
      <PersonHead name={personName(data, phone)} sub={`+${whatsappNumber(phone)}`} back={back} onBack={onBack} />
      {family.length > 0 && (
        <ul className="adm-chips" aria-label="Atletas">
          {family.map((s) => <li key={s.id} className="adm-chip"><span>{s.athlete_name}</span><BillingBadge state={s.billing_state} /></li>)}
        </ul>
      )}
      <Talk phone={phone} suggestion={familyMessage(data, family)} />
    </section>
  );
}

/** Conversación, notas y lo que ha pasado con la persona, en orden. */
export function Talk({ phone, suggestion }: { phone: string; suggestion: Suggestion | null }) {
  const { db, data, refresh } = useAdmin();
  const key = whatsappNumber(phone);
  const [loaded, setLoaded] = useState<{ messages: Message[]; notes: Note[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [noting, setNoting] = useState(false);
  const end = useRef<HTMLLIElement>(null);
  const unread = data.conversations.find((c) => c.phone === key)?.unread ?? 0;

  useEffect(() => {
    let current = true;
    Promise.all([
      ask<Message[]>(db.from("messages").select("id, inbound, body, status, at").eq("phone", key).order("at", { ascending: false }).limit(100)),
      ask<Note[]>(db.from("person_notes").select("id, body, at").eq("phone", key).order("at", { ascending: false }).limit(50)),
    ]).then(([messages, notes]) => { if (current) { setLoaded({ messages, notes }); setFailed(false); } }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [db, key, data]);

  useEffect(() => {
    if (unread > 0) ask(db.rpc("mark_read", { p_phone: key })).then(refresh, () => {});
  }, [db, key, unread, refresh]);

  const items = loaded ? timeline(data, key, loaded.messages, loaded.notes) : [];
  const last = items[items.length - 1]?.id;
  // La caja se desplaza sola, sin mover el resto de la página.
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [last]);

  return (
    <>
      {!loaded && <p className="adm-muted" role="status">{failed ? "No pudimos cargar la conversación." : "Cargando…"}</p>}
      {items.length > 0 && (
        <ol className="crm-talk" aria-label="Historia">
          {items.map((item) => <Item key={item.id} item={item} today={data.today} />)}
          <li ref={end} aria-hidden="true" />
        </ol>
      )}
      <Composer key={key} phone={key} suggestion={suggestion} />
      <button className="ag-button ag-button--plain crm-note" onClick={() => setNoting(true)}><Icon name="edit" />Agregar nota</button>
      {noting && (
        <ActionDialog title="Nota" submit="Guardar" done="Nota guardada" onClose={() => setNoting(false)}
          work={(form) => ask(db.from("person_notes").insert({ phone: key, body: text(form, "body") }))}>
          <Field label="Solo la ves tú">{(a) => <textarea className="ag-field__input" {...a} name="body" required maxLength={1000} />}</Field>
        </ActionDialog>
      )}
    </>
  );
}

type Entry = { id: string; at: string; icon?: IconName; body: string; message?: Message };

function timeline(data: Data, key: string, messages: Message[], notes: Note[]): Entry[] {
  const mine = data.prospects.filter((p) => whatsappNumber(p.phone) === key);
  const reps = new Set(familyOf(data, key).map((s) => s.representative_id));
  const RESULT = { pending: "por revisar", approved: "aprobado", rejected: "rechazado" };
  const entries: Entry[] = [
    ...messages.map((m) => ({ id: m.id, at: m.at, body: m.body, message: m })),
    ...notes.map((n) => ({ id: n.id, at: n.at, icon: "edit" as const, body: n.body })),
    ...mine.flatMap((p) => {
      const source = data.sources.find((s) => s.id === p.source_id)?.label;
      return [
        { id: `${p.id}-in`, at: p.created_at, icon: "plus" as const, body: `Preguntó por el club${source ? ` (${source})` : ""}` },
        ...(p.closed_at ? [{ id: `${p.id}-out`, at: p.closed_at, icon: p.status === "enrolled" ? "check" as const : "x" as const,
          body: p.status === "enrolled" ? `Se inscribió ${p.athlete_name}` : `No siguió: ${p.lost_reason}` }] : []),
      ];
    }),
    ...[...data.pending, ...data.history].filter((y) => reps.has(y.representative_id)).map((y) => (
      { id: y.id, at: y.submitted_at, icon: "cash" as const, body: `Pago de ${money(y.paid_amount, y.paid_currency)} ${RESULT[y.status]}` }
    )),
  ];
  return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const STATUS: Record<Message["status"], string> = {
  received: "", queued: "Enviando", sending: "Enviando", sent: "Enviado", delivered: "Entregado", read: "Leído", failed: "No se envió",
};

function Item({ item, today }: { item: Entry; today: string }) {
  const { message: m } = item;
  const at = new Date(item.at);
  const day = at.toLocaleDateString("en-CA");
  const when = `${day === today ? "" : `${shortDate(day)}, `}${at.toLocaleTimeString("es-VE", { hour: "numeric", minute: "2-digit" })}`;
  if (!m) return <li className="crm-event"><Icon name={item.icon!} /><span>{item.body}</span><time dateTime={item.at}>{fromToday(day, today)}</time></li>;
  return (
    <li className={`crm-bubble${m.inbound ? "" : " crm-bubble--out"}`}>
      <span className="adm-sr">{m.inbound ? "Te escribió:" : "Escribiste:"}</span>
      {m.body}
      <small data-failed={m.status === "failed"}>{when}{!m.inbound && ` · ${STATUS[m.status]}`}</small>
    </li>
  );
}

const DAY = 24 * 60 * 60 * 1000;

/** Con WhatsApp conectado envía desde aquí; si no, lo abre con el texto y pregunta si se envió. */
function Composer({ phone, suggestion }: { phone: string; suggestion: Suggestion | null }) {
  const { db, data, busy, act } = useAdmin();
  const [draft, setDraft] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const inboundAt = data.conversations.find((c) => c.phone === phone)?.last_inbound_at;
  const recent = Boolean(inboundAt && Date.now() - Date.parse(inboundAt) < DAY);
  // Mientras no se escriba nada, sigue a la sugerencia. Si te acaban de escribir, se contesta desde cero.
  const suggested = recent ? "" : suggestion?.body ?? "";
  const body = draft ?? suggested;
  const template = suggestion && body === suggestion.body && data.templates.find((t) => t.key === suggestion.key && t.meta_name) ? suggestion : null;
  const direct = data.connected && (recent || template !== null);

  if (asking) {
    return (
      <div className="adm-ask" role="group" aria-label="¿Enviaste el mensaje?">
        <strong>¿Enviaste el mensaje?</strong>
        <div className="adm-actions adm-actions--fill">
          <button className="ag-button" onClick={() => setAsking(false)}>No</button>
          <button className="ag-button ag-button--primary" disabled={busy} onClick={async () => {
            if (await act(() => ask(db.rpc("log_manual_message", { p_phone: phone, p_body: body })), "Anotado en su historia")) { setAsking(false); setDraft(""); }
          }}>Sí</button>
        </div>
      </div>
    );
  }

  const send = async () => {
    const ok = await act(async () => {
      const id = await ask<string>(db.rpc("queue_message", { p_phone: phone, p_body: body, p_template: template?.key ?? null, p_params: template?.params ?? [] }));
      const response = await fetch("/api/whatsapp/enviar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "No pudimos enviar el mensaje.");
    }, "Mensaje enviado");
    if (ok) setDraft("");
  };

  return (
    <div className="crm-composer">
      <textarea className="ag-field__input" aria-label="Mensaje" placeholder="Escribe un mensaje" maxLength={4000} value={body} onChange={(e) => setDraft(e.target.value)} />
      {!body.trim()
        ? <button className="ag-button ag-button--primary ag-button--block" disabled><Icon name="chat" />{data.connected ? "Enviar" : "Abrir WhatsApp"}</button>
        : direct
          ? <button className="ag-button ag-button--primary ag-button--block" disabled={busy} onClick={send}><Icon name="chat" />Enviar</button>
          : <a className="ag-button ag-button--primary ag-button--block" href={manualLink(phone, body)} target="_blank" rel="noopener" onClick={() => setAsking(true)}><Icon name="chat" />Abrir WhatsApp</a>}
      {data.connected && !direct && body.trim() && <p className="adm-muted">Hace más de 24 horas que no te escribe, así que este va desde tu teléfono.</p>}
    </div>
  );
}

/** Cómo está la familia, de lo más urgente a lo menos. */
export type FamilyState = "debt" | "due" | "paused" | "left" | "ok";
export function familyState(subs: Subscription[]): FamilyState {
  const active = subs.filter((s) => s.status === "active");
  if (active.some((s) => s.billing_state === "overdue" && !s.has_pending_payment)) return "debt";
  if (active.some((s) => ["due_soon", "grace"].includes(s.billing_state) && !s.has_pending_payment)) return "due";
  if (active.length > 0) return "ok";
  return subs.some((s) => s.status === "paused") ? "paused" : "left";
}
export const FamilyBadge = ({ state }: { state: FamilyState }) => ({
  debt: <Badge value={["danger", "alert", "Debe"]} />,
  due: <Badge value={["warning", "clock", "Le toca pagar"]} />,
  paused: <Badge value={["", "pause", "En pausa"]} />,
  left: <Badge value={["", "x", "Se fue"]} />,
  ok: <Badge value={["success", "check", "Al día"]} />,
})[state];
