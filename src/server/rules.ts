import { type Discount, type Rate, type Settings, type Subscription, addDays, billingState, cents, credit, daysBetween, isDay, moveDue, quote, resumeDate, today } from "./billing";
import { type Row, RuleError, type Tx } from "./d1";
import { phoneKey } from "./people";

// Las reglas de pago. Cada función recibe una transacción que solo guarda si
// nadie escribió mientras tanto (ver d1.ts): aquí no hace falta pensar en turnos.

export const id = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const fail = (message: string): never => { throw new RuleError(message); };

export type Payment = {
  id: string; representative_id: string; status: string; source: string; method_id: string; method_name: string; reference: string | null;
  amount_due: number; currency: string; paid_amount: number; paid_currency: string; paid_on: string;
};
type Item = { id: string; subscription_id: string; periods: number; months: number; period_start: string | null; period_end: string | null };
export type FullSub = Subscription & {
  athlete_id: string; athlete_name: string; representative_id: string; representative_name: string; phone: string;
  binance_cents: number | null; plan_id: string; plan_name: string; pending: number;
};
type Receipt = { type: string; base64: string } | null;

export const loadSettings = async (tx: Tx) => (await tx.first<Settings>("select * from settings"))!;
const loadRates = (tx: Tx) => tx.all<Rate>("select day, rate, source from exchange_rates");

const SUBS = `from subscriptions s join athletes a on a.id = s.athlete_id join representatives r on r.id = a.representative_id
  join plans p on p.id = s.plan_id`;
export async function loadSubs(tx: Tx, where = "true", ...values: unknown[]): Promise<FullSub[]> {
  const subs = await tx.all<FullSub>(`select s.id, s.athlete_id, s.plan_id, s.status, s.starts_on, s.next_due_on, s.anchor_day, s.paused_on,
      a.full_name as athlete_name, a.representative_id, r.full_name as representative_name, r.phone, r.binance_cents,
      p.name as plan_name, p.price, p.currency, p.interval_months,
      exists (select 1 from payment_items i join payments y on y.id = i.payment_id where i.subscription_id = s.id and y.status = 'pending') as pending
    ${SUBS} where ${where} order by s.next_due_on, a.full_name, s.id`, ...values);
  const discounts = await tx.all<Discount & { subscription_id: string }>(
    `select d.* from discounts d where d.subscription_id in (select s.id ${SUBS} where ${where})`, ...values);
  return subs.map((s) => ({ ...s, discounts: discounts.filter((d) => d.subscription_id === s.id) }));
}

export async function overview(tx: Tx) {
  const [settings, subs] = [await loadSettings(tx), await loadSubs(tx)];
  const day = today(settings.timezone);
  return subs.map((s) => ({
    id: s.id, athlete_id: s.athlete_id, athlete_name: s.athlete_name, representative_id: s.representative_id,
    representative_name: s.representative_name, phone: s.phone, plan_id: s.plan_id, plan_name: s.plan_name,
    status: s.status, next_due_on: s.next_due_on, ...quote(s, 1, settings), billing_state: billingState(s, day, settings),
    has_pending_payment: Boolean(s.pending), resume_due_on: s.status === "paused" ? resumeDate(s, day, settings) : null,
  }));
}

// Pagos ---------------------------------------------------------------------

type Submit = {
  source: "portal" | "admin" | "binance"; representative: string; items: unknown; method: string;
  amount: unknown; currency: unknown; paidOn: unknown; reference?: unknown; receipt?: Receipt;
};

async function submit(tx: Tx, p: Submit) {
  const settings = await loadSettings(tx);
  const method = await tx.first<{ id: string; name: string; requires_reference: number; requires_receipt: number }>("select * from payment_methods where id = ? and active", p.method);
  if (!method) throw new RuleError("Método de pago no disponible");
  const reference = text(p.reference) || null;
  if (method.requires_reference && !reference) fail("Falta la referencia del pago");
  // El administrador puede cargar un pago sin foto (por ejemplo, efectivo).
  if (method.requires_receipt && p.source === "portal" && !p.receipt) fail("Falta la foto del comprobante");
  if (!isDay(p.paidOn) || p.paidOn > today(settings.timezone)) fail("La fecha del pago no es válida");
  const amount = Number(p.amount);
  if (!Number.isFinite(amount) || amount < 0 || (p.currency !== "USD" && p.currency !== "VES")) throw new RuleError("El monto no es válido", "23514");
  if (!Array.isArray(p.items) || p.items.length === 0 || p.items.length > 20) fail("El pago no indica a qué atleta corresponde");

  const subs = await loadSubs(tx, "a.representative_id = ? and s.status = 'active'", p.representative);
  const items = (p.items as { subscription_id: string; periods?: number }[]).map((x) => {
    const periods = x.periods ?? 1;
    if (!Number.isInteger(periods) || periods < 1 || periods > 12) fail("Cantidad de períodos no válida");
    const sub = subs.find((s) => s.id === x.subscription_id) ?? fail("La suscripción no está activa o no es de este representante");
    if (sub.pending) fail("Ya hay un pago en revisión para este atleta");
    return { id: id(), sub, periods, months: periods * sub.interval_months, ...quote(sub, periods, settings) };
  });
  const currency = items[0].currency;
  if (items.some((i) => i.currency !== currency)) fail("No se pueden mezclar monedas en un mismo pago");

  const payment = {
    id: id(), representative_id: p.representative, status: "pending", source: p.source, method_id: method.id, method_name: method.name, reference,
    amount_due: items.reduce((sum, i) => sum + cents(i.amount_due), 0) / 100, currency,
    paid_amount: cents(amount) / 100, paid_currency: p.currency as string, paid_on: p.paidOn as string,
  };
  const rates = payment.currency === payment.paid_currency ? [] : await loadRates(tx);
  tx.insert("payments", { ...payment, submitted_at: now(), ...credit(payment, rates) });
  if (p.receipt) tx.insert("receipts", { payment_id: payment.id, content_type: p.receipt.type, data: p.receipt.base64 });
  for (const i of items) {
    tx.insert("payment_items", { id: i.id, payment_id: payment.id, subscription_id: i.sub.id, periods: i.periods, months: i.months,
      plan_name: i.sub.plan_name, list_amount: i.list_amount, discount_amount: i.discount_amount, amount_due: i.amount_due });
  }
  return { payment, items };
}

const receipt = (type: unknown, base64: unknown): Receipt => {
  if (typeof base64 !== "string" || !base64) return null;
  if (base64.length > 682_668) fail("La foto pesa demasiado");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) fail("La foto no se pudo leer");
  return { type: String(type), base64 };
};

/** Corre el vencimiento y cierra el pago. Con `rates` calcula lo abonado a la tasa vigente. */
async function approve(tx: Tx, payment: Payment, items: { id: string; months: number; sub: FullSub }[], reviewer: string | null, settings: Settings) {
  const paid = credit(payment, payment.currency === payment.paid_currency ? [] : await loadRates(tx));
  if (paid.credited_amount === null) {
    fail(`Falta la tasa del ${payment.paid_on.split("-").reverse().join("/")}. Cárgala en Ajustes y vuelve a aprobar`);
  }
  for (const item of items) {
    if (item.sub.status === "cancelled") fail("La suscripción fue cancelada; rechaza el pago o crea una nueva");
    const end = moveDue(item.sub, item.months, settings);
    tx.update("payment_items", item.id, { period_start: item.sub.next_due_on, period_end: end });
    tx.update("subscriptions", item.sub.id, { next_due_on: end });
    item.sub.next_due_on = end;
  }
  tx.update("payments", payment.id, { status: "approved", reviewed_by: reviewer, reviewed_at: now(), ...paid });
}

const findPayment = (tx: Tx, paymentId: unknown) => tx.first<Payment>("select * from payments where id = ?", paymentId);
async function itemsOf(tx: Tx, paymentId: string) {
  const items = await tx.all<Item>("select * from payment_items where payment_id = ? order by subscription_id", paymentId);
  const subs = await loadSubs(tx, "s.id in (select subscription_id from payment_items where payment_id = ?)", paymentId);
  return items.map((item) => ({ ...item, sub: subs.find((s) => s.id === item.subscription_id)! }));
}

export async function approvePayment(tx: Tx, paymentId: unknown, reviewer: string | null) {
  const payment = (await findPayment(tx, paymentId)) ?? fail("El pago no existe");
  if (payment.status !== "pending") fail("Este pago ya fue revisado");
  await approve(tx, payment, await itemsOf(tx, payment.id), reviewer, await loadSettings(tx));
  // El dinero de Binance que le corresponde queda usado.
  if (/binance/i.test(payment.method_name) && !(await tx.first("select 1 from binance_received where payment_id = ?", payment.id))) {
    const received = (await tx.all<{ id: string; amount: number; received_on: string }>("select * from binance_received where payment_id is null"))
      .filter((r) => cents(r.amount) === cents(payment.paid_amount) && Math.abs(daysBetween(r.received_on, payment.paid_on)) <= 3);
    if (received.length === 1) tx.update("binance_received", received[0].id, { payment_id: payment.id });
  }
}

export async function rejectPayment(tx: Tx, paymentId: unknown, reason: unknown, reviewer: string) {
  if (!text(reason)) fail("Indica el motivo del rechazo");
  if ((await findPayment(tx, paymentId))?.status !== "pending") fail("El pago no existe o ya fue revisado");
  tx.update("payments", paymentId as string, { status: "rejected", rejection_reason: text(reason), reviewed_by: reviewer, reviewed_at: now() });
}

/** Devuelve a la cola un pago ya revisado. Si estaba aprobado, el vencimiento retrocede lo que avanzó. */
export async function reopenPayment(tx: Tx, paymentId: unknown) {
  const payment = (await findPayment(tx, paymentId)) ?? fail("El pago no existe");
  if (payment.status === "pending") fail("Este pago ya está en revisión");
  const settings = await loadSettings(tx);
  for (const item of await itemsOf(tx, payment.id)) {
    if (item.sub.pending) fail("Este atleta ya tiene otro pago en revisión");
    if (payment.status !== "approved") continue;
    if (await tx.first(`select 1 from payment_items i join payments p on p.id = i.payment_id
        where i.subscription_id = ? and p.status = 'approved' and i.period_start > ?`, item.subscription_id, item.period_start)) {
      fail("Hay un pago aprobado posterior; reábrelo primero");
    }
    // Si hubo una pausa después, el vencimiento ya no es period_end.
    const back = item.sub.next_due_on === item.period_end ? item.period_start! : moveDue(item.sub, -item.months, settings);
    tx.update("subscriptions", item.sub.id, { next_due_on: back < item.sub.starts_on ? item.sub.starts_on : back });
    tx.update("payment_items", item.id, { period_start: null, period_end: null });
  }
  tx.update("payments", payment.id, { status: "pending", rejection_reason: null, reviewed_by: null, reviewed_at: null,
    ...credit(payment, await loadRates(tx)) });
}

type SubmitArgs = Record<string, unknown>;
export async function submitAdminPayment(tx: Tx, a: SubmitArgs) {
  return (await submit(tx, { source: "admin", representative: String(a.p_representative_id), items: a.p_items, method: String(a.p_method_id),
    amount: a.p_paid_amount, currency: a.p_paid_currency, paidOn: a.p_paid_on, reference: a.p_reference,
    receipt: receipt(a.p_receipt_type, a.p_receipt_base64) })).payment.id;
}

// Portal --------------------------------------------------------------------
// El id de access_links es aleatorio y hace de llave: quien lo tiene ve y sube
// pagos de esa familia y nada más.

export const familyOf = async (tx: Tx, link: unknown) => {
  const found = await tx.first<{ id: string; representative_id: string; last_used_at: string | null }>("select * from access_links where id = ? and revoked_at is null", link);
  // El panel muestra el día en que lo abrieron: basta anotarlo cada hora.
  if (found && (!found.last_used_at || Date.parse(found.last_used_at) < Date.now() - 36e5)) tx.update("access_links", found.id, { last_used_at: now() });
  return found?.representative_id;
};

export async function portalSubmit(tx: Tx, a: SubmitArgs) {
  const family = (await familyOf(tx, a.p_link)) ?? fail("Este enlace ya no funciona. Pide uno nuevo al club.");
  if (!(Number(a.p_paid_amount) > 0)) fail("Escribe el monto que pagaste");
  if (text(a.p_reference).length > 60) fail("La referencia es demasiado larga");
  return (await submit(tx, { source: "portal", representative: family, items: a.p_items, method: String(a.p_method_id),
    amount: a.p_paid_amount, currency: a.p_paid_currency, paidOn: a.p_paid_on, reference: a.p_reference,
    receipt: receipt(a.p_receipt_type, a.p_receipt_base64) })).payment.id;
}

/** Todo lo que muestra el portal. Null si el enlace no existe o se anuló. */
export async function portalView(tx: Tx, link: unknown) {
  const family = await familyOf(tx, link);
  if (!family) return null;
  const settings = await loadSettings(tx);
  const day = today(settings.timezone);
  const subs = (await loadSubs(tx, "a.representative_id = ? and s.status <> 'cancelled'", family)).sort((a, b) => a.athlete_name.localeCompare(b.athlete_name));
  const person = (await tx.first<{ full_name: string; binance_cents: number | null }>("select full_name, binance_cents from representatives where id = ?", family))!;
  const payments = await tx.all<Row>(`select y.id, y.status, y.paid_amount, y.paid_currency, y.paid_on, y.submitted_at, y.method_name, y.reference, y.rejection_reason,
      (select json_group_array(a.full_name) from payment_items i join subscriptions s on s.id = i.subscription_id join athletes a on a.id = s.athlete_id where i.payment_id = y.id) as athletes
    from payments y where y.representative_id = ? order by y.submitted_at desc limit 24`, family);
  const methods = await tx.all<Row>("select id, name, details, requires_reference, requires_receipt from payment_methods where active order by name");
  const rates = await tx.all<Rate>("select day, rate, source from exchange_rates where day between ? and ? order by day desc, source desc", addDays(day, -400), day);
  const sync = await tx.first<{ synced_at: string | null }>("select synced_at from binance_sync");
  const connected = Boolean(sync?.synced_at && Date.parse(sync.synced_at) > Date.now() - 3 * 864e5);
  return {
    today: day,
    representative_name: person.full_name,
    subscriptions: subs.map((s) => ({
      id: s.id, athlete_name: s.athlete_name, plan_name: s.plan_name, status: s.status, next_due_on: s.next_due_on, currency: s.currency,
      billing_state: billingState(s, day, settings), has_pending_payment: Boolean(s.pending), interval_months: s.interval_months,
      // Lo que toca por 1, 2... 6 períodos, con sus descuentos.
      quotes: [1, 2, 3, 4, 5, 6].map((n) => { const q = quote(s, n, settings); return { amount_due: q.amount_due, discount_amount: q.discount_amount }; }),
    })),
    payments: payments.map((p) => ({ ...p, athletes: (JSON.parse(p.athletes as string) as string[]).sort() })),
    methods: methods.map((m) => ({ ...m, requires_reference: Boolean(m.requires_reference), requires_receipt: Boolean(m.requires_receipt) })),
    rates: rates.filter((r, i) => i === 0 || rates[i - 1].day !== r.day).map(({ day, rate }) => ({ day, rate })),
    binance_cents: connected ? person.binance_cents : null,
  };
}

// Inscripciones -------------------------------------------------------------

async function subscribe(tx: Tx, athleteId: unknown, planId: unknown, startsOn: unknown) {
  if (!isDay(startsOn)) throw new RuleError("Revisa la fecha de inicio");
  if (!(await tx.first("select 1 from plans where id = ? and active", planId))) fail("El plan no está disponible");
  const sub = id();
  tx.insert("subscriptions", { id: sub, athlete_id: athleteId, plan_id: planId, starts_on: startsOn, next_due_on: startsOn, anchor_day: Number(startsOn.slice(8)), created_at: now() });
  return sub;
}
export const createSubscription = (tx: Tx, a: SubmitArgs) => subscribe(tx, a.p_athlete_id, a.p_plan_id, a.p_starts_on);

/** Alta completa en un solo paso. Sin p_representative_id crea al representante, con su enlace y sus céntimos. */
export async function registerAthlete(tx: Tx, a: SubmitArgs) {
  let representative = a.p_representative_id as string | null | undefined;
  if (!representative) {
    representative = id();
    const used = new Set((await tx.all<{ binance_cents: number }>("select binance_cents from representatives")).map((r) => r.binance_cents));
    const free = Array.from({ length: 99 }, (_, i) => i + 1).find((n) => !used.has(n)) ?? null;
    tx.insert("representatives", { id: representative, full_name: text(a.p_representative_name), phone: text(a.p_phone), phone_key: phoneKey(a.p_phone), binance_cents: free, created_at: now() });
    tx.insert("access_links", { id: id(), representative_id: representative, created_at: now() });
  }
  if (a.p_birth_date && !isDay(a.p_birth_date)) fail("Revisa la fecha de nacimiento");
  const athlete = id();
  tx.insert("athletes", { id: athlete, representative_id: representative, full_name: text(a.p_athlete_name), birth_date: a.p_birth_date || null, created_at: now() });
  return { athlete, subscription: await subscribe(tx, athlete, a.p_plan_id, a.p_starts_on) };
}

/** Pausar, cancelar o reactivar. Al reactivar, el próximo pago toca en p_resume_on; si no se indica, la pausa congela el saldo. */
export async function setSubscriptionStatus(tx: Tx, a: SubmitArgs) {
  const settings = await loadSettings(tx);
  const [sub] = await loadSubs(tx, "s.id = ?", a.p_subscription_id);
  if (!sub) fail("La suscripción no existe");
  if (sub.status === "cancelled") fail("Una suscripción cancelada no se reactiva; crea una nueva");
  const status = String(a.p_status);
  const day = today(settings.timezone);
  let due = sub.next_due_on;
  if (sub.status === "paused" && status === "active") {
    if (a.p_resume_on && !isDay(a.p_resume_on)) fail("Revisa la fecha");
    const resume = (a.p_resume_on as string) || resumeDate(sub, day, settings);
    if (resume > due) due = resume;
  }
  const [y, m, d] = due.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  tx.update("subscriptions", sub.id, {
    status, next_due_on: due, paused_on: status === "paused" ? sub.paused_on ?? day : null,
    // Conserva el día de pago (31 aunque pase por febrero) salvo que cambie.
    anchor_day: d === Math.min(sub.anchor_day, last) ? sub.anchor_day : d,
  });
}

export async function renewAccessLink(tx: Tx, representative: unknown) {
  const link = id();
  tx.write("update access_links set revoked_at = ? where representative_id = ? and revoked_at is null", now(), representative);
  tx.insert("access_links", { id: link, representative_id: representative, created_at: now() });
  return link;
}

export async function enrollProspect(tx: Tx, a: SubmitArgs) {
  const person = await tx.first<{ status: string; full_name: string; phone: string }>("select * from prospects where id = ?", a.p_prospect_id);
  if (person?.status !== "open") throw new RuleError("Este interesado ya no está abierto");
  const { athlete, subscription } = await registerAthlete(tx, { ...a, p_representative_name: person.full_name, p_phone: person.phone });
  tx.update("prospects", String(a.p_prospect_id), { status: "enrolled", closed_at: now(), athlete_name: text(a.p_athlete_name), athlete_id: athlete });
  return subscription;
}

// Tasas ---------------------------------------------------------------------

/** Una tasa nueva o corregida recalcula solo lo que sigue en revisión. En una instrucción, por el tope de consultas. */
export async function refreshPending(tx: Tx, rates: Rate[]) {
  const pending = await tx.all<Payment & { exchange_rate: number | null; rate_day: string | null }>("select * from payments where status = 'pending' and paid_currency <> currency");
  const changed = pending.map((p) => ({ p, next: credit(p, rates) }))
    .filter(({ p, next }) => next.exchange_rate !== p.exchange_rate || next.rate_day !== p.rate_day);
  if (changed.length === 0) return;
  tx.write(`update payments set exchange_rate = j.value ->> 'exchange_rate', rate_day = j.value ->> 'rate_day', credited_amount = j.value ->> 'credited_amount'
    from json_each(?) j where payments.id = j.value ->> 'id'`, JSON.stringify(changed.map(({ p, next }) => ({ id: p.id, ...next }))));
}

const rate4 = (rate: number) => Math.round(rate * 1e4) / 1e4;

/** Lo que publica la fuente. Devuelve cuántas tasas cambiaron. */
export async function saveRates(tx: Tx, received: { day: string; rate: number }[]) {
  const day = today((await loadSettings(tx)).timezone);
  const rates = await loadRates(tx);
  const known = new Map(rates.filter((r) => r.source === "bcv").map((r) => [r.day, r]));
  const fresh = new Map<string, number>();
  for (const r of received) {
    if (isDay(r.day) && r.rate > 0 && r.day >= addDays(day, -400) && r.day <= addDays(day, 10) && !fresh.has(r.day) && known.get(r.day)?.rate !== rate4(r.rate)) fresh.set(r.day, rate4(r.rate));
  }
  if (fresh.size === 0) return 0;
  const rows = Array.from(fresh, ([d, rate]) => ({ day: d, rate, source: "bcv" }));
  tx.write(`insert into exchange_rates (day, rate, source, updated_at)
    select value ->> 'day', value ->> 'rate', 'bcv', ? from json_each(?) where true
    on conflict (day, source) do update set rate = excluded.rate, updated_at = excluded.updated_at`, now(), JSON.stringify(rows));
  await refreshPending(tx, [...rates.filter((r) => r.source !== "bcv" || !fresh.has(r.day)), ...rows]);
  return fresh.size;
}

export async function setManualRate(tx: Tx, day: unknown, rate: unknown) {
  if (!isDay(day) || !(Number(rate) > 0)) throw new RuleError("Revisa la tasa", "23514");
  const row = { day, rate: rate4(Number(rate)), source: "manual" };
  tx.write(`insert into exchange_rates (day, rate, source, updated_at) values (?, ?, 'manual', ?)
    on conflict (day, source) do update set rate = excluded.rate, updated_at = excluded.updated_at`, row.day, row.rate, now());
  await refreshPending(tx, [...(await loadRates(tx)).filter((r) => r.source !== "manual" || r.day !== day), row]);
}
export async function dropManualRate(tx: Tx, day: unknown) {
  tx.write("delete from exchange_rates where day = ? and source = 'manual'", day);
  await refreshPending(tx, (await loadRates(tx)).filter((r) => r.source !== "manual" || r.day !== day));
}

// Binance -------------------------------------------------------------------
// A cada familia le tocan unos céntimos propios (15,07), y así se sabe de quién
// es un pago sin captura: Binance no entrega la nota, y su número de orden puede
// ser distinto para quien paga y para quien cobra.

/** Turno para consultar: una vez cada 5 segundos entre todos. Desde cuándo pedir, o null si no toca. */
export async function claimBinanceSync(tx: Tx) {
  const sync = (await tx.first<{ tried_at: string | null; synced_at: string | null }>("select * from binance_sync"))!;
  if (sync.tried_at && Date.parse(sync.tried_at) > Date.now() - 5000) return null;
  tx.write("update binance_sync set tried_at = ?", now());
  return new Date(Math.max(sync.synced_at ? Date.parse(sync.synced_at) - 864e5 : 0, Date.now() - 7 * 864e5)).toISOString();
}

type Received = { id: string; amount: number | string; at: string; payer?: string | null };
type Kept = { id: string; amount: number; received_at: string; received_on: string; payment_id: string | null };

/** Lo que cada familia puede mandar por 1 a 6 períodos: los atletas a los que ya les toca o, si todos están al día, todos. */
function expected(subs: FullSub[], day: string, settings: Settings) {
  const families = new Map<string, FullSub[]>();
  for (const s of subs) if (s.status === "active" && s.currency === "USD" && !s.pending) families.set(s.representative_id, [...(families.get(s.representative_id) ?? []), s]);
  return Array.from(families).flatMap(([representative, all]) => {
    const due = all.filter((s) => billingState(s, day, settings) !== "up_to_date");
    const list = due.length > 0 ? due : all;
    return [1, 2, 3, 4, 5, 6].map((periods) => ({ representative, code: list[0].binance_cents, subs: list, periods, due: list.reduce((sum, s) => sum + cents(quote(s, periods, settings).amount_due), 0) }))
      .filter((e) => e.due > 0);
  });
}

/** Aprueba solo cuando hay una única respuesta posible. Devuelve cuántos aprobó. */
export async function saveBinance(tx: Tx, received: Received[]) {
  tx.write("update binance_sync set synced_at = ?", now());
  const method = await tx.first<{ id: string; name: string }>("select id, name from payment_methods where active and name like '%binance%' order by name limit 1");
  if (!method) return 0;
  const settings = await loadSettings(tx);
  const day = today(settings.timezone);
  const week = new Date(Date.now() - 7 * 864e5).toISOString();
  const subs = await loadSubs(tx, "s.status = 'active'");
  const waiting = await tx.all<Payment & { code: number | null; used: number }>(`select p.*, r.binance_cents as code, exists (select 1 from binance_received b where b.payment_id = p.id) as used
    from payments p join representatives r on r.id = p.representative_id where p.status = 'pending' and p.method_name like '%binance%'`);
  const stored = await tx.all<Kept>("select * from binance_received where received_at > ?", week);

  const near = (amount: number) => (due: number) => amount >= due && amount < due + 100;
  const fresh: Kept[] = [];
  const candidates = expected(subs, day, settings);
  for (const r of received) {
    const amount = Number(r.amount);
    const at = new Date(r.at).toISOString();
    if (!r.id || !(amount > 0) || at <= week || stored.some((s) => s.id === r.id)) continue;
    // La cuenta puede ser personal: solo se guarda lo que se parece a una mensualidad.
    const like = near(amount * 100);
    if (!candidates.some((e) => like(e.due)) && !waiting.some((p) => like(cents(p.amount_due)) || cents(amount) === cents(p.paid_amount))) continue;
    const row = { id: r.id, amount, payer_name: text(r.payer) || null, received_at: at, received_on: today(settings.timezone, new Date(at)), payment_id: null };
    fresh.push(row);
    stored.push(row);
  }
  if (fresh.length > 0) {
    tx.write(`insert into binance_received (id, amount, payer_name, received_at, received_on)
      select value ->> 'id', value ->> 'amount', value ->> 'payer_name', value ->> 'received_at', value ->> 'received_on' from json_each(?)`, JSON.stringify(fresh));
  }

  let approved = 0;
  for (const got of stored.filter((s) => !s.payment_id).sort((a, b) => a.received_at.localeCompare(b.received_at))) {
    // El plan gratis de Cloudflare permite 50 consultas por visita: lo que falte entra en la próxima.
    if (tx.queries > 30) break;
    // Un monto con más decimales no es exactamente el que se pidió.
    if (Math.abs(got.amount * 100 - cents(got.amount)) > 1e-6) continue;
    const exact = (due: number, code: number | null) => code !== null && cents(got.amount) === due + code;
    // Primero, quien ya mandó la captura. Si los céntimos de otra familia dan el mismo total, lo decide una persona.
    const claims = waiting.filter((p) => !p.used && p.currency === "USD" && exact(cents(p.amount_due), p.code) && Math.abs(daysBetween(got.received_on, p.paid_on)) <= 3);
    const families = expected(subs, day, settings).filter((e) => exact(e.due, e.code));
    if (claims.length + families.length !== 1) continue;

    let payment: Payment;
    let items: { id: string; months: number; sub: FullSub }[];
    if (claims.length === 1) {
      payment = claims[0];
      items = (await itemsOf(tx, payment.id)).map((i) => ({ ...i, sub: subs.find((s) => s.id === i.subscription_id) ?? i.sub }));
      if (items.some((i) => i.sub.status === "cancelled")) continue;
      claims[0].used = 1;
    } else {
      const [family] = families;
      ({ payment, items } = await submit(tx, { source: "binance", representative: family.representative, items: family.subs.map((s) => ({ subscription_id: s.id, periods: family.periods })),
        method: method.id, amount: got.amount, currency: "USD", paidOn: got.received_on, reference: got.id }));
      // El vencimiento avanza sobre la misma copia, por si llega otro pago de la familia.
      items = items.map((i) => ({ ...i, sub: subs.find((s) => s.id === i.sub.id)! }));
    }
    await approve(tx, payment, items, null, settings);
    for (const i of items) i.sub.pending = 0;
    tx.update("binance_received", got.id, { payment_id: payment.id });
    got.payment_id = payment.id;
    approved++;
  }
  return approved;
}

