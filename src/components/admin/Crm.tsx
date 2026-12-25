"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "./AdminApp";
import { type Conversation, type Subscription, ask } from "./api";
import { fromToday, matches } from "./format";
import { Family, FamilyBadge, type FamilyState, familyState, personName } from "./Person";
import Prospects, { ProspectDetail } from "./Prospects";
import { Avatar, Empty, Icon, Input, Tabs } from "./ui";
import { whatsappNumber } from "./whatsapp";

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

/** La persona como interesado mientras lo sea; después, como familia. */
function Person({ phone, back, onBack }: { phone: string; back: string; onBack: () => void }) {
  const { data } = useAdmin();
  const mine = data.prospects.filter((p) => whatsappNumber(p.phone) === whatsappNumber(phone));
  const prospect = mine.find((p) => p.status === "open") ?? mine.find((p) => p.status === "lost");
  const enrolled = data.subscriptions.some((s) => whatsappNumber(s.phone) === whatsappNumber(phone));
  if (prospect && (prospect.status === "open" || !enrolled)) return <ProspectDetail key={prospect.id} p={prospect} back={back} onBack={onBack} />;
  return <Family key={phone} phone={phone} back={back} onBack={onBack} />;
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
    <div className="adm-split" data-open={picked !== null}>
      <div className="adm-stack">
        <Input label="Buscar" type="search" placeholder="Nombre, teléfono o mensaje" value={query} onChange={(e) => setQuery(e.target.value)} />
        {list.length === 0 && <p className="adm-muted">Nada coincide con la búsqueda.</p>}
        {list.length > 0 && (
          <ul className="ag-list">
            {list.map(([c, name]) => (
              <li key={c.phone}>
                <button className="ag-row" aria-current={c.phone === picked} onClick={() => setPicked(c.phone)}>
                  <Avatar name={name} />
                  <span className="ag-row__main"><span className="ag-row__title">{name}</span><span className="ag-row__sub crm-line">{c.last_body}</span></span>
                  {c.unread > 0
                    ? <span className="crm-unread"><span className="adm-sr">Sin leer: </span>{c.unread}</span>
                    : <span className="ag-row__sub">{fromToday(new Date(c.last_message_at).toLocaleDateString("en-CA"), data.today)}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {picked
        ? <Person phone={picked} back="Mensajes" onBack={() => setPicked(null)} />
        : <div className="adm-card"><Empty title="Elige una conversación" /></div>}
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
