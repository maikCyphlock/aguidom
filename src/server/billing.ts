// Cálculos de cobro, sin base de datos. Los montos se suman en céntimos.

export type Settings = {
  timezone: string; cutoff_day: number | null; grace_days: number; due_soon_days: number;
  underpaid_tolerance: number; follow_up_days: number; auto_prospects: number;
};
export type Discount = { kind: string; value: number; starts_on: string; ends_on: string | null };
export type Subscription = {
  id: string; status: string; next_due_on: string; starts_on: string; anchor_day: number; paused_on: string | null;
  price: number; currency: string; interval_months: number; discounts: Discount[];
};
export type Rate = { day: string; rate: number; source: string };

export const cents = (amount: number) => Math.round(amount * 100 + Math.sign(amount) * 1e-6);

export const today = (timezone: string, at = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utc(value)) && new Date(utc(value)).toISOString().startsWith(value);
export const addDays = (day: string, n: number) => new Date(utc(day) + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / 864e5);
const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const monthLength = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Suma meses conservando el día de corte: 31 ene -> 28 feb -> 31 mar. */
export function addMonths(day: string, months: number, anchor: number) {
  const [y, m] = parts(day);
  const index = y * 12 + (m - 1) + months;
  const [year, month] = [Math.floor(index / 12), (index % 12) + 1];
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(anchor, monthLength(year, month))).padStart(2, "0")}`;
}

export const moveDue = (sub: Subscription, months: number, settings: Settings, from = sub.next_due_on) =>
  addMonths(from, months, settings.cutoff_day ?? sub.anchor_day);

/** Cuánto toca. Los descuentos se evalúan período por período: uno de un mes no se cuela en los adelantados. */
export function quote(sub: Subscription, periods: number, settings: Settings) {
  const price = cents(sub.price);
  let discount = 0;
  for (let n = 0; n < periods; n++) {
    const dueOn = n === 0 ? sub.next_due_on : moveDue(sub, n * sub.interval_months, settings);
    const off = sub.discounts
      .filter((d) => dueOn >= d.starts_on && (d.ends_on === null || dueOn <= d.ends_on))
      .reduce((sum, d) => sum + (d.kind === "percent" ? Math.round((price * d.value) / 100 + 1e-6) : cents(d.value)), 0);
    discount += Math.min(price, off);
  }
  return { list_amount: (price * periods) / 100, discount_amount: discount / 100, amount_due: (price * periods - discount) / 100, currency: sub.currency };
}

export function billingState(sub: Subscription, now: string, settings: Settings) {
  if (sub.status !== "active") return sub.status;
  if (now > addDays(sub.next_due_on, settings.grace_days)) return "overdue";
  if (now > sub.next_due_on) return "grace";
  return now >= addDays(sub.next_due_on, -settings.due_soon_days) ? "due_soon" : "up_to_date";
}

/**
 * Próximo pago si se reactiva ese día. La pausa congela el saldo: quien debía
 * sigue debiendo lo mismo y quien pagó por adelantado no pierde meses.
 */
export function resumeDate(sub: Subscription, resumeOn: string, settings: Settings) {
  const paused = sub.paused_on!;
  const until = resumeOn > paused ? resumeOn : paused;
  const [y1, m1, d1] = parts(paused);
  const [y2, m2, d2] = parts(until);
  let months = (y2 - y1) * 12 + (m2 - m1);
  let days = d2 - d1;
  if (days < 0) { months--; days += monthLength(y1, m1); }
  if (days === 0) return moveDue(sub, months, settings);
  return addDays(addMonths(sub.next_due_on, months, parts(sub.next_due_on)[2]), days);
}

/** La última tasa publicada hasta ese día. Diez días cubren los feriados más largos. La escrita a mano manda. */
export function rateOn(rates: Rate[], day: string) {
  const oldest = addDays(day, -10);
  return rates.filter((r) => r.day <= day && r.day >= oldest)
    .reduce<Rate | undefined>((best, r) => (!best || r.day > best.day || (r.day === best.day && r.source > best.source) ? r : best), undefined);
}

/** Lo pagado, en la moneda del plan, a la tasa de la fecha del pago. */
export function credit(paid: { paid_amount: number; paid_currency: string; currency: string; paid_on: string }, rates: Rate[]) {
  if (paid.paid_currency === paid.currency) return { exchange_rate: null, rate_day: null, credited_amount: paid.paid_amount };
  const rate = rateOn(rates, paid.paid_on);
  if (!rate) return { exchange_rate: null, rate_day: null, credited_amount: null };
  const amount = paid.paid_currency === "VES" ? paid.paid_amount / rate.rate : paid.paid_amount * rate.rate;
  return { exchange_rate: rate.rate, rate_day: rate.day, credited_amount: cents(amount) / 100 };
}
