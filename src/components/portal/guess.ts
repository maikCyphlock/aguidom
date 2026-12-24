import { convert } from "../payments/rates";

/** Lo que hace falta saber de una suscripción para adivinar qué cubre un pago. */
export type Payable = { id: string; currency: string; quotes: { amount_due: number }[] };
export type Covered = { ids: string[]; periods: number };

// Los redondeos y un cambio de tasa de unos días no deben impedir reconocer el monto.
const CLOSE = 0.04;

const total = (subs: Payable[], periods: number) => subs.reduce((sum, s) => sum + Number(s.quotes[periods - 1].amount_due), 0);
const close = (a: number, b: number) => Math.abs(a - b) <= b * CLOSE;

/** 15 son dólares y 14.234 son bolívares: gana la moneda en la que el monto se parece más a lo que toca. */
export function guessCurrency(amount: number, due: number, plan: string, rate?: number) {
  const other = plan === "USD" ? "VES" : "USD";
  const dueOther = convert(due, plan, other, rate);
  if (!dueOther || !(due > 0)) return undefined;
  const distance = (expected: number) => Math.abs(Math.log(amount / expected));
  return distance(due) <= distance(dueOther) ? plan : other;
}

/** Cuántos períodos alcanza a pagar ese monto para esos atletas, uno como mínimo. */
export function periodsFor(subs: Payable[], credited: number | undefined) {
  if (credited === undefined || subs.length === 0) return 1;
  const max = Math.min(...subs.map((s) => s.quotes.length));
  for (let n = max; n > 1; n--) if (total(subs, n) <= credited * (1 + CLOSE)) return n;
  return 1;
}

/** Qué atletas y períodos cubre un monto. Null si hay varias respuestas posibles: entonces se pregunta. */
export function guessCovered(subs: Payable[], credited: number | undefined): Covered | null {
  const all = subs.map((s) => s.id);
  if (subs.length === 1) return { ids: all, periods: periodsFor(subs, credited) };
  if (credited === undefined || subs.length > 6) return null;
  if (close(credited, total(subs, 1))) return { ids: all, periods: 1 };
  const found: Covered[] = [];
  for (let mask = 1; mask < 1 << subs.length; mask++) {
    const group = subs.filter((_, i) => mask & (1 << i));
    const max = Math.min(...group.map((s) => s.quotes.length));
    for (let n = 1; n <= max; n++) if (close(credited, total(group, n))) found.push({ ids: group.map((s) => s.id), periods: n });
  }
  return found.length === 1 ? found[0] : null;
}
