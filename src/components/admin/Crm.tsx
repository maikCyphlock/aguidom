"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "./AdminApp";
import { type Conversation, type Data, type Subscription, ask } from "./api";
import { fromToday, matches } from "./format";
import { Family, FamilyBadge, type FamilyState, familyOf, familyState, personName } from "./Person";
import Prospects, { ProspectDetail } from "./Prospects";
import { Talk } from "./Talk";
import { Avatar, Empty, Icon, Input, Tabs } from "./ui";
import { familyMessage, prospectMessage, whatsappNumber } from "./whatsapp";

type Section = "talks" | "prospects" | "families";
const EVERY = 20_000;

export default function Crm() {
  const { db, data, refresh } = useAdmin();
  const unread = data.conversations.filter((c) => c.unread > 0).length;
  const [section, setSection] = useState<Section>(unread > 0 ? "talks" : "prospects");
  const newest = data.conversations[0]?.last_message_at;

  // Pregunta solo por el último mensaje y recarga si hay uno nuevo.
  useEffect(() => {
    if (!data.connected) return;
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      const rows = await ask<{ last_message_at: string }[]>(
        db.from("conversations").select("last_message_at").order("last_message_at", { ascending: false }).limit(1),
      ).catch(() => null);
      if (rows?.[0] && rows[0].last_message_at !== newest) void refresh();
    }, EVERY);
    return () => clearInterval(timer);
  }, [db, data.connected, newest, refresh]);

  return (
    <div className="adm-stack">
      <Tabs label="CRM" value={section} onChange={setSection} options={[["talks", "Mensajes", unread], ["prospects", "Interesados"], ["families", "Familias"]]} />
      {section === "talks" && <Talks />}
      {section === "prospects" && <Prospects />}
      {section === "families" && <Families />}
    </div>
  );
}

/** Quién es: interesado mientras lo sea; después, familia. */
function whoIs(data: Data, phone: string) {
  const mine = data.prospects.filter((p) => whatsappNumber(p.phone) === phone);
  const prospect = mine.find((p) => p.status === "open") ?? mine.find((p) => p.status === "lost");
  const family = familyOf(data, phone);
  return { family, prospect: prospect && (prospect.status === "open" || family.length === 0) ? prospect : null };
}

/** La conversación a pantalla completa en el teléfono. Tocar el nombre muestra la ficha. */
function Chat({ phone, onBack }: { phone: string; onBack: () => void }) {
  const { data } = useAdmin();
  const [details, setDetails] = useState(false);
  const { family, prospect } = whoIs(data, phone);
  const name = personName(data, phone);
  const back = { back: "Conversación", onBack: () => setDetails(false), bare: true };
  const sub = prospect ? (prospect.athlete_name ? `Interesado, para ${prospect.athlete_name}` : "Interesado")
    : family.length > 0 ? Array.from(new Set(family.map((s) => s.athlete_name))).join(", ") : `+${phone}`;

  return (
    <section className="crm-chat" aria-label={name}>
      {details
        ? <div className="crm-chat__details">{prospect ? <ProspectDetail p={prospect} {...back} /> : <Family phone={phone} {...back} />}</div>
        : (
          <>
            <header className="crm-chat__head">
              <button className="ag-button ag-button--icon ag-button--plain crm-chat__back" aria-label="Volver a Mensajes" onClick={onBack}><Icon name="back" /></button>
              <button className="crm-chat__who" onClick={() => setDetails(true)}>
                <Avatar name={name} />
                <span><strong>{name}</strong><small>{sub}</small></span>
                <Icon name="info" /><span className="adm-sr">Ver ficha</span>
              </button>
            </header>
            <Talk phone={phone} suggestion={prospect ? (prospect.status === "open" ? prospectMessage(data, prospect) : null) : familyMessage(data, family)} />
          </>
        )}
    </section>
  );
}

/** Hora si fue hoy; si no, el día. */
function when(at: string, today: string) {
  const day = new Date(at).toLocaleDateString("en-CA");
  return day === today ? new Date(at).toLocaleTimeString("es-VE", { hour: "numeric", minute: "2-digit" }) : fromToday(day, today);
}

function Talks() {
  const { data } = useAdmin();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const named = data.conversations.map((c): [Conversation, string] => [c, personName(data, c.phone)]);
  const list = named.filter(([c, name]) => matches(query, name, c.phone, c.last_body ?? ""));

  if (named.length === 0) {
    return <div className="adm-card"><Empty title="Todavía no hay conversaciones">{data.connected ? "Cuando alguien escriba al WhatsApp del club, aparece aquí." : "Escríbele a un interesado y su conversación queda aquí."}</Empty></div>;
  }
  return (
    <div className="crm-inbox" data-open={picked !== null}>
      <div className="crm-inbox__list">
        <input className="crm-search" type="search" aria-label="Buscar conversación" placeholder="Buscar" value={query} onChange={(e) => setQuery(e.target.value)} />
        {list.length === 0 && <p className="adm-muted crm-inbox__none">Nada coincide con la búsqueda.</p>}
        <ul>
          {list.map(([c, name]) => (
            <li key={c.phone}>
              <button className="crm-talk" aria-current={c.phone === picked} data-unread={c.unread > 0} onClick={() => setPicked(c.phone)}>
                <Avatar name={name} />
                <span className="crm-talk__name">{name}</span>
                <time dateTime={c.last_message_at}>{when(c.last_message_at, data.today)}</time>
                <span className="crm-talk__last">{c.last_body}</span>
                {c.unread > 0 && <span className="crm-unread"><span className="adm-sr">Sin leer: </span>{c.unread}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {picked
        ? <Chat key={picked} phone={picked} onBack={() => setPicked(null)} />
        : <div className="crm-chat crm-chat--none"><Icon name="chat" /><p>Elige una conversación</p></div>}
    </div>
  );
}

const ORDER: FamilyState[] = ["debt", "due", "paused", "left", "ok"];

/** Una fila por representante, primero a quien conviene escribirle. */
function Families() {
  const { data } = useAdmin();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);

  const groups = new Map<string, Subscription[]>();
  for (const s of data.subscriptions) groups.set(s.representative_id, [...(groups.get(s.representative_id) ?? []), s]);
  const all = Array.from(groups.values(), (subs) => {
    // Una cancelada no cuenta si el mismo atleta tiene otra abierta.
    const open = new Set(subs.filter((s) => s.status !== "cancelled").map((s) => s.athlete_id));
    const live = subs.filter((s) => s.status !== "cancelled" || !open.has(s.athlete_id));
    const talk = data.conversations.find((c) => c.phone === whatsappNumber(subs[0].phone));
    return { id: subs[0].representative_id, name: subs[0].representative_name, phone: subs[0].phone, state: familyState(live), talk,
      athletes: Array.from(new Set(live.map((s) => s.athlete_name))).join(", ") };
  }).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)
    || (a.talk?.last_message_at ?? "").localeCompare(b.talk?.last_message_at ?? ""));
  const list = all.filter((f) => matches(query, f.name, f.athletes, f.phone));

  if (all.length === 0) return <div className="adm-card"><Empty title="Todavía no hay familias">Cuando inscribas a alguien, aparece aquí.</Empty></div>;
  return (
    <div className="adm-split" data-open={picked !== null}>
      <div className="adm-stack">
        <Input label="Buscar" type="search" placeholder="Familia, atleta o teléfono" value={query} onChange={(e) => setQuery(e.target.value)} />
        {list.length === 0 && <p className="adm-muted">Nadie coincide con la búsqueda.</p>}
        {list.length > 0 && (
          <ul className="ag-list">
            {list.map((f) => (
              <li key={f.id}>
                <button className="ag-row" aria-current={f.phone === picked} onClick={() => setPicked(f.phone)}>
                  <Avatar name={f.name} />
                  <span className="ag-row__main">
                    <span className="ag-row__title">{f.name}</span>
                    <span className="ag-row__sub">{f.athletes}</span>
                    <span className="ag-row__sub">{f.talk ? `Hablaron ${fromToday(new Date(f.talk.last_message_at).toLocaleDateString("en-CA"), data.today).toLowerCase()}` : "Sin mensajes"}</span>
                  </span>
                  <FamilyBadge state={f.state} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {picked
        ? <Family key={picked} phone={picked} back="Familias" onBack={() => setPicked(null)} />
        : <div className="adm-card"><Empty title="Elige una familia" /></div>}
    </div>
  );
}
