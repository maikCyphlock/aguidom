import type { ReactNode } from "react";
import type { AccessLink, Data, Payment, Prospect, Subscription } from "./api";
import { shortDate, weekDay } from "./format";

/** Teléfonos de Venezuela sin código de país, como 0412 1234567, y también internacionales. */
export function whatsappNumber(phone: string) {
  const digits = phone.replace(/\D/g, "").replace(/^00/, "");
  if (digits.startsWith("0")) return `58${digits.slice(1)}`;
  return digits.length === 10 && digits.startsWith("4") ? `58${digits}` : digits;
}

/** La llave va después del #, que el navegador no envía al servidor. */
export const portalUrl = (link: AccessLink) => `${window.location.origin}/pagos#${link.id}`;

type Person = Pick<Subscription, "representative_id" | "representative_name" | "phone">;

function personValues(data: Data, person: Person, values: Record<string, string> = {}): Record<string, string> {
  const link = data.links.find((l) => l.representative_id === person.representative_id);
  return {
    representante: person.representative_name.trim().split(/\s+/)[0],
    enlace: link ? portalUrl(link) : "",
    ...values,
  };
}

const message = (data: Data, template: string, person: Person, values?: Record<string, string>) =>
  manualLink(person.phone, fill(data, template, personValues(data, person, values)).body);

/** Texto propuesto, con lo que Meta necesita para enviarlo como plantilla. */
export type Suggestion = { key: string; body: string; params: string[] };

function fill(data: Data, key: string, values: Record<string, string>): Suggestion {
  const template = data.templates.find((t) => t.key === key)?.body ?? "";
  const params: string[] = [];
  // Una llave mal escrita se deja a la vista, para que se note antes de enviar.
  const body = template.replace(/\{(\w+)\}/g, (whole, name) => { const value = values[name] ?? whole; params.push(value); return value; });
  return { key, body, params };
}

export const manualLink = (phone: string, body: string) => `https://wa.me/${whatsappNumber(phone)}?text=${encodeURIComponent(body)}`;

/** El mensaje depende de en qué va: primer contacto, prueba acordada, prueba hecha o sin respuesta. */
export function prospectMessage(data: Data, p: Prospect) {
  const key = p.trial_on ? (p.trial_on >= data.today ? "trial_reminder" : "trial_after") : p.contacted_on ? "prospect_follow_up" : "prospect_first";
  return fill(data, key, {
    nombre: p.full_name.trim().split(/\s+/)[0],
    atleta: p.athlete_name ?? "",
    prueba: p.trial_on ? weekDay(p.trial_on) : "",
  });
}

/** Solo propone algo si a la familia le toca pagar. */
export function familyMessage(data: Data, family: Subscription[]) {
  const due = family.find((s) => ["due_soon", "grace", "overdue"].includes(s.billing_state) && !s.has_pending_payment);
  return due ? fill(data, "payment_reminder", personValues(data, due, subValues(due))) : null;
}

const subValues = (sub: Subscription) => ({ atleta: sub.athlete_name, vence: shortDate(sub.next_due_on) });

export const linkMessage = (data: Data, sub: Subscription) => message(data, "portal_link", sub, subValues(sub));
export const reminderMessage = (data: Data, sub: Subscription) => message(data, "payment_reminder", sub, subValues(sub));

/** Aviso de un pago ya revisado, con su resultado. */
export function reviewMessage(data: Data, payment: Payment) {
  const person = data.subscriptions.find((s) => s.representative_id === payment.representative_id);
  if (!person || payment.status === "pending") return null;
  const covered = new Set(payment.payment_items.map((i) => i.subscription_id));
  const dates = payment.payment_items.flatMap((i) => (i.period_end ? [shortDate(i.period_end)] : []));
  return message(data, payment.status === "approved" ? "payment_approved" : "payment_rejected", person, {
    atleta: data.subscriptions.filter((s) => covered.has(s.id)).map((s) => s.athlete_name).join(" y "),
    motivo: payment.rejection_reason ?? "",
    vence: Array.from(new Set(dates)).join(" y "),
  });
}

/** Abre WhatsApp con el mensaje escrito; quien administra decide si lo envía. */
export const WhatsApp = ({ href, className = "ag-button ag-button--tinted", children }: { href: string | null; className?: string; children: ReactNode }) =>
  href && <a className={className} href={href} target="_blank" rel="noopener">{children}</a>;
