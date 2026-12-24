"use client";

import { type FormEvent, useState } from "react";
import { useAdmin } from "./AdminApp";
import { type Subscription, ask } from "./api";
import { matches, money, parseAmount, shortDate } from "./format";
import { prepareReceipt } from "./receipt";
import { Avatar, BillingBadge, Dialog, DialogActions, Empty, Icon, Input, Notice, Select } from "./ui";
import { WhatsApp, linkMessage, portalUrl, reminderMessage } from "./whatsapp";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
type DialogName = "edit" | "discount" | "payment" | "resume" | "cancel" | "renew" | "link";

export default function Athletes() {
  const { data } = useAdmin();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Una suscripción cancelada solo se muestra si el atleta no tiene otra.
  const open = new Set(data.subscriptions.filter((s) => s.status !== "cancelled").map((s) => s.athlete_id));
  const latest = new Map<string, Subscription>();
  for (const s of data.subscriptions) if (s.status !== "cancelled" || !open.has(s.athlete_id)) latest.set(s.athlete_id, s);
  const all = Array.from(latest.values()).sort((a, b) => Number(a.status === "cancelled") - Number(b.status === "cancelled"));
  const list = all.filter((s) => matches(query, s.athlete_name, s.representative_name, s.phone));
  const selected = list.find((s) => s.athlete_id === picked) ?? list[0];

  return (
    <>
      <div className="adm-split" data-open={list.some((s) => s.athlete_id === picked)}>
        <div className="adm-stack">
          <button className="ag-button ag-button--primary" onClick={() => setAdding(true)}><Icon name="plus" />Agregar atleta</button>
          {all.length > 0 && <Input label="Buscar" type="search" placeholder="Atleta, representante o teléfono" value={query} onChange={(e) => setQuery(e.target.value)} />}
          {all.length > 0 && list.length === 0 && <p className="adm-muted">Nadie coincide con la búsqueda.</p>}
          {list.length > 0 && (
            <ul className="ag-list">
              {list.map((s) => (
                <li key={s.athlete_id}>
                  <button className="ag-row" aria-current={s === selected} onClick={() => setPicked(s.athlete_id)}>
                    <Avatar name={s.athlete_name} />
                    <span className="ag-row__main">
                      <span className="ag-row__title">{s.athlete_name}</span>
                      <span className="ag-row__sub">{s.status === "active" ? `Vence el ${shortDate(s.next_due_on)}` : s.representative_name}</span>
                    </span>
                    <BillingBadge state={s.billing_state} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {selected
          ? <Detail key={selected.id} sub={selected} onBack={() => setPicked(null)} />
          : all.length === 0 && <div className="adm-card"><Empty title="Agrega tu primer atleta">Con su representante y su plan, el panel calcula los vencimientos.</Empty></div>}
      </div>
      {adding && <AddAthlete onClose={() => setAdding(false)} />}
    </>
  );
}

function Detail({ sub, onBack }: { sub: Subscription; onBack: () => void }) {
  const { db, data, busy, act } = useAdmin();
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const close = () => setDialog(null);
  const discounts = data.discounts.filter((d) => d.subscription_id === sub.id);
  const live = sub.status !== "cancelled";
  const link = data.links.find((l) => l.representative_id === sub.representative_id);
  const due = ["due_soon", "grace", "overdue"].includes(sub.billing_state) && !sub.has_pending_payment;

  return (
    <section className="adm-card" aria-label={sub.athlete_name}>
      <button className="ag-button ag-button--plain adm-back" onClick={onBack}><Icon name="back" />Atletas</button>
      <div className="adm-head">
        <div><h2>{sub.athlete_name}</h2><p className="adm-muted">{sub.representative_name}, {sub.phone}</p></div>
        <BillingBadge state={sub.billing_state} />
      </div>
      {sub.has_pending_payment && <Notice>Tiene un pago esperando revisión.</Notice>}
      <dl className="adm-facts">
        <div><dt>Plan</dt><dd>{sub.plan_name}</dd></div>
        <div><dt>Próximo pago</dt><dd>{live ? shortDate(sub.next_due_on) : "Ninguno"}</dd></div>
        <div><dt>Le toca</dt><dd>{money(sub.amount_due, sub.currency)}{sub.discount_amount > 0 && ` (${money(sub.list_amount, sub.currency)} sin descuento)`}</dd></div>
      </dl>
      <div className="adm-actions">
        {sub.status === "active" && <button className="ag-button ag-button--primary" disabled={sub.has_pending_payment} onClick={() => setDialog("payment")}>Registrar pago</button>}
        {sub.status === "paused" && <button className="ag-button ag-button--primary" onClick={() => setDialog("resume")}>Reactivar</button>}
        {!live && <button className="ag-button ag-button--primary" onClick={() => setDialog("renew")}>Nueva suscripción</button>}
        <button className="ag-button" onClick={() => setDialog("edit")}>Editar datos</button>
        {sub.status === "active" && <button className="ag-button" disabled={busy} onClick={() => act(
          () => ask(db.rpc("set_subscription_status", { p_subscription_id: sub.id, p_status: "paused" })), "Suscripción en pausa",
        )}>Pausar</button>}
        {live && <button className="ag-button ag-button--danger" onClick={() => setDialog("cancel")}>Cancelar suscripción</button>}
      </div>
      {live && (
        <>
          <div className="adm-head"><h3 className="adm-section">Descuentos</h3><button className="ag-button ag-button--tinted" onClick={() => setDialog("discount")}>Agregar</button></div>
          {discounts.length === 0 && <p className="adm-muted">Paga el precio completo del plan.</p>}
          {discounts.length > 0 && (
            <ul className="ag-list">
              {discounts.map((d) => (
                <li key={d.id}><div className="ag-row">
                  <span className="ag-row__main">
                    <span className="ag-row__title">{d.kind === "percent" ? `${Number(d.value)} %` : money(d.value, sub.currency)}: {d.reason}</span>
                    <span className="ag-row__sub">{d.ends_on === d.starts_on ? `Solo el pago del ${shortDate(d.starts_on)}` : d.ends_on ? `Del ${shortDate(d.starts_on)} al ${shortDate(d.ends_on)}` : `Desde el ${shortDate(d.starts_on)}, sin fecha de fin`}</span>
                  </span>
                  <button className="ag-button ag-button--danger" disabled={busy} aria-label={`Quitar descuento ${d.reason}`} onClick={() => act(
                    () => ask(db.from("discounts").delete().eq("id", d.id)), "Descuento quitado",
                  )}>Quitar</button>
                </div></li>
              ))}
            </ul>
          )}
        </>
      )}
      {link && (
        <>
          <h3 className="adm-section">Portal de {sub.representative_name}</h3>
          <p className="adm-muted">{link.last_used_at
            ? `Abrió su enlace por última vez el ${new Date(link.last_used_at).toLocaleDateString("es-VE", { day: "numeric", month: "long" })}.`
            : "Todavía no ha abierto su enlace."} Quien tenga el enlace puede ver sus pagos y subir comprobantes.</p>
          <div className="adm-actions">
            {due && <WhatsApp href={reminderMessage(data, sub)}>Recordar el pago</WhatsApp>}
            <WhatsApp href={linkMessage(data, sub)}>Enviar enlace</WhatsApp>
            <a className="ag-button" href={portalUrl(link)} target="_blank" rel="noopener">Ver su portal</a>
            <button className="ag-button" onClick={() => setDialog("link")}>Cambiar enlace</button>
          </div>
        </>
      )}
      {dialog === "link" && (
        <ActionDialog title={`¿Cambiar el enlace de ${sub.representative_name}?`} submit="Cambiar" done="Enlace cambiado. Envíale el nuevo." onClose={close}
          work={() => ask(db.rpc("renew_access_link", { p_representative_id: sub.representative_id }))}>
          <p className="ag-dialog__text">El enlace actual deja de funcionar enseguida. Sirve si llegó a manos de otra persona.</p>
        </ActionDialog>
      )}
      {dialog === "edit" && <EditPeople sub={sub} onClose={close} />}
      {dialog === "discount" && <AddDiscount sub={sub} onClose={close} />}
      {dialog === "payment" && <RegisterPayment sub={sub} onClose={close} />}
      {dialog === "renew" && <Renew sub={sub} onClose={close} />}
      {dialog === "resume" && (
        <ActionDialog title="Reactivar suscripción" submit="Reactivar" done="Suscripción reactivada" onClose={close}
          work={(form) => ask(db.rpc("set_subscription_status", { p_subscription_id: sub.id, p_status: "active", p_resume_on: text(form, "resume") }))}>
          <Input label="Próximo pago" name="resume" type="date" defaultValue={sub.resume_due_on ?? sub.next_due_on} min={sub.next_due_on} required hint="Los meses en pausa no se cobran. Lo que debía o tenía pagado antes de la pausa se mantiene." />
        </ActionDialog>
      )}
      {dialog === "cancel" && (
        <ActionDialog title={`¿Cancelar la suscripción de ${sub.athlete_name}?`} submit="Sí, cancelar" danger done="Suscripción cancelada" onClose={close}
          work={() => ask(db.rpc("set_subscription_status", { p_subscription_id: sub.id, p_status: "cancelled" }))}>
          <p className="ag-dialog__text">No se puede reactivar, pero sus pagos quedan en el historial y puedes crearle otra. Si solo va a faltar un tiempo, es mejor pausarla.</p>
        </ActionDialog>
      )}
    </section>
  );
}

/** Formulario dentro de un diálogo: envía, avisa y cierra solo si salió bien. */
function ActionDialog({ title, submit, done, danger, work, onClose, children }: {
  title: string; submit: string; done: string; danger?: boolean;
  work: (form: FormData) => Promise<unknown>; onClose: () => void; children: React.ReactNode;
}) {
  const { busy, act } = useAdmin();
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await act(() => work(form), done)) onClose();
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="adm-form" onSubmit={send}>
        {children}
        <DialogActions onCancel={onClose} busy={busy} danger={danger}>{submit}</DialogActions>
      </form>
    </Dialog>
  );
}

function PlanFields({ defaultPlan }: { defaultPlan?: string }) {
  const { data } = useAdmin();
  const plans = data.plans.filter((p) => p.active);
  return (
    <div className="adm-two">
      <Select label="Plan" name="plan" required defaultValue={defaultPlan}>
        {plans.map((p) => <option key={p.id} value={p.id}>{p.name}, {money(p.price, p.currency)}</option>)}
      </Select>
      <Input label="Primer pago" name="starts" type="date" required defaultValue={data.today} hint="Desde esta fecha se cuentan los meses." />
    </div>
  );
}

function AddAthlete({ onClose }: { onClose: () => void }) {
  const { db, data } = useAdmin();
  const [rep, setRep] = useState("");
  const representatives = Array.from(new Map(data.subscriptions.map((s) => [s.representative_id, s])).values())
    .sort((a, b) => a.representative_name.localeCompare(b.representative_name, "es"));

  return (
    <ActionDialog title="Agregar atleta" submit="Agregar" done="Atleta agregado" onClose={onClose}
      work={(form) => ask(db.rpc("register_athlete", {
        p_athlete_name: text(form, "athlete"), p_plan_id: text(form, "plan"), p_starts_on: text(form, "starts"),
        p_birth_date: text(form, "birth") || null, p_representative_id: rep || null,
        p_representative_name: text(form, "representative") || null, p_phone: text(form, "phone") || null,
      }))}>
      <div className="adm-two">
        <Input label="Nombre del atleta" name="athlete" required autoComplete="off" />
        <Input label="Nacimiento (opcional)" name="birth" type="date" max={data.today} />
      </div>
      <Select label="Representante" value={rep} onChange={(e) => setRep(e.target.value)}>
        <option value="">Nuevo representante</option>
        {representatives.map((s) => <option key={s.representative_id} value={s.representative_id}>{s.representative_name}</option>)}
      </Select>
      {!rep && (
        <div className="adm-two">
          <Input label="Nombre del representante" name="representative" required autoComplete="off" />
          <Input label="WhatsApp" name="phone" type="tel" required autoComplete="off" placeholder="0412 1234567" />
        </div>
      )}
      <PlanFields />
    </ActionDialog>
  );
}

function Renew({ sub, onClose }: { sub: Subscription; onClose: () => void }) {
  const { db } = useAdmin();
  return (
    <ActionDialog title="Nueva suscripción" submit="Crear" done="Suscripción creada" onClose={onClose}
      work={(form) => ask(db.rpc("create_subscription", { p_athlete_id: sub.athlete_id, p_plan_id: text(form, "plan"), p_starts_on: text(form, "starts") }))}>
      <PlanFields defaultPlan={sub.plan_id} />
    </ActionDialog>
  );
}

function EditPeople({ sub, onClose }: { sub: Subscription; onClose: () => void }) {
  const { db } = useAdmin();
  return (
    <ActionDialog title="Editar datos" submit="Guardar" done="Datos guardados" onClose={onClose}
      work={async (form) => {
        await ask(db.from("athletes").update({ full_name: text(form, "athlete") }).eq("id", sub.athlete_id));
        await ask(db.from("representatives").update({ full_name: text(form, "representative"), phone: text(form, "phone") }).eq("id", sub.representative_id));
      }}>
      <Input label="Nombre del atleta" name="athlete" required defaultValue={sub.athlete_name} />
      <Input label="Nombre del representante" name="representative" required defaultValue={sub.representative_name} />
      <Input label="WhatsApp" name="phone" type="tel" required defaultValue={sub.phone} hint="El cambio aplica a todos los atletas de este representante." />
    </ActionDialog>
  );
}

function AddDiscount({ sub, onClose }: { sub: Subscription; onClose: () => void }) {
  const { db } = useAdmin();
  const [kind, setKind] = useState<"percent" | "fixed">("percent");
  const [once, setOnce] = useState(true);
  return (
    <ActionDialog title={`Descuento para ${sub.athlete_name}`} submit="Agregar" done="Descuento agregado" onClose={onClose}
      work={(form) => {
        const value = parseAmount(text(form, "value"));
        if (!(value > 0) || (kind === "percent" && value > 100)) throw new Error("Escribe un descuento válido.");
        return ask(db.from("discounts").insert({
          subscription_id: sub.id, kind, value, reason: text(form, "reason"), starts_on: sub.next_due_on, ends_on: once ? sub.next_due_on : null,
        }));
      }}>
      <div className="adm-two">
        <Select label="Tipo" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="percent">Porcentaje</option><option value="fixed">Monto fijo</option>
        </Select>
        <Input label={kind === "percent" ? "Porcentaje" : `Monto en ${sub.currency}`} name="value" inputMode="decimal" required />
      </div>
      <Input label="Motivo" name="reason" required maxLength={120} placeholder="Hermanos, beca, promoción" />
      <div role="radiogroup" aria-label="Duración">
        <label className="ag-choice"><input type="radio" name="length" checked={once} onChange={() => setOnce(true)} />Solo el próximo pago ({shortDate(sub.next_due_on)})</label>
        <label className="ag-choice"><input type="radio" name="length" checked={!once} onChange={() => setOnce(false)} />Todos los pagos, hasta que lo quite</label>
      </div>
    </ActionDialog>
  );
}

function RegisterPayment({ sub, onClose }: { sub: Subscription; onClose: () => void }) {
  const { db, data } = useAdmin();
  const methods = data.methods.filter((m) => m.active);
  const [methodId, setMethodId] = useState(methods[0]?.id ?? "");
  const method = methods.find((m) => m.id === methodId);
  const siblings = data.subscriptions.filter((s) =>
    s.representative_id === sub.representative_id && s.id !== sub.id && s.status === "active" && !s.has_pending_payment && s.currency === sub.currency);
  const [also, setAlso] = useState<string[]>([]);
  const due = [sub, ...siblings.filter((s) => also.includes(s.id))].reduce((sum, s) => sum + Number(s.amount_due), 0);

  if (!method) return <Dialog title="Registrar pago" onClose={onClose}><p className="ag-dialog__text">No hay métodos de pago activos. Agrega uno en Ajustes.</p></Dialog>;
  return (
    <ActionDialog title="Registrar pago" submit="Enviar a revisión" done="Pago cargado. Apruébalo en Revisar." onClose={onClose}
      work={async (form) => {
        const amount = parseAmount(text(form, "amount"));
        if (!(amount >= 0)) throw new Error("Escribe el monto que pagó.");
        const file = form.get("receipt") as File;
        const receipt = file.size ? await prepareReceipt(file) : null;
        return ask(db.rpc("submit_admin_payment", {
          p_representative_id: sub.representative_id,
          p_items: [sub.id, ...also].map((id) => ({ subscription_id: id, periods: 1 })),
          p_method_id: methodId, p_paid_amount: amount, p_paid_currency: text(form, "currency"), p_paid_on: text(form, "date"),
          p_reference: text(form, "reference") || null, p_receipt_type: receipt?.type ?? null, p_receipt_base64: receipt?.base64 ?? null,
        }));
      }}>
      <p className="adm-muted">Le toca {money(due, sub.currency)}.</p>
      {siblings.map((s) => (
        <label key={s.id} className="ag-choice">
          <input type="checkbox" checked={also.includes(s.id)} onChange={(e) => setAlso(e.target.checked ? [...also, s.id] : also.filter((id) => id !== s.id))} />
          También paga a {s.athlete_name} ({money(s.amount_due, s.currency)})
        </label>
      ))}
      <div className="adm-two">
        <Input label="Monto pagado" name="amount" inputMode="decimal" required />
        <Select label="Moneda" name="currency" defaultValue={sub.currency}><option value="USD">Dólares</option><option value="VES">Bolívares</option></Select>
        <Select label="Método" value={methodId} onChange={(e) => setMethodId(e.target.value)}>{methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
        <Input label="Fecha del pago" name="date" type="date" required defaultValue={data.today} max={data.today} />
      </div>
      <Input label={method.requires_reference ? "Referencia" : "Referencia (opcional)"} name="reference" required={method.requires_reference} />
      <Input label="Comprobante (opcional)" name="receipt" type="file" accept="image/*,application/pdf" />
    </ActionDialog>
  );
}
