"use client";

import { type FormEvent, type ReactNode, useState } from "react";
import { useAdmin } from "./AdminApp";
import { type Method, type Plan, ask } from "./api";
import { money, parseAmount } from "./format";
import { Check, Field, Input, Select } from "./ui";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Tarjeta con formulario. `save` recibe los datos y devuelve la petición. */
function Card({ title, hint, save, done = "Cambios guardados", submit = "Guardar", reset, children }: {
  title: string; hint?: string; save: (form: FormData) => Promise<unknown>; done?: string; submit?: string; reset?: boolean; children: ReactNode;
}) {
  const { busy, act } = useAdmin();
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    if ((await act(() => save(new FormData(element)), done)) && reset) element.reset();
  }
  return (
    <form className="adm-card" onSubmit={send}>
      <div><h3 className="adm-section">{title}</h3>{hint && <p className="adm-muted">{hint}</p>}</div>
      {children}
      <div className="adm-actions"><button className="ag-button ag-button--tinted" disabled={busy}>{submit}</button></div>
    </form>
  );
}

const TEMPLATES: Record<string, string> = {
  portal_link: "Enviar el enlace del portal",
  payment_approved: "Pago aprobado",
  payment_rejected: "Pago rechazado",
  payment_reminder: "Recordatorio de pago",
};

export default function SettingsView() {
  const { db, data } = useAdmin();
  const s = data.settings;
  const [fixedDay, setFixedDay] = useState(s.cutoff_day !== null);

  return (
    <div className="adm-stack">
      <h2>Planes</h2>
      <p className="adm-muted">Cambiar un precio vale para los próximos pagos. Los que ya se enviaron conservan el suyo.</p>
      {data.plans.map((p) => <PlanCard key={p.id} plan={p} />)}
      <PlanCard />

      <h2>Cobro</h2>
      <Card title="Fechas" save={(form) => ask(db.from("settings").update({
        cutoff_day: fixedDay ? Number(form.get("cutoff")) : null,
        grace_days: Number(form.get("grace")), due_soon_days: Number(form.get("soon")),
      }).eq("id", true))}>
        <Select label="Día de cobro" value={fixedDay ? "fixed" : "own"} onChange={(e) => setFixedDay(e.target.value === "fixed")}>
          <option value="own">Cada atleta según su primer pago</option>
          <option value="fixed">El mismo día para todos</option>
        </Select>
        {fixedDay && <Input label="Día del mes" name="cutoff" type="number" min={1} max={31} required defaultValue={s.cutoff_day ?? 5} hint="Se aplica desde el próximo pago que apruebes. Ese período puede quedar más corto, al mismo precio." />}
        <div className="adm-two">
          <Input label="Días de gracia" name="grace" type="number" min={0} max={60} required defaultValue={s.grace_days} hint="Después de estos días aparece como vencida." />
          <Input label="Avisar antes de vencer" name="soon" type="number" min={0} max={60} required defaultValue={s.due_soon_days} hint="Días en que aparece como por vencer." />
        </div>
      </Card>

      <h2>Métodos de pago</h2>
      <p className="adm-muted">Los representantes verán estos datos en su portal.</p>
      {data.methods.map((m) => <MethodCard key={m.id} method={m} />)}
      <MethodCard />

      <h2>Motivos de rechazo</h2>
      {data.reasons.map((r) => (
        <Card key={r.id} title={r.label} save={(form) => ask(db.from("rejection_reasons").update({ label: text(form, "label"), active: form.has("active") }).eq("id", r.id))}>
          <Input label="Motivo" name="label" required maxLength={120} defaultValue={r.label} />
          <Check label="Disponible al rechazar" name="active" defaultChecked={r.active} />
        </Card>
      ))}
      <Card title="Nuevo motivo" submit="Agregar" done="Motivo agregado" reset save={(form) => ask(db.from("rejection_reasons").insert({ label: text(form, "label") }))}>
        <Input label="Motivo" name="label" required maxLength={120} />
      </Card>

      <h2>Mensajes de WhatsApp</h2>
      <p className="adm-muted">Lo que va entre llaves, como {"{representante}"}, se cambia solo por el dato de cada familia.</p>
      {data.templates.map((t) => (
        <Card key={t.key} title={TEMPLATES[t.key] ?? t.key} save={(form) => ask(db.from("message_templates").update({ body: text(form, "body") }).eq("key", t.key))}>
          <Field label="Mensaje">{(a) => <textarea className="ag-field__input" {...a} name="body" required maxLength={600} defaultValue={t.body} />}</Field>
        </Card>
      ))}
    </div>
  );
}

function PlanCard({ plan }: { plan?: Plan }) {
  const { db } = useAdmin();
  return (
    <Card title={plan ? `${plan.name}, ${money(plan.price, plan.currency)}` : "Nuevo plan"} submit={plan ? "Guardar" : "Agregar"} done={plan ? undefined : "Plan agregado"} reset={!plan}
      save={(form) => {
        const price = parseAmount(text(form, "price"));
        if (!(price >= 0)) throw new Error("Escribe un precio válido.");
        const row = { name: text(form, "name"), price, currency: text(form, "currency"), interval_months: Number(form.get("months")), active: !plan || form.has("active") };
        return ask(plan ? db.from("plans").update(row).eq("id", plan.id) : db.from("plans").insert(row));
      }}>
      <div className="adm-two">
        <Input label="Nombre" name="name" required maxLength={80} defaultValue={plan?.name} />
        <Input label="Precio" name="price" inputMode="decimal" required defaultValue={plan ? String(plan.price) : undefined} />
        <Select label="Moneda" name="currency" defaultValue={plan?.currency ?? "USD"}><option value="USD">Dólares</option><option value="VES">Bolívares</option></Select>
        <Input label="Cada cuántos meses" name="months" type="number" min={1} max={12} required defaultValue={plan?.interval_months ?? 1} />
      </div>
      {plan && <Check label="Disponible para nuevas suscripciones" name="active" defaultChecked={plan.active} />}
    </Card>
  );
}

function MethodCard({ method }: { method?: Method }) {
  const { db } = useAdmin();
  return (
    <Card title={method?.name ?? "Nuevo método"} submit={method ? "Guardar" : "Agregar"} done={method ? undefined : "Método agregado"} reset={!method}
      save={(form) => {
        const row = { name: text(form, "name"), details: text(form, "details"), requires_reference: form.has("reference"), requires_receipt: form.has("receipt"), active: !method || form.has("active") };
        return ask(method ? db.from("payment_methods").update(row).eq("id", method.id) : db.from("payment_methods").insert(row));
      }}>
      <Input label="Nombre" name="name" required maxLength={80} defaultValue={method?.name} />
      <Field label="Datos para pagar" hint="Uno por línea, como Banco: nombre del banco.">
        {(a) => <textarea className="ag-field__input" {...a} name="details" maxLength={600} defaultValue={method?.details} placeholder={"Banco: \nTeléfono: \nCédula: "} />}
      </Field>
      <div>
        <Check label="Pedir número de referencia" name="reference" defaultChecked={method?.requires_reference ?? true} />
        <Check label="Pedir foto del comprobante" name="receipt" defaultChecked={method?.requires_receipt ?? true} />
        {method && <Check label="Disponible para pagar" name="active" defaultChecked={method.active} />}
      </div>
    </Card>
  );
}
