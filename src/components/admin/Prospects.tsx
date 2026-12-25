"use client";

import { useState } from "react";
import { ActionDialog, text } from "./ActionDialog";
import { useAdmin } from "./AdminApp";
import { type Prospect, ask } from "./api";
import { PlanFields } from "./Athletes";
import { fromToday, matches, weekDay } from "./format";
import { Avatar, Badge, Dialog, Empty, Field, Icon, Input, Select } from "./ui";
import { WhatsApp, prospectMessage, whatsappNumber } from "./whatsapp";

type DialogName = "menu" | "edit" | "trial" | "enroll" | "lost" | "delete";

const ORDER: Prospect["status"][] = ["open", "lost", "enrolled"];

/** Lo único que hay que saber en la lista: a quién toca escribirle y quién viene a probar. */
function StepBadge({ p, today }: { p: Prospect; today: string }) {
  if (p.status === "enrolled") return <Badge value={["success", "check", "Inscrito"]} />;
  if (p.status === "lost") return <Badge value={["", "x", "No siguió"]} />;
  if (p.follow_up_on <= today) return <Badge value={["warning", "chat", "Escribir"]} />;
  if (p.trial_on && p.trial_on >= today) return <Badge value={["info", "day", `Prueba ${fromToday(p.trial_on, today).toLowerCase()}`]} />;
  return <Badge value={["", "clock", fromToday(p.follow_up_on, today)]} />;
}

export default function Prospects() {
  const { data } = useAdmin();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Dentro de cada grupo ya vienen por fecha: primero a quien toca escribirle.
  const all = [...data.prospects].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  // Los cerrados solo salen al buscarlos, para que la lista sea lo que falta por hacer.
  const list = query.trim() ? all.filter((p) => matches(query, p.full_name, p.athlete_name ?? "", p.phone)) : all.filter((p) => p.status === "open");
  const shown = all.find((p) => p.id === picked) ?? list[0];

  return (
    <>
      <div className="adm-split" data-open={all.some((p) => p.id === picked)}>
        <div className="adm-stack">
          <button className="ag-button ag-button--primary" onClick={() => setAdding(true)}><Icon name="plus" />Agregar interesado</button>
          {all.length > 0 && <Input label="Buscar" type="search" placeholder="Nombre o teléfono, también cerrados" value={query} onChange={(e) => setQuery(e.target.value)} />}
          {all.length > 0 && list.length === 0 && <p className="adm-muted">{query.trim() ? "Nadie coincide con la búsqueda." : "No hay nadie pendiente."}</p>}
          {list.length > 0 && (
            <ul className="ag-list">
              {list.map((p) => (
                <li key={p.id}>
                  <button className="ag-row" aria-current={p === shown} onClick={() => setPicked(p.id)}>
                    <Avatar name={p.full_name} />
                    <span className="ag-row__main">
                      <span className="ag-row__title">{p.full_name}</span>
                      {p.athlete_name && <span className="ag-row__sub">Para {p.athlete_name}</span>}
                    </span>
                    <StepBadge p={p} today={data.today} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Results />
        </div>
        {shown
          ? <Detail key={shown.id} p={shown} onBack={() => setPicked(null)} />
          : all.length === 0 && <div className="adm-card"><Empty title="Agrega a quien pregunte por el club">El panel te dice a quién escribirle cada día.</Empty></div>}
      </div>
      {adding && <Edit onClose={() => setAdding(false)} />}
    </>
  );
}

/** Cuántos se inscriben según de dónde llegaron. Cuenta solo a los que ya se decidieron. */
function Results() {
  const { data } = useAdmin();
  const closed = data.prospects.filter((p) => p.status !== "open");
  if (closed.length === 0) return null;
  const enrolled = (rows: Prospect[]) => rows.filter((p) => p.status === "enrolled").length;
  const rows = [...data.sources, { id: null, label: "Sin origen" }]
    .map((s) => ({ label: s.label, of: closed.filter((p) => p.source_id === s.id) }))
    .filter((r) => r.of.length > 0)
    .sort((a, b) => enrolled(b.of) - enrolled(a.of));
  return (
    <article className="ag-widget">
      <div className="ag-widget__head"><span>Se inscribieron</span><span className="ag-widget__number ag-widget__number--sm">{enrolled(closed)} de {closed.length}</span></div>
      {rows.map((r) => <div key={r.label} className="ag-widget__head"><span>{r.label}</span><span>{enrolled(r.of)} de {r.of.length}</span></div>)}
    </article>
  );
}

function Detail({ p, onBack }: { p: Prospect; onBack: () => void }) {
  const { db, data, busy, act } = useAdmin();
  const [dialog, setDialog] = useState<DialogName | null>(null);
  // Abrir WhatsApp no garantiza que se envió: se pregunta al volver.
  const [asking, setAsking] = useState(false);
  const close = () => setDialog(null);
  const open = p.status === "open";
  const source = data.sources.find((s) => s.id === p.source_id)?.label;
  const facts = [source, p.contacted_on && `Último mensaje: ${fromToday(p.contacted_on, data.today).toLowerCase()}`, p.lost_reason].filter(Boolean);

  return (
    <section className="adm-card" aria-label={p.full_name}>
      <button className="ag-button ag-button--plain adm-back" onClick={onBack}><Icon name="back" />Interesados</button>
      <div className="adm-person">
        <Avatar name={p.full_name} />
        <div><h2>{p.full_name}</h2><p className="adm-muted">{p.athlete_name ? `Para ${p.athlete_name}` : p.phone}</p></div>
        <button className="ag-button ag-button--icon" aria-label="Más opciones" aria-haspopup="dialog" onClick={() => setDialog("menu")}><Icon name="dots" /></button>
      </div>
      {open
        ? <div className="ag-widget adm-next">
            <Icon name={p.trial_on ? "day" : "chat"} />
            <div>
              <strong>{p.trial_on ? `Prueba ${fromToday(p.trial_on, data.today).toLowerCase()}` : p.follow_up_on <= data.today ? "Toca escribirle" : `Escribirle ${fromToday(p.follow_up_on, data.today).toLowerCase()}`}</strong>
              {p.trial_on && <span>{weekDay(p.trial_on)}</span>}
            </div>
          </div>
        : <div><StepBadge p={p} today={data.today} /></div>}
      {facts.length > 0 && <ul className="adm-chips">{facts.map((f) => <li key={f as string} className="adm-chip">{f}</li>)}</ul>}
      {p.notes && <p className="adm-note">{p.notes}</p>}

      {open && asking && (
        <div className="adm-ask" role="group" aria-label="¿Enviaste el mensaje?">
          <strong>¿Enviaste el mensaje?</strong>
          <div className="adm-actions adm-actions--fill">
            <button className="ag-button" onClick={() => setAsking(false)}>No</button>
            <button className="ag-button ag-button--primary" disabled={busy} onClick={async () => {
              if (await act(() => ask(db.rpc("mark_contacted", { p_prospect_id: p.id })), "Anotado. Vuelve a la lista cuando toque escribirle.")) setAsking(false);
            }}>Sí</button>
          </div>
        </div>
      )}
      {open && !asking && <WhatsApp className="ag-button ag-button--primary ag-button--block" href={prospectMessage(data, p)} onClick={() => setAsking(true)}><Icon name="chat" />Escribirle</WhatsApp>}
      {open && (
        <div className="adm-tiles adm-tiles--three">
          <button className="adm-tile" onClick={() => setDialog("trial")}><Icon name="day" />{p.trial_on ? "Cambiar prueba" : "Clase de prueba"}</button>
          <button className="adm-tile" onClick={() => setDialog("enroll")}><Icon name="check" />Inscribir</button>
          <button className="adm-tile" onClick={() => setDialog("lost")}><Icon name="x" />No siguió</button>
        </div>
      )}
      {p.status === "lost" && <button className="ag-button ag-button--primary ag-button--block" disabled={busy} onClick={() => act(() => ask(db.rpc("reopen_prospect", { p_prospect_id: p.id })), "Volvió a la lista")}>Retomar</button>}

      {dialog === "menu" && (
        <Dialog title={p.full_name} onClose={close}>
          <div className="adm-menu">
            <button className="ag-row" onClick={() => setDialog("edit")}><Icon name="edit" />Editar datos</button>
            <button className="ag-row adm-menu__danger" onClick={() => setDialog("delete")}><Icon name="x" />Borrar</button>
          </div>
          <button className="ag-button ag-button--block" onClick={close}>Cerrar</button>
        </Dialog>
      )}
      {dialog === "edit" && <Edit p={p} onClose={close} />}
      {dialog === "enroll" && <Enroll p={p} onClose={close} />}
      {dialog === "trial" && (
        <ActionDialog title="Clase de prueba" submit="Guardar" done="Prueba acordada" onClose={close}
          work={(form) => ask(db.rpc("schedule_trial", { p_prospect_id: p.id, p_trial_on: text(form, "day") }))}>
          <Input label="¿Qué día viene?" name="day" type="date" required min={data.today} defaultValue={p.trial_on && p.trial_on >= data.today ? p.trial_on : undefined} hint="El día antes aparece aquí para que se lo recuerdes." />
        </ActionDialog>
      )}
      {dialog === "lost" && (
        <ActionDialog title="¿Por qué no siguió?" submit="Guardar" done="Guardado. Puedes retomarlo cuando quieras." onClose={close}
          work={(form) => ask(db.rpc("close_prospect", { p_prospect_id: p.id, p_reason: text(form, "reason") }))}>
          <div role="radiogroup" aria-label="Motivo">
            {data.lostReasons.filter((r) => r.active).map((r) => <label key={r.id} className="ag-choice"><input type="radio" name="reason" value={r.label} required />{r.label}</label>)}
          </div>
        </ActionDialog>
      )}
      {dialog === "delete" && (
        <ActionDialog title={`¿Borrar a ${p.full_name}?`} submit="Sí, borrar" danger done="Interesado borrado" onClose={close}
          work={() => ask(db.from("prospects").delete().eq("id", p.id))}>
          <p className="ag-dialog__text">{p.status === "enrolled" ? "El atleta sigue inscrito. Solo se borra de esta lista." : "Si solo dejó de responder, es mejor marcar que no siguió, para saber por qué."}</p>
        </ActionDialog>
      )}
    </section>
  );
}

/** Alta y edición. Solo el nombre y el WhatsApp son obligatorios. */
function Edit({ p, onClose }: { p?: Prospect; onClose: () => void }) {
  const { db, data } = useAdmin();
  return (
    <ActionDialog title={p ? "Editar datos" : "Agregar interesado"} submit={p ? "Guardar" : "Agregar"} done={p ? "Datos guardados" : "Interesado agregado"} onClose={onClose}
      work={(form) => {
        const row = {
          full_name: text(form, "name"), phone: text(form, "phone"), athlete_name: text(form, "athlete") || null,
          source_id: text(form, "source") || null, notes: text(form, "notes") || null,
        };
        const phone = whatsappNumber(row.phone);
        const same = data.prospects.find((o) => o.id !== p?.id && o.status === "open" && whatsappNumber(o.phone) === phone);
        if (same && !p) throw new Error(`Ese WhatsApp ya está en la lista, con ${same.full_name}.`);
        return ask(p ? db.from("prospects").update(row).eq("id", p.id) : db.from("prospects").insert(row));
      }}>
      <Input label="Nombre" name="name" required maxLength={120} autoComplete="off" defaultValue={p?.full_name} />
      <Input label="WhatsApp" name="phone" type="tel" required maxLength={30} autoComplete="off" placeholder="0412 1234567" defaultValue={p?.phone} />
      <Input label="¿Para quién? (opcional)" name="athlete" maxLength={120} autoComplete="off" placeholder="Nombre del atleta" defaultValue={p?.athlete_name ?? ""} />
      <Select label="¿Cómo llegó? (opcional)" name="source" defaultValue={p?.source_id ?? ""}>
        <option value="">No sé</option>
        {data.sources.filter((s) => s.active || s.id === p?.source_id).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </Select>
      <Field label="Nota (opcional)">{(a) => <textarea className="ag-field__input" {...a} name="notes" maxLength={600} defaultValue={p?.notes ?? ""} />}</Field>
    </ActionDialog>
  );
}

function Enroll({ p, onClose }: { p: Prospect; onClose: () => void }) {
  const { db, data } = useAdmin();
  // Mismo WhatsApp que una familia del club: es un hermano, no otra familia.
  const family = data.subscriptions.find((s) => whatsappNumber(s.phone) === whatsappNumber(p.phone));
  const [join, setJoin] = useState(true);
  return (
    <ActionDialog title="Inscribir" submit="Inscribir" done="Inscrito. Ya está en Atletas." onClose={onClose}
      work={(form) => ask(db.rpc("enroll_prospect", {
        p_prospect_id: p.id, p_athlete_name: text(form, "athlete"), p_plan_id: text(form, "plan"), p_starts_on: text(form, "starts"),
        p_birth_date: text(form, "birth") || null, p_representative_id: family && join ? family.representative_id : null,
      }))}>
      <div className="adm-two">
        <Input label="Nombre del atleta" name="athlete" required autoComplete="off" defaultValue={p.athlete_name ?? ""} />
        <Input label="Nacimiento (opcional)" name="birth" type="date" max={data.today} />
      </div>
      {family && <label className="ag-choice"><input type="checkbox" checked={join} onChange={(e) => setJoin(e.target.checked)} />Es de la familia de {family.representative_name}</label>}
      <PlanFields />
    </ActionDialog>
  );
}
