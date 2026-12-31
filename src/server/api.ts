import { isDay, today } from "./billing";
import * as community from "./community";
import * as copa from "./copa";
import { type Database, type Row, RuleError, type Tx, change, errorCode } from "./d1";
import * as people from "./people";
import * as rules from "./rules";

// Todo lo que se le puede pedir a la base, y quién puede pedirlo. Lo que no está
// en estas listas no existe para el navegador.

type Args = Record<string, unknown>;
type Call = (tx: Tx, a: Args, admin: string) => Promise<unknown>;

const FLAGS = new Set(["active", "requires_reference", "requires_receipt", "auto_prospects", "inbound", "kept", "consent", "handled"]);
/** SQLite guarda sí y no como 1 y 0. */
const plain = (rows: Row[]) => rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, FLAGS.has(k) ? Boolean(v) : v])));
const read = async (tx: Tx, sql: string, ...values: unknown[]) => plain(await tx.all(sql, ...values));

const LABEL = ["label", "active"];
/** Lo que el panel edita directamente. El estado, los vencimientos y los pagos solo cambian con las reglas. */
const EDITABLE: Record<string, { columns: string[]; add?: true; remove?: true; key?: string }> = {
  plans: { columns: ["name", "price", "currency", "interval_months", "active"], add: true },
  payment_methods: { columns: ["name", "details", "requires_reference", "requires_receipt", "active"], add: true },
  rejection_reasons: { columns: LABEL, add: true },
  lead_sources: { columns: LABEL, add: true },
  lost_reasons: { columns: LABEL, add: true },
  settings: { columns: ["cutoff_day", "grace_days", "due_soon_days", "underpaid_tolerance", "follow_up_days", "auto_prospects"] },
  message_templates: { columns: ["body", "meta_name"], key: "key" },
  discounts: { columns: ["subscription_id", "kind", "value", "reason", "starts_on", "ends_on"], add: true, remove: true },
  prospects: { columns: ["full_name", "phone", "athlete_name", "source_id", "notes"], add: true, remove: true },
  community_posts: { columns: ["title", "body", "day"], add: true, remove: true },
  copa_config: { columns: ["name", "year", "points", "participation_points", "improvement_points"] },
  copa_rounds: { columns: ["name", "day", "venue", "position"], add: true, remove: true },
  copa_categories: { columns: ["name", "min_age", "max_age"], add: true, remove: true },
  copa_events: { columns: ["name", "kind", "position", "active"], add: true },
  copa_clubs: { columns: ["name", "color", "active"], add: true, remove: true },
  copa_athletes: { columns: ["club_id", "full_name", "birth_year", "sex", "consent"], remove: true },
  copa_sponsors: { columns: ["name", "tier", "active"], add: true, remove: true },
  copa_requests: { columns: ["handled"], remove: true },
};
const DATES = ["starts_on", "ends_on", "day"];
const denied = (): never => { throw new RuleError("No autorizado", "42501"); };

/** Crea o edita una fila. Las tablas y columnas salen de EDITABLE, nunca de lo que llega. */
async function save(tx: Tx, a: Args) {
  const table = String(a.p_table);
  const rule = Object.hasOwn(EDITABLE, table) ? EDITABLE[table] : denied();
  const row = { ...(a.p_row as Args) };
  if (Object.keys(row).length === 0 || Object.keys(row).some((column) => !rule.columns.includes(column))) denied();
  if (DATES.some((column) => row[column] != null && !isDay(row[column]))) throw new RuleError("Revisa la fecha");
  if (table === "prospects" && "phone" in row) row.phone_key = people.phoneKey(row.phone);
  if (table === "settings" || table === "message_templates") row.updated_at = rules.now();
  if (a.p_id != null) {
    // discounts no se edita: se quita y se agrega otro, y así queda en el historial.
    if (table === "discounts") denied();
    const keys = Object.keys(row);
    tx.write(`update ${table} set ${keys.map((k) => `${k} = ?`).join(", ")} where ${rule.key ?? "id"} = ?`, ...Object.values(row), a.p_id);
    return a.p_id;
  }
  if (!rule.add) denied();
  const id = rules.id();
  if (table === "prospects") Object.assign(row, { created_at: rules.now(), follow_up_on: today((await rules.loadSettings(tx)).timezone) });
  if (table === "community_posts") Object.assign(row, { created_at: rules.now() });
  tx.insert(table, { id, ...row });
  return id;
}

async function panel(tx: Tx) {
  const settings = await rules.loadSettings(tx);
  const latest = "select id from payments where status <> 'pending' order by reviewed_at desc limit 200";
  const payments = await read(tx, `select * from payments where status = 'pending' or id in (${latest})`);
  const items = await tx.all(`select payment_id, subscription_id, periods, amount_due, discount_amount, period_end from payment_items
    where payment_id in (select id from payments where status = 'pending') or payment_id in (${latest})`);
  const byPayment = new Map<unknown, Row[]>();
  for (const { payment_id, ...item } of items) byPayment.set(payment_id, [...(byPayment.get(payment_id) ?? []), item]);
  const full = payments.map((p) => ({ ...p, payment_items: byPayment.get(p.id) ?? [] }) as Row & { payment_items: Row[] });
  const text = (value: unknown) => String(value ?? "");
  return {
    today: today(settings.timezone),
    settings: plain([settings as unknown as Row])[0],
    subscriptions: await rules.overview(tx),
    pending: full.filter((p) => p.status === "pending").sort((a, b) => text(a.submitted_at).localeCompare(text(b.submitted_at))),
    history: full.filter((p) => p.status !== "pending").sort((a, b) => text(b.reviewed_at).localeCompare(text(a.reviewed_at))),
    repeated: (await tx.all<{ id: string }>("select id from payment_queue where reference_repeated")).map((row) => row.id),
    discounts: await read(tx, "select * from discounts order by starts_on"),
    plans: await read(tx, "select * from plans order by name"),
    methods: await read(tx, "select * from payment_methods order by name"),
    reasons: await read(tx, "select * from rejection_reasons order by label"),
    templates: await read(tx, "select key, body, meta_name from message_templates order by key"),
    links: await read(tx, "select id, representative_id, last_used_at from access_links where revoked_at is null"),
    rates: await read(tx, "select day, rate, source from exchange_rates order by day desc, source desc limit 400"),
    prospects: await read(tx, "select * from prospects order by follow_up_on, created_at"),
    sources: await read(tx, "select * from lead_sources order by label"),
    lostReasons: await read(tx, "select * from lost_reasons order by label"),
    conversations: await read(tx, "select * from conversations order by last_message_at desc limit 300"),
  };
}

const ADMIN: Record<string, Call> = {
  panel,
  save,
  community_admin: community.adminView,
  copa_admin: copa.adminView,
  copa_add_athletes: copa.addAthletes,
  copa_set_results: copa.setResults,
  remove: async (tx, a) => {
    const table = String(a.p_table);
    if (!Object.hasOwn(EDITABLE, table) || !EDITABLE[table].remove) denied();
    const used = { copa_clubs: "select 1 from copa_athletes where club_id = ?", copa_rounds: "select 1 from copa_results where round_id = ?" }[table];
    if (used && await tx.first(`${used} limit 1`, a.p_id)) throw new RuleError(table === "copa_clubs" ? "Ese club tiene atletas. Desactívalo en vez de quitarlo." : "Esa fecha ya tiene marcas.");
    tx.write(`delete from ${table} where id = ?`, a.p_id);
  },
  edit_people: async (tx, a) => {
    tx.update("athletes", String(a.p_athlete_id), { full_name: a.p_athlete_name });
    tx.update("representatives", String(a.p_representative_id), { full_name: a.p_representative_name, phone: a.p_phone, phone_key: people.phoneKey(a.p_phone) });
  },
  set_rate: (tx, a) => rules.setManualRate(tx, a.p_day, a.p_rate),
  drop_rate: (tx, a) => rules.dropManualRate(tx, a.p_day),
  read_receipt: async (tx, a) => (await tx.first("select content_type, data from receipts where payment_id = ?", a.p_payment_id)) ?? null,
  // Null: Binance no está conectado.
  loose_binance: async (tx) => ((await tx.first<{ synced_at: string | null }>("select synced_at from binance_sync"))?.synced_at
    ? tx.all("select id, amount, payer_name, received_on from binance_received where payment_id is null order by received_at") : null),

  approve_payment: (tx, a, admin) => rules.approvePayment(tx, a.p_payment_id, admin),
  reject_payment: (tx, a, admin) => rules.rejectPayment(tx, a.p_payment_id, a.p_reason, admin),
  reopen_payment: (tx, a) => rules.reopenPayment(tx, a.p_payment_id),
  submit_admin_payment: rules.submitAdminPayment,
  create_subscription: rules.createSubscription,
  register_athlete: async (tx, a) => (await rules.registerAthlete(tx, a)).subscription,
  set_subscription_status: rules.setSubscriptionStatus,
  renew_access_link: (tx, a) => rules.renewAccessLink(tx, a.p_representative_id),

  schedule_trial: (tx, a) => people.scheduleTrial(tx, a.p_prospect_id, a.p_trial_on),
  mark_contacted: (tx, a) => people.markContacted(tx, a.p_prospect_id),
  close_prospect: (tx, a) => people.closeProspect(tx, a.p_prospect_id, a.p_reason),
  reopen_prospect: (tx, a) => people.reopenProspect(tx, a.p_prospect_id),
  enroll_prospect: rules.enrollProspect,

  talk: async (tx, a) => ({
    messages: await read(tx, "select id, inbound, body, status, at, kind, mime, file_name, reaction, kept from messages where phone = ? order by at desc limit 100", a.p_phone),
    notes: await read(tx, "select id, body, at from person_notes where phone = ? order by at desc limit 50", a.p_phone),
  }),
  last_message: async (tx) => (await tx.first("select max(last_message_at) as at from conversations"))?.at ?? null,
  add_note: async (tx, a) => { tx.insert("person_notes", { id: rules.id(), phone: a.p_phone, body: a.p_body, at: rules.now() }); },
  queue_message: people.queueMessage,
  log_manual_message: people.logManualMessage,
  mark_read: (tx, a) => people.markRead(tx, a.p_phone),
  open_media: (tx, a) => people.openMedia(tx, a.p_message_id),
  keep_media: (tx, a) => people.keepMedia(tx, a.p_message_id, a.p_base64),
  read_kept_media: (tx, a) => people.readKeptMedia(tx, a.p_message_id),
};

/** Lo que puede pedir quien tiene el enlace personal de una familia. */
const PORTAL: Record<string, Call> = {
  portal_view: (tx, a) => rules.portalView(tx, a.p_link),
  portal_submit: rules.portalSubmit,
  community_view: community.familyView,
  community_answer: community.answer,
};

/** Lo que solo hace el servidor. Ninguna ruta lo expone por su nombre. */
const SERVER: Record<string, Call> = {
  copa_public: copa.publicView,
  copa_request: copa.request,
  save_rates: (tx, a) => rules.saveRates(tx, a.p_rates as Parameters<typeof rules.saveRates>[1]),
  claim_binance_sync: rules.claimBinanceSync,
  save_binance: (tx, a) => rules.saveBinance(tx, a.p_received as Parameters<typeof rules.saveBinance>[1]),
  receive_message: people.receiveMessage,
  claim_message: (tx, a) => people.claimMessage(tx, a.p_id),
  finish_message: people.finishMessage,
  update_message_status: people.updateMessageStatus,
  react_message: people.reactMessage,
  add_web_prospect: people.addWebProspect,
  read_media_ticket: (tx, a) => people.readMediaTicket(tx, a.p_ticket),
};

export type Who = { role: "admin"; id: string } | { role: "portal" } | { role: "server" };
export type Result = { data: unknown; error: null } | { data: null; error: { message: string; code?: string } };

export async function call(db: Database, who: Who, name: string, args: Args = {}): Promise<Result> {
  const list = { admin: ADMIN, portal: PORTAL, server: SERVER }[who.role];
  const admin = who.role === "admin" ? who.id : null;
  try {
    const run = Object.hasOwn(list, name) ? list[name] : denied();
    return { data: (await change(db, admin, (tx) => run(tx, args, admin ?? ""))) ?? null, error: null };
  } catch (error) {
    const code = errorCode(error);
    if (!code) console.error("base:", name, error);
    return { data: null, error: { message: code ? (error as Error).message : "Error de la base", code } };
  }
}
