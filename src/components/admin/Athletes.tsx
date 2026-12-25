"use client";

import { useState } from "react";
import { usePaymentFields } from "@/components/payments/usePaymentFields";
import { ActionDialog, text } from "./ActionDialog";
import { useAdmin } from "./AdminApp";
import { type Subscription, ask } from "./api";
import { daysBetween, fromToday, matches, money, parseAmount, shortDate } from "./format";
import { Avatar, Badge, BillingBadge, Dialog, Empty, Icon, Input, Notice, Select } from "./ui";
import { WhatsApp, linkMessage, portalUrl, reminderMessage } from "./whatsapp";

type DialogName = "menu" | "edit" | "discount" | "payment" | "resume" | "cancel" | "renew" | "link";

const ORDER: Subscription["status"][] = ["active", "paused", "cancelled"];

/** Día local de un instante, como AAAA-MM-DD. */
const localDay = (instant: string) => new Date(instant).toLocaleDateString("en-CA");

/** El color dice si urge y el texto dice cuándo. */
function DueBadge({ sub, today }: { sub: Subscription; today: string }) {
  if (sub.has_pending_payment) return <Badge value={["info", "clock", "Por revisar"]} />;
  if (!["due_soon", "grace", "overdue"].includes(sub.billing_state)) return <BillingBadge state={sub.billing_state} />;
  const late = sub.billing_state === "overdue";
  return <Badge value={[late ? "danger" : "warning", late ? "alert" : "clock", fromToday(sub.next_due_on, today)]} />;
}

export default function Athletes() {
  const { data } = useAdmin();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Una suscripción cancelada solo se muestra si el atleta no tiene otra.
  const open = new Set(data.subscriptions.filter((s) => s.status !== "cancelled").map((s) => s.athlete_id));
  const latest = new Map<string, Subscription>();
  for (const s of data.subscriptions) if (s.status !== "cancelled" || !open.has(s.athlete_id)) latest.set(s.athlete_id, s);
  // Primero quien lleva más tiempo sin pagar.
  const all = Array.from(latest.values()).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.next_due_on.localeCompare(b.next_due_on));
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
                      <span className="ag-row__sub">{s.representative_name}</span>
                    </span>
                    <DueBadge sub={s} today={data.today} />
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
  // Los que ya se usaron no afectan el próximo pago.
  const discounts = data.discounts.filter((d) => d.subscription_id === sub.id && (!d.ends_on || d.ends_on >= sub.next_due_on));
  const live = sub.status !== "cancelled";
  const link = data.links.find((l) => l.representative_id === sub.representative_id);
  const due = ["due_soon", "grace", "overdue"].includes(sub.billing_state) && !sub.has_pending_payment;

  return (
    <section className="adm-card" aria-label={sub.athlete_name}>
      <button className="ag-button ag-button--plain adm-back" onClick={onBack}><Icon name="back" />Atletas</button>
      <div className="adm-person">
        <Avatar name={sub.athlete_name} />
        <div><h2>{sub.athlete_name}</h2><p className="adm-muted">{sub.representative_name}</p></div>
        <button className="ag-button ag-button--icon" aria-label="Más opciones" aria-haspopup="dialog" onClick={() => setDialog("menu")}><Icon name="dots" /></button>
      </div>
      <Countdown sub={sub} />
      {sub.has_pending_payment
        ? <Notice>Tiene un pago por revisar.</Notice>
        : sub.status === "active" && <button className="ag-button ag-button--primary ag-button--block" onClick={() => setDialog("payment")}><Icon name="cash" />Registrar pago</button>}
      {sub.status === "paused" && <button className="ag-button ag-button--primary ag-button--block" onClick={() => setDialog("resume")}>Reactivar</button>}
      {!live && <button className="ag-button ag-button--primary ag-button--block" onClick={() => setDialog("renew")}>Nueva suscripción</button>}
      <div className="adm-tiles">
        {due && <WhatsApp className="adm-tile" href={reminderMessage(data, sub)}><Icon name="bell" />Recordar</WhatsApp>}
        {link && <WhatsApp className="adm-tile" href={linkMessage(data, sub)}><Icon name="chat" />Enviar enlace</WhatsApp>}
        {link && (
          <a className="adm-tile" href={portalUrl(link)} target="_blank" rel="noopener">
            <Icon name="eye" />Ver portal
            <small>{link.last_used_at ? `Visto ${fromToday(localDay(link.last_used_at), data.today).toLowerCase()}` : "Sin abrir"}</small>
          </a>
        )}
        {live && <button className="adm-tile" onClick={() => setDialog("discount")}><Icon name="percent" />Descuento</button>}
      </div>
      {live && discounts.length > 0 && (
        <ul className="adm-chips" aria-label="Descuentos">
          {discounts.map((d) => (
            <li key={d.id} className="adm-chip">
              <strong>−{d.kind === "percent" ? `${Number(d.value)} %` : money(d.value, sub.currency)}</strong>
              <span>{d.reason}<small>{d.ends_on === d.starts_on ? `Solo el ${shortDate(d.starts_on)}` : d.ends_on ? `Hasta el ${shortDate(d.ends_on)}` : d.starts_on > sub.next_due_on ? `Desde el ${shortDate(d.starts_on)}` : "Siempre"}</small></span>
              <button className="ag-button ag-button--icon ag-button--plain" disabled={busy} aria-label={`Quitar descuento ${d.reason}`} onClick={() => act(
                () => ask(db.from("discounts").delete().eq("id", d.id)), "Descuento quitado",
              )}><Icon name="x" /></button>
            </li>
          ))}
        </ul>
      )}
      {dialog === "menu" && (
        <Dialog title={sub.athlete_name} onClose={close}>
          <div className="adm-menu">
            <button className="ag-row" onClick={() => setDialog("edit")}><Icon name="edit" />Editar datos</button>
            {sub.status === "active" && <button className="ag-row" disabled={busy} onClick={() => { close(); act(
              () => ask(db.rpc("set_subscription_status", { p_subscription_id: sub.id, p_status: "paused" })), "Suscripción en pausa",
            ); }}><Icon name="pause" />Pausar</button>}
            {link && <button className="ag-row" onClick={() => setDialog("link")}><Icon name="link" />Cambiar enlace</button>}
            {live && <button className="ag-row adm-menu__danger" onClick={() => setDialog("cancel")}><Icon name="x" />Cancelar suscripción</button>}
          </div>
          <button className="ag-button ag-button--block" onClick={close}>Cerrar</button>
        </Dialog>
      )}
      {dialog === "link" && (
        <ActionDialog title={`¿Cambiar el enlace de ${sub.representative_name}?`} submit="Cambiar" done="Enlace cambiado. Envíale el nuevo." onClose={close}
          work={() => ask(db.rpc("renew_access_link", { p_representative_id: sub.representative_id }))}>
          <p className="ag-dialog__text">El enlace actual deja de funcionar enseguida. Quien tenga el enlace puede ver sus pagos y subir comprobantes, así que cámbialo si llegó a otra persona.</p>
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

/** La pista se vacía a medida que se acerca el próximo pago. */
function Countdown({ sub }: { sub: Subscription }) {
  const { data } = useAdmin();
  const active = sub.status === "active";
  const days = daysBetween(data.today, sub.next_due_on);
  const months = data.plans.find((p) => p.id === sub.plan_id)?.interval_months ?? 1;
  const left = active ? Math.min(100, Math.max(0, (days / (months * 30)) * 100)) : 0;
  const tone = !active || sub.billing_state === "up_to_date" ? "" : sub.billing_state === "overdue" ? " ag-track--danger" : " ag-track--warning";
  const lane = { x: 9, y: 9, width: 282, height: 114, rx: 57 };
  const count = Math.abs(days);
  const unit = count === 1 ? "día" : "días";

  return (
    <div className="ag-widget adm-due">
      <div className="ag-widget__head">
        <span>{sub.plan_name}</span>
        <span className="ag-widget__number ag-widget__number--sm">
          {sub.discount_amount > 0 && <><span className="adm-sr">Antes </span><s>{money(sub.list_amount, sub.currency)}</s> </>}
          {money(sub.amount_due, sub.currency)}
        </span>
      </div>
      <div className={`ag-track${tone}`}>
        <svg viewBox="0 0 300 132" aria-hidden="true">
          <rect className="ag-track__lane" {...lane} />
          {left > 0 && <rect className="ag-track__run" {...lane} pathLength={100} strokeDasharray={`${left} 100`} />}
          {left > 0 && <rect className="ag-track__dot" {...lane} pathLength={100} strokeDasharray=".01 200" strokeDashoffset={-left} />}
          <rect className="ag-track__line" x={23} y={23} width={254} height={86} rx={43} />
        </svg>
        <div className="ag-track__label">
          {!active && <strong className="adm-due__word">{sub.status === "paused" ? "En pausa" : "Cancelada"}</strong>}
          {active && <strong>{days === 0 ? "Hoy" : count}</strong>}
          {active && (days === 0 ? "toca pagar" : days < 0 ? `${unit} de atraso` : `${unit} para pagar`)}
        </div>
      </div>
      {active && <p className="adm-due__date"><Icon name="day" />{shortDate(sub.next_due_on)}</p>}
    </div>
  );
}

export function PlanFields({ defaultPlan }: { defaultPlan?: string }) {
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
  const [methodId, setMethodId] = useState((methods.find((m) => m.requires_receipt) ?? methods[0])?.id ?? "");
  const method = methods.find((m) => m.id === methodId);
  const siblings = data.subscriptions.filter((s) =>
    s.representative_id === sub.representative_id && s.id !== sub.id && s.status === "active" && !s.has_pending_payment && s.currency === sub.currency);
  const [also, setAlso] = useState<string[]>([]);
  const due = [sub, ...siblings.filter((s) => also.includes(s.id))].reduce((sum, s) => sum + Number(s.amount_due), 0);

  const { fields, payload } = usePaymentFields({ today: data.today, rates: data.rates, due, currency: sub.currency, method, receiptRequired: false });

  if (!method) return <Dialog title="Registrar pago" onClose={onClose}><p className="ag-dialog__text">No hay métodos de pago activos. Agrega uno en Ajustes.</p></Dialog>;
  return (
    <ActionDialog title="Registrar pago" submit="Enviar a revisión" done="Pago cargado. Apruébalo en Pagos." onClose={onClose}
      work={async () => ask(db.rpc("submit_admin_payment", {
        p_representative_id: sub.representative_id,
        p_items: [sub.id, ...also].map((id) => ({ subscription_id: id, periods: 1 })),
        p_method_id: methodId, ...(await payload()),
      }))}>
      {siblings.map((s) => (
        <label key={s.id} className="ag-choice">
          <input type="checkbox" checked={also.includes(s.id)} onChange={(e) => setAlso(e.target.checked ? [...also, s.id] : also.filter((id) => id !== s.id))} />
          También paga a {s.athlete_name} ({money(s.amount_due, s.currency)})
        </label>
      ))}
      <Select label="Método" value={methodId} onChange={(e) => setMethodId(e.target.value)}>{methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
      {fields}
    </ActionDialog>
  );
}
