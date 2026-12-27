"use client";

import { type ReactNode, useRef, useState } from "react";
import { rateOn } from "@/components/payments/rates";
import { ActionDialog, text } from "./ActionDialog";
import { useAdmin } from "./AdminApp";
import { type Data, type Label, type Method, type Plan, ask } from "./api";
import { money, parseAmount, shortDate } from "./format";
import { Field, Icon, Input, Notice, Select, Switch } from "./ui";

const SECTIONS = ["rate", "billing", "plans", "methods", "reasons", "leads", "messages"] as const;
type Section = (typeof SECTIONS)[number];

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const every = (months: number) => (months === 1 ? "cada mes" : `cada ${months} meses`);

/** Título de cada sección y lo que muestra su fila sin tener que entrar. */
function describe(data: Data): Record<Section, [title: string, summary: string]> {
  const { settings: s } = data;
  const today = rateOn(data.rates, data.today);
  const active = <T extends { active: boolean }>(rows: T[]) => rows.filter((r) => r.active);
  return {
    rate: ["Tasa del día", today ? `${money(today.rate, "VES")} por dólar` : "Falta la tasa de hoy"],
    billing: ["Fechas de cobro", `${s.cutoff_day ? `Todos el día ${s.cutoff_day}` : "Según cada atleta"}, ${count(s.grace_days, "día", "días")} de gracia`],
    plans: ["Planes y precios", active(data.plans).map((p) => `${p.name} ${money(p.price, p.currency)}`).join(", ") || "Ninguno disponible"],
    methods: ["Cómo te pagan", active(data.methods).map((m) => m.name).join(", ") || "Ninguno disponible"],
    reasons: ["Motivos de rechazo", count(active(data.reasons).length, "disponible", "disponibles")],
    leads: ["Interesados", `Volver a escribir a los ${count(s.follow_up_days, "día", "días")}`],
    messages: ["Mensajes de WhatsApp", count(data.templates.length, "mensaje", "mensajes")],
  };
}

export default function SettingsView() {
  const { data } = useAdmin();
  const [picked, setPicked] = useState<Section | null>(null);
  const info = describe(data);
  const section = picked ?? "rate";
  const Content = CONTENT[section];

  return (
    <div className="adm-split adm-settings" data-open={picked !== null}>
      <nav aria-label="Ajustes">
        <ul className="ag-list">
          {SECTIONS.map((key) => (
            <li key={key}>
              <button className="ag-row" aria-current={key === section} onClick={() => { setPicked(key); window.scrollTo({ top: 0 }); }}>
                <span className="ag-row__main">
                  <span className="ag-row__title">{info[key][0]}</span>
                  <span className="ag-row__sub">{info[key][1]}</span>
                </span>
                <Icon name="next" />
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section className="adm-stack" aria-label={info[section][0]}>
        <button className="ag-button ag-button--plain adm-back" onClick={() => setPicked(null)}><Icon name="back" />Ajustes</button>
        <Content key={section} title={info[section][0]} />
      </section>
    </div>
  );
}

const CONTENT: Record<Section, (props: { title: string }) => ReactNode> = {
  rate: Rates, billing: Billing, plans: Plans, methods: Methods, reasons: Reasons, leads: Leads, messages: Messages,
};

const Head = ({ title, onAdd }: { title: string; onAdd?: () => void }) => (
  <div className="adm-section-head">
    <h2>{title}</h2>
    {onAdd && <button className="ag-button ag-button--primary" onClick={onAdd}><Icon name="plus" />Agregar</button>}
  </div>
);

/** Fila que abre su edición. */
const Item = ({ title, sub, off, onClick }: { title: string; sub?: string; off?: boolean; onClick: () => void }) => (
  <li>
    <button className="ag-row" onClick={onClick}>
      <span className="ag-row__main"><span className="ag-row__title">{title}</span>{sub && <span className="ag-row__sub">{sub}</span>}</span>
      {off && <span className="ag-badge">Desactivado</span>}
      <Icon name="next" />
    </button>
  </li>
);

/** Estado de una lista editable: cerrada, agregando o editando una fila. */
function useEditing<T>() {
  const [editing, setEditing] = useState<{ row?: T } | null>(null);
  return { editing, add: () => setEditing({}), edit: (row: T) => setEditing({ row }), close: () => setEditing(null) };
}

function Rates({ title }: { title: string }) {
  const { db, data, busy, act } = useAdmin();
  const [writing, setWriting] = useState(false);
  const today = rateOn(data.rates, data.today);
  return (
    <>
      <Head title={title} />
      <article className="ag-widget">
        <div className="ag-widget__head"><span>Un dólar vale hoy</span>{today && <span>{today.source === "bcv" ? "BCV" : "Escrita por ti"}</span>}</div>
        <span className="ag-widget__number">{today ? money(today.rate, "VES") : "Sin tasa"}</span>
        {today && <div className="ag-widget__head"><span>Vigente desde el {shortDate(today.day)}</span></div>}
      </article>
      {!today && <Notice tone="warning">No pudimos traer la tasa del BCV. Escríbela para poder aprobar pagos en bolívares.</Notice>}
      <p className="adm-muted">Se carga sola y queda guardada por día. Cada pago en bolívares se convierte con la tasa de la fecha en que se hizo.</p>
      <button className="ag-button ag-button--tinted" onClick={() => setWriting(true)}>Escribir una tasa</button>
      {data.rates.length > 0 && (
        <ul className="ag-list">
          {data.rates.slice(0, 15).map((r) => (
            <li key={r.day + r.source}><div className="ag-row">
              <span className="ag-row__main">
                <span className="ag-row__title">{money(r.rate, "VES")}</span>
                <span className="ag-row__sub">{shortDate(r.day)}, {r.source === "manual" ? "escrita por ti" : "BCV"}</span>
              </span>
              {r.source === "manual" && <button className="ag-button ag-button--danger" disabled={busy} aria-label={`Quitar la tasa del ${shortDate(r.day)}`}
                onClick={() => act(() => ask(db.from("exchange_rates").delete().eq("day", r.day).eq("source", "manual")), "Tasa quitada")}>Quitar</button>}
            </div></li>
          ))}
        </ul>
      )}
      {writing && (
        <ActionDialog title="Escribir una tasa" submit="Guardar" done="Tasa guardada" onClose={() => setWriting(false)}
          work={async (form) => {
            const rate = parseAmount(text(form, "rate"));
            if (!(rate > 0)) throw new Error("Escribe la tasa con números, por ejemplo 954,62.");
            return ask(db.from("exchange_rates").upsert({ day: text(form, "day"), rate, source: "manual", updated_at: new Date().toISOString() }));
          }}>
          <Input label="Bolívares por dólar" name="rate" inputMode="decimal" autoComplete="off" required />
          <Input label="Rige desde" name="day" type="date" required defaultValue={data.today} max={data.today} hint="Vale en lugar de la del BCV de ese día. Los pagos ya aprobados no cambian." />
        </ActionDialog>
      )}
    </>
  );
}

function Billing({ title }: { title: string }) {
  const { db, data, busy, act } = useAdmin();
  const s = data.settings;
  const [fixedDay, setFixedDay] = useState(s.cutoff_day !== null);
  return (
    <>
      <Head title={title} />
      <form className="adm-card" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void act(async () => {
          const tolerance = parseAmount(text(form, "tolerance"));
          if (!(tolerance >= 0 && tolerance <= 100)) throw new Error("La diferencia aceptada va de 0 a 100.");
          return ask(db.from("settings").update({
            cutoff_day: fixedDay ? Number(form.get("cutoff")) : null, grace_days: Number(form.get("grace")),
            due_soon_days: Number(form.get("soon")), underpaid_tolerance: tolerance,
          }).eq("id", true));
        }, "Cambios guardados");
      }}>
        <Select label="Día de cobro" value={fixedDay ? "fixed" : "own"} onChange={(e) => setFixedDay(e.target.value === "fixed")}>
          <option value="own">Cada atleta según su primer pago</option>
          <option value="fixed">El mismo día para todos</option>
        </Select>
        {fixedDay && <Input label="Día del mes" name="cutoff" type="number" inputMode="numeric" min={1} max={31} required defaultValue={s.cutoff_day ?? 5} hint="Se aplica desde el próximo pago que apruebes. Ese período puede quedar más corto, al mismo precio." />}
        <Input label="Días de gracia" name="grace" type="number" inputMode="numeric" min={0} max={60} required defaultValue={s.grace_days} hint="Después de estos días aparece como vencida." />
        <Input label="Avisar antes de vencer" name="soon" type="number" inputMode="numeric" min={0} max={60} required defaultValue={s.due_soon_days} hint="Días en que aparece como por vencer." />
        <Input label="Diferencia aceptada, en %" name="tolerance" inputMode="decimal" required defaultValue={String(s.underpaid_tolerance).replace(".", ",")} hint="Si falta menos que esto, no se marca como pago incompleto. Cubre los redondeos." />
        <button className="ag-button ag-button--primary ag-button--block" disabled={busy}>Guardar</button>
      </form>
    </>
  );
}

function Plans({ title }: { title: string }) {
  const { db, data } = useAdmin();
  const { editing, add, edit, close } = useEditing<Plan>();
  const plan = editing?.row;
  return (
    <>
      <Head title={title} onAdd={add} />
      <p className="adm-muted">Cambiar un precio vale para los próximos pagos. Los que ya se enviaron conservan el suyo.</p>
      <ul className="ag-list">
        {data.plans.map((p) => <Item key={p.id} title={p.name} sub={`${money(p.price, p.currency)} ${every(p.interval_months)}`} off={!p.active} onClick={() => edit(p)} />)}
      </ul>
      {editing && (
        <ActionDialog title={plan ? plan.name : "Nuevo plan"} submit={plan ? "Guardar" : "Agregar"} done={plan ? "Cambios guardados" : "Plan agregado"} onClose={close}
          work={async (form) => {
            const price = parseAmount(text(form, "price"));
            if (!(price >= 0)) throw new Error("Escribe un precio válido.");
            const row = { name: text(form, "name"), price, currency: text(form, "currency"), interval_months: Number(form.get("months")), active: !plan || form.has("active") };
            return ask(plan ? db.from("plans").update(row).eq("id", plan.id) : db.from("plans").insert(row));
          }}>
          <Input label="Nombre" name="name" required maxLength={80} defaultValue={plan?.name} />
          <div className="adm-two">
            <Input label="Precio" name="price" inputMode="decimal" required defaultValue={plan ? String(plan.price).replace(".", ",") : undefined} />
            <Select label="Moneda" name="currency" defaultValue={plan?.currency ?? "USD"}><option value="USD">Dólares</option><option value="VES">Bolívares</option></Select>
          </div>
          <Input label="Se paga cada cuántos meses" name="months" type="number" inputMode="numeric" min={1} max={12} required defaultValue={plan?.interval_months ?? 1} />
          {plan && <Switch label="Disponible para nuevas suscripciones" name="active" defaultChecked={plan.active} />}
        </ActionDialog>
      )}
    </>
  );
}

function Methods({ title }: { title: string }) {
  const { db, data } = useAdmin();
  const { editing, add, edit, close } = useEditing<Method>();
  const method = editing?.row;
  return (
    <>
      <Head title={title} onAdd={add} />
      <p className="adm-muted">Las familias ven estos datos en su portal.</p>
      <ul className="ag-list">
        {data.methods.map((m) => <Item key={m.id} title={m.name} sub={m.details.split("\n").filter(Boolean).join(", ") || "Sin datos para pagar"} off={!m.active} onClick={() => edit(m)} />)}
      </ul>
      {editing && (
        <ActionDialog title={method ? method.name : "Nuevo método"} submit={method ? "Guardar" : "Agregar"} done={method ? "Cambios guardados" : "Método agregado"} onClose={close}
          work={(form) => {
            const row = { name: text(form, "name"), details: text(form, "details"), requires_reference: form.has("reference"), requires_receipt: form.has("receipt"), active: !method || form.has("active") };
            return ask(method ? db.from("payment_methods").update(row).eq("id", method.id) : db.from("payment_methods").insert(row));
          }}>
          <Input label="Nombre" name="name" required maxLength={80} defaultValue={method?.name} />
          <Field label="Datos para pagar" hint="Uno por línea, como Banco: nombre del banco. Para Binance, llama Binance al método y pon tu correo o Pay ID.">
            {(a) => <textarea className="ag-field__input" {...a} name="details" maxLength={600} defaultValue={method?.details} placeholder={"Banco: \nTeléfono: \nCédula: "} />}
          </Field>
          <div>
            <Switch label="Pedir número de referencia" name="reference" defaultChecked={method?.requires_reference ?? true} />
            <Switch label="Pedir foto del comprobante" name="receipt" defaultChecked={method?.requires_receipt ?? true} />
            {method && <Switch label="Disponible para pagar" name="active" defaultChecked={method.active} />}
          </div>
        </ActionDialog>
      )}
    </>
  );
}

function Reasons({ title }: { title: string }) {
  const { data } = useAdmin();
  return <Labels title={title} table="rejection_reasons" rows={data.reasons} noun="Motivo" help="Los eliges al rechazar un pago y la familia los ve en su portal." />;
}

/** Lista corta de opciones que se agregan, renombran o desactivan. */
function Labels({ title, table, rows, noun, help }: { title: string; table: string; rows: Label[]; noun: string; help?: string }) {
  const { db } = useAdmin();
  const { editing, add, edit, close } = useEditing<Label>();
  const row = editing?.row;
  return (
    <>
      <Head title={title} onAdd={add} />
      {help && <p className="adm-muted">{help}</p>}
      <ul className="ag-list">{rows.map((r) => <Item key={r.id} title={r.label} off={!r.active} onClick={() => edit(r)} />)}</ul>
      {editing && (
        <ActionDialog title={row ? "Editar" : "Agregar"} submit={row ? "Guardar" : "Agregar"} done={row ? "Cambios guardados" : "Agregado"} onClose={close}
          work={(form) => {
            const values = { label: text(form, "label"), active: !row || form.has("active") };
            return ask(row ? db.from(table).update(values).eq("id", row.id) : db.from(table).insert(values));
          }}>
          <Input label={noun} name="label" required maxLength={120} defaultValue={row?.label} />
          {row && <Switch label="Disponible" name="active" defaultChecked={row.active} />}
        </ActionDialog>
      )}
    </>
  );
}

function Leads({ title }: { title: string }) {
  const { db, data, busy, act } = useAdmin();
  return (
    <>
      <Head title={title} />
      <form className="adm-card" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void act(() => ask(db.from("settings").update({ follow_up_days: Number(form.get("days")), auto_prospects: form.has("auto") }).eq("id", true)), "Cambios guardados");
      }}>
        <Input label="Volver a escribir a los" name="days" type="number" inputMode="numeric" min={1} max={60} required defaultValue={data.settings.follow_up_days} hint="Días desde el último mensaje." />
        <Switch label="Agregar solo a quien escriba al WhatsApp del club" name="auto" defaultChecked={data.settings.auto_prospects} />
        <button className="ag-button ag-button--primary ag-button--block" disabled={busy}>Guardar</button>
      </form>
      <Labels title="Cómo llegan" table="lead_sources" rows={data.sources} noun="Origen" />
      <Labels title="Por qué no se inscriben" table="lost_reasons" rows={data.lostReasons} noun="Motivo" />
    </>
  );
}

// Cada mensaje con los datos que se pueden insertar en él.
const TEMPLATES: Record<string, { title: string; tokens: string[] }> = {
  portal_link: { title: "Enviar el enlace", tokens: ["representante", "atleta", "enlace"] },
  payment_reminder: { title: "Recordar el pago", tokens: ["representante", "atleta", "vence", "enlace"] },
  payment_approved: { title: "Pago aprobado", tokens: ["representante", "atleta", "vence", "enlace"] },
  payment_rejected: { title: "Pago rechazado", tokens: ["representante", "atleta", "motivo", "enlace"] },
  prospect_first: { title: "Interesado: primer mensaje", tokens: ["nombre", "atleta"] },
  prospect_follow_up: { title: "Interesado: sin respuesta", tokens: ["nombre", "atleta"] },
  trial_reminder: { title: "Recordar la clase de prueba", tokens: ["nombre", "atleta", "prueba"] },
  trial_after: { title: "Después de la clase de prueba", tokens: ["nombre", "atleta"] },
};
const EXAMPLE: Record<string, string> = {
  representante: "María", nombre: "María", prueba: "sábado, 16 de enero", atleta: "Ana Pérez", vence: "15 ene. 2027", motivo: "No se lee el comprobante", enlace: "aguidom.com/pagos#…",
};
const fill = (body: string) => body.replace(/\{(\w+)\}/g, (whole, key) => EXAMPLE[key] ?? whole);

function Messages({ title }: { title: string }) {
  const { data } = useAdmin();
  const { editing, edit, close } = useEditing<Data["templates"][number]>();
  const known = Object.keys(TEMPLATES);
  const rows = data.templates.filter((t) => TEMPLATES[t.key]).sort((a, b) => known.indexOf(a.key) - known.indexOf(b.key));
  return (
    <>
      <Head title={title} />
      <p className="adm-muted">El panel los escribe por ti y tú decides si los envías.</p>
      <ul className="ag-list">{rows.map((t) => <Item key={t.key} title={TEMPLATES[t.key].title} sub={fill(t.body)} onClick={() => edit(t)} />)}</ul>
      {editing?.row && <EditMessage template={editing.row} onClose={close} />}
    </>
  );
}

function EditMessage({ template, onClose }: { template: Data["templates"][number]; onClose: () => void }) {
  const { db, data } = useAdmin();
  const { title, tokens } = TEMPLATES[template.key];
  const [body, setBody] = useState(template.body);
  const box = useRef<HTMLTextAreaElement>(null);
  const insert = (token: string) => {
    const el = box.current!;
    // setRangeText deja el cursor después de lo insertado.
    el.setRangeText(`{${token}}`, el.selectionStart, el.selectionEnd, "end");
    setBody(el.value);
    el.focus();
  };
  return (
    <ActionDialog title={title} submit="Guardar" done="Mensaje guardado" onClose={onClose}
      work={(form) => ask(db.from("message_templates").update({ body: body.trim(), ...(data.connected && { meta_name: text(form, "meta") || null }), updated_at: new Date().toISOString() }).eq("key", template.key))}>
      <Field label="Mensaje">{(a) => <textarea ref={box} className="ag-field__input" {...a} required maxLength={600} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
      <div className="adm-tokens" role="group" aria-label="Insertar un dato">
        {tokens.map((t) => <button key={t} type="button" className="ag-button ag-button--tinted" onClick={() => insert(t)}><Icon name="plus" />{t}</button>)}
      </div>
      <div><p className="ag-field__label">Así le llega</p><p className="adm-bubble">{fill(body)}</p></div>
      {data.connected && <Input label="Nombre en Meta (opcional)" name="meta" pattern="[a-z0-9_]+" maxLength={255} defaultValue={template.meta_name ?? ""} hint="El de la plantilla aprobada con este mismo texto. Permite enviarlo pasadas 24 horas." />}
    </ActionDialog>
  );
}
