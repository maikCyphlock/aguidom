"use client";

import type { ReactNode } from "react";
import { useAdmin } from "./AdminApp";
import type { Data, Subscription } from "./api";
import { Talk } from "./Talk";
import { Avatar, Badge, BillingBadge, Icon } from "./ui";
import { familyMessage, whatsappNumber } from "./whatsapp";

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

/** Familia ya inscrita, o alguien que solo ha escrito. `bare`: sin la conversación, cuando se llega desde ella. */
export function Family({ phone, back, onBack, bare }: { phone: string; back: string; onBack: () => void; bare?: boolean }) {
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
      {!bare && <Talk phone={phone} suggestion={familyMessage(data, family)} />}
      {bare && family.length === 0 && <p className="adm-muted">Todavía no está inscrito ni en la lista de interesados.</p>}
    </section>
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
