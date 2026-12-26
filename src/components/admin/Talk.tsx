"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ActionDialog, text } from "./ActionDialog";
import { useAdmin } from "./AdminApp";
import { type Data, type Message, type Note, ask } from "./api";
import Bubble, { type Entry } from "./Bubble";
import Composer, { type Outgoing } from "./Composer";
import { fromToday, money, weekDay } from "./format";
import { keepFile, toggleKept } from "./media";
import { Field, Icon } from "./ui";
import { type Suggestion, whatsappNumber } from "./whatsapp";

const EVERY = 6_000;
/** Mensajes seguidos de la misma persona van pegados si pasó poco entre uno y otro. */
const TOGETHER = 5 * 60_000;
const FIELDS = "id, inbound, body, status, at, kind, mime, file_name, reaction, kept";

/** Conversación, notas y lo que ha pasado con la persona, en orden. */
export function Talk({ phone, suggestion }: { phone: string; suggestion: Suggestion | null }) {
  const { db, data, act, refresh } = useAdmin();
  const key = whatsappNumber(phone);
  const [loaded, setLoaded] = useState<{ messages: Message[]; notes: Note[] } | null>(null);
  const [outbox, setOutbox] = useState<Entry[]>([]);
  const [failed, setFailed] = useState(false);
  const [noting, setNoting] = useState(false);
  const log = useRef<HTMLOListElement>(null);
  const atEnd = useRef(true);
  const opened = useRef(Date.now());
  const unread = data.conversations.find((c) => c.phone === key)?.unread ?? 0;

  const load = useCallback(async () => {
    const [messages, notes] = await Promise.all([
      ask<Message[]>(db.from("messages").select(FIELDS).eq("phone", key).order("at", { ascending: false }).limit(100)),
      ask<Note[]>(db.from("person_notes").select("id, body, at").eq("phone", key).order("at", { ascending: false }).limit(50)),
    ]);
    return { messages, notes };
  }, [db, key]);

  useEffect(() => {
    let current = true;
    const run = () => load().then((next) => { if (current) { setLoaded(next); setFailed(false); } }, () => { if (current) setFailed(true); });
    void run();
    // Con la conversación abierta, lo nuevo y los "leído" aparecen solos.
    const timer = data.connected ? setInterval(() => { if (document.visibilityState === "visible") void run(); }, EVERY) : undefined;
    return () => { current = false; clearInterval(timer); };
  }, [load, data]);

  const newest = loaded?.messages[0];
  const known = data.conversations.find((c) => c.phone === key)?.last_message_at;
  useEffect(() => {
    if (newest?.inbound && known && Date.parse(newest.at) > Date.parse(known)) void refresh();
  }, [newest, known, refresh]);

  useEffect(() => {
    if (unread > 0) ask(db.rpc("mark_read", { p_phone: key })).then(refresh, () => {});
  }, [db, key, unread, refresh]);

  const items = loaded ? [...timeline(data, key, loaded.messages, loaded.notes), ...outbox] : [];
  const last = items[items.length - 1]?.id;
  const toEnd = useCallback(() => { if (log.current && atEnd.current) log.current.scrollTop = log.current.scrollHeight; }, []);
  // La caja se desplaza sola, salvo que alguien esté leyendo más arriba.
  useEffect(toEnd, [last, toEnd]);

  /** El mensaje se ve al instante y se confirma cuando WhatsApp lo acepta. */
  const send = async (out: Outgoing) => {
    const temp = `out-${Date.now()}`;
    const { file } = out;
    atEnd.current = true;
    if (file) keepFile(temp, file.file);
    setOutbox((all) => [...all, { id: temp, at: new Date().toISOString(), body: out.body, message: {
      id: temp, inbound: false, body: out.body, kind: file?.kind ?? "text", mime: file?.mime ?? null, file_name: file?.name ?? null, reaction: null, kept: false, status: "sending", at: new Date().toISOString(),
    } }]);
    try {
      const id = await ask<string>(db.rpc("queue_message", {
        p_phone: key, p_body: out.body, p_template: out.template?.key ?? null, p_params: out.template?.params ?? [],
        ...(file && { p_kind: file.kind, p_mime: file.mime, p_file_name: file.name }),
      }));
      if (file) keepFile(id, file.file);
      const form = new FormData();
      form.set("id", id);
      if (file) form.set("file", file.file, file.name);
      const response = await fetch("/api/whatsapp/enviar", file
        ? { method: "POST", body: form }
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "No pudimos enviar el mensaje.");
    } finally {
      const next = await load().catch(() => null);
      if (next) setLoaded(next);
      setOutbox((all) => all.filter((o) => o.id !== temp));
      void refresh();
    }
  };

  const keep = async (m: Message) => {
    if (await act(() => toggleKept(db, m), m.kept ? "Ya no se conserva" : "Guardado. No se borrará")) setLoaded(await load());
  };

  return (
    <div className="chat">
      {!loaded && <p className="adm-muted chat__empty" role="status">{failed ? "No pudimos cargar la conversación." : "Cargando…"}</p>}
      {loaded && (
        <ol className="chat__log" aria-label="Historia" ref={log} onScroll={(e) => {
          const box = e.currentTarget;
          atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
        }}>
          {items.length === 0 && <li className="chat__empty adm-muted">Todavía no hay mensajes.</li>}
          {items.map((item, i) => {
            const day = dayOf(item.at);
            const [before, after] = [items[i - 1], items[i + 1]];
            const first = !before || dayOf(before.at) !== day;
            return [
              first && <li key={`${day}-day`} className="chat__day">{dayLabel(day, data.today)}</li>,
              item.message
                ? <Bubble key={item.id} m={item.message} joined={!first && sameRun(before, item)} last={!after || dayOf(after.at) !== day || !sameRun(item, after)}
                    fresh={Date.parse(item.at) > opened.current} onGrow={toEnd} onKeep={keep} />
                : <li key={item.id} className="chat__event" data-note={item.icon === "edit"}><Icon name={item.icon!} /><span>{item.body}</span></li>,
            ];
          })}
        </ol>
      )}
      <Composer key={key} phone={key} suggestion={suggestion} onSend={send} onNote={() => setNoting(true)} />
      {noting && (
        <ActionDialog title="Nota" submit="Guardar" done="Nota guardada" onClose={() => setNoting(false)}
          work={(form) => ask(db.from("person_notes").insert({ phone: key, body: text(form, "body") }))}>
          <Field label="Solo la ves tú">{(a) => <textarea className="ag-field__input" {...a} name="body" required maxLength={1000} />}</Field>
        </ActionDialog>
      )}
    </div>
  );
}

const dayOf = (at: string) => new Date(at).toLocaleDateString("en-CA");

function dayLabel(day: string, today: string) {
  const near = fromToday(day, today);
  return near === "Hoy" || near === "Ayer" ? near : weekDay(day);
}

const sameRun = (a: Entry, b: Entry) =>
  Boolean(a.message && b.message && a.message.inbound === b.message.inbound && Date.parse(b.at) - Date.parse(a.at) < TOGETHER);

function timeline(data: Data, key: string, messages: Message[], notes: Note[]): Entry[] {
  const mine = data.prospects.filter((p) => whatsappNumber(p.phone) === key);
  const reps = new Set(data.subscriptions.filter((s) => whatsappNumber(s.phone) === key).map((s) => s.representative_id));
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
