import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Who, call } from "@/server/api";
import { addDays, addMonths, quote, today } from "@/server/billing";
import { type Database, Tx, type Value, change } from "@/server/d1";
import { phoneKey } from "@/server/people";
import { loadSettings, loadSubs } from "@/server/rules";
import { localD1 } from "./local";

// Los mismos casos que tests/db/rules.sql comprobaba en Postgres, en el mismo orden.

/* eslint-disable @typescript-eslint/no-explicit-any */
let db: Database;
let stop: () => Promise<void>;
const ADMIN: Who = { role: "admin", id: "admin-1" };
const PORTAL: Who = { role: "portal" };
const SERVER: Who = { role: "server" };
const DAY = today("America/Caracas");
const PHOTO = { p_receipt_type: "image/jpeg", p_receipt_base64: "AAAA" };

async function ask(who: Who, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await call(db, who, name, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data;
}
const admin = (name: string, args?: Record<string, unknown>) => ask(ADMIN, name, args);
const server = (name: string, args?: Record<string, unknown>) => ask(SERVER, name, args);
const portal = (name: string, args?: Record<string, unknown>) => ask(PORTAL, name, args);
const row = async (sql: string, ...values: Value[]): Promise<any> => (await db.prepare(sql).bind(...values).all()).results[0];
const get = async (sql: string, ...values: Value[]) => Object.values((await row(sql, ...values)) ?? { none: undefined })[0];
const run = (sql: string, ...values: Value[]) => db.batch([db.prepare(sql).bind(...values)]);
const save = (table: string, data: object, id?: unknown) => admin("save", { p_table: table, p_row: data, p_id: id });
const due = (sub: string) => get("select next_due_on from subscriptions where id = ?", sub);
const payment = (id: string) => row("select * from payments where id = ?", id);
const state = async (sub: string) => (await admin("panel")).subscriptions.find((s: any) => s.id === sub).billing_state;
const total = async (sub: string, periods: number) => {
  const tx = new Tx(db);
  return quote((await loadSubs(tx, "s.id = ?", sub))[0], periods, await loadSettings(tx)).amount_due;
};
const linkOf = (rep: string) => get("select id from access_links where representative_id = ? and revoked_at is null", rep);
const pay = (link: unknown, subs: string[], method: string, amount: number, more: object = {}) => portal("portal_submit", {
  p_link: link, p_items: subs.map((subscription_id) => ({ subscription_id })), p_method_id: method, p_paid_amount: amount, p_paid_currency: "USD", p_paid_on: DAY, ...more });

/** Alta de un atleta: devuelve suscripción, representante y enlace. */
async function enroll(athlete: string, rep: string, phone: string, starts: string, plan: string, existing?: string) {
  const sub = await admin("register_athlete", { p_athlete_name: athlete, p_representative_name: rep, p_phone: phone, p_plan_id: plan, p_starts_on: starts, p_representative_id: existing });
  const representative = String(await get("select a.representative_id from subscriptions s join athletes a on a.id = s.athlete_id where s.id = ?", sub));
  return { sub: String(sub), rep: representative, link: String(await linkOf(representative)) };
}

let plan: string, movil: string, efectivo: string;
let ana: string, beto: string, caro: string, rep1: string, link1: string;

beforeAll(async () => {
  ({ db, stop } = await localD1());
  await run("insert into admins (id, name, key_hash) values ('admin-1', 'Admin', 'x')");
  plan = String(await get("select id from plans"));
  movil = String(await get("select id from payment_methods where name = 'Pago móvil'"));
  efectivo = String(await get("select id from payment_methods where name = 'Efectivo'"));
  const first = await enroll("Ana", "Rep Uno", "1", addDays(DAY, -10), plan);
  [ana, rep1, link1] = [first.sub, first.rep, first.link];
  beto = (await enroll("Beto", "", "", DAY, plan, rep1)).sub;
  caro = (await enroll("Caro", "Rep Dos", "2", addDays(DAY, 20), plan)).sub;
}, 60_000);
afterAll(() => stop());

describe("fechas y cobro", () => {
  it("los meses conservan el día de corte", () => {
    expect(addMonths("2026-01-31", 1, 31)).toBe("2026-02-28");
    expect(addMonths("2026-02-28", 1, 31)).toBe("2026-03-31");
    expect(addMonths("2026-12-15", 1, 15)).toBe("2027-01-15");
    expect(addMonths("2027-01-15", -1, 15)).toBe("2026-12-15");
  });
  it("una suscripción abierta por atleta", async () => {
    const athlete = await get("select athlete_id from subscriptions where id = ?", ana);
    await expect(admin("create_subscription", { p_athlete_id: athlete, p_plan_id: plan, p_starts_on: DAY })).rejects.toMatchObject({ code: "23505" });
  });
  it("vencida, por vencer y al día, con la gracia editable", async () => {
    expect(await state(ana)).toBe("overdue");
    expect(await state(beto)).toBe("due_soon");
    expect(await state(caro)).toBe("up_to_date");
    await save("settings", { grace_days: 15 }, 1);
    expect(await state(ana)).toBe("grace");
  });
  it("un descuento de un mes no se repite al adelantar y nunca baja de cero", async () => {
    await save("discounts", { subscription_id: beto, kind: "percent", value: 20, reason: "Un solo mes", starts_on: DAY, ends_on: DAY });
    expect(await total(beto, 1)).toBe(12);
    expect(await total(beto, 3)).toBe(42);
    await save("discounts", { subscription_id: caro, kind: "fixed", value: 99, reason: "Beca", starts_on: "2020-01-01" });
    expect(await total(caro, 1)).toBe(0);
    await expect(save("discounts", { subscription_id: ana, kind: "fixed", value: 1, reason: " ", starts_on: DAY })).rejects.toMatchObject({ code: "23514" });
  });
  it("pagos y vencimientos no se editan a mano", async () => {
    await expect(save("payments", { status: "approved" }, "x")).rejects.toThrow("No autorizado");
    await expect(save("subscriptions", { next_due_on: "2030-01-01" }, ana)).rejects.toThrow("No autorizado");
    await expect(save("plans", { "price = 0, name": "x" }, plan)).rejects.toThrow("No autorizado");
    await expect(admin("remove", { p_table: "payments", p_id: "x" })).rejects.toThrow("No autorizado");
    await expect(save("constructor", { a: 1 }, 1)).rejects.toThrow("No autorizado");
  });
});

describe("pagos", () => {
  let pago: string, pago2: string, before: unknown;
  it("el portal exige foto y no paga por hijos ajenos", async () => {
    await expect(pay(link1, [ana], movil, 27, { p_reference: "123456" })).rejects.toThrow("foto");
    await expect(pay(link1, [caro], movil, 15, { p_reference: "1", ...PHOTO })).rejects.toThrow("no es de este representante");
  });
  it("un pago cubre a dos hermanos, sin envíos dobles", async () => {
    pago = await pay(link1, [ana, beto], movil, 5400, { p_paid_currency: "VES", p_reference: "123456", ...PHOTO });
    expect((await payment(pago)).amount_due).toBe(27);
    await expect(pay(link1, [ana], movil, 15, { p_reference: "9", ...PHOTO })).rejects.toThrow("en revisión");
    await expect(pay(link1, [ana, ana], movil, 15, { p_reference: "9", ...PHOTO })).rejects.toThrow();
    expect((await admin("read_receipt", { p_payment_id: pago })).data).toBe("AAAA");
  });
  it("la foto tiene tope", async () => {
    await expect(pay(link1, [ana], movil, 15, { p_reference: "9", p_receipt_type: "image/png", p_receipt_base64: "A".repeat(700_000) })).rejects.toThrow("pesa");
  });
  it("cada quien solo puede lo suyo", async () => {
    await expect(portal("approve_payment", { p_payment_id: pago })).rejects.toThrow("No autorizado");
    await expect(portal("panel")).rejects.toThrow("No autorizado");
    await expect(portal("save", { p_table: "plans", p_row: { price: 1 }, p_id: plan })).rejects.toThrow("No autorizado");
    await expect(portal("save_rates", { p_rates: [] })).rejects.toThrow("No autorizado");
    await expect(admin("save_rates", { p_rates: [] })).rejects.toThrow("No autorizado");
    await expect(portal("toString")).rejects.toThrow("No autorizado");
  });
  it("sin tasa no se aprueba y la escrita a mano manda", async () => {
    await save("plans", { price: 20 }, plan);
    expect((await payment(pago)).amount_due).toBe(27);
    before = await due(ana);
    await expect(admin("approve_payment", { p_payment_id: pago })).rejects.toThrow("Falta la tasa");
    await admin("set_rate", { p_day: addDays(DAY, -3), p_rate: 180 });
    expect((await payment(pago)).credited_amount).toBe(30);
    expect(await server("save_rates", { p_rates: [{ day: addDays(DAY, -3), rate: 999 }, { day: DAY, rate: 200 }] })).toBe(2);
    expect(await server("save_rates", { p_rates: [{ day: DAY, rate: 200 }] })).toBe(0);
    expect((await payment(pago)).credited_amount).toBe(27);
  });
  it("aprobar mueve un mes y lo aprobado conserva su tasa", async () => {
    await admin("approve_payment", { p_payment_id: pago });
    await admin("set_rate", { p_day: DAY, p_rate: 100 });
    expect((await payment(pago)).exchange_rate).toBe(200);
    expect(await due(ana)).toBe(addMonths(String(before), 1, Number(String(before).slice(8))));
    await expect(admin("approve_payment", { p_payment_id: pago })).rejects.toThrow("ya fue revisado");
  });
  it("deshacer devuelve el pago y la fecha, con la tasa corregida", async () => {
    await admin("reopen_payment", { p_payment_id: pago });
    expect(await payment(pago)).toMatchObject({ exchange_rate: 100, status: "pending" });
    expect(await due(ana)).toBe(before);
  });
  it("efectivo sin foto, y rechazar exige motivo y no mueve la fecha", async () => {
    await admin("reject_payment", { p_payment_id: pago, p_reason: "Me equivoqué" });
    pago2 = await admin("submit_admin_payment", { p_representative_id: rep1, p_items: [{ subscription_id: ana }], p_method_id: efectivo, p_paid_amount: 20, p_paid_currency: "USD", p_paid_on: DAY });
    expect((await payment(pago2)).source).toBe("admin");
    await expect(admin("reject_payment", { p_payment_id: pago2, p_reason: " " })).rejects.toThrow("motivo");
    await admin("reject_payment", { p_payment_id: pago2, p_reason: "El monto no coincide" });
    expect(await due(ana)).toBe(before);
    await admin("reopen_payment", { p_payment_id: pago2 });
    expect((await payment(pago2)).status).toBe("pending");
    await expect(admin("reopen_payment", { p_payment_id: pago })).rejects.toThrow("otro pago en revisión");
  });
  it("con un pago posterior aprobado, el anterior no se reabre", async () => {
    const one = await enroll("Sol", "Rep Sol", "31", DAY, plan);
    const cash = () => admin("submit_admin_payment", { p_representative_id: one.rep, p_items: [{ subscription_id: one.sub }], p_method_id: efectivo, p_paid_amount: 20, p_paid_currency: "USD", p_paid_on: DAY });
    const first = await cash();
    await admin("approve_payment", { p_payment_id: first });
    await admin("approve_payment", { p_payment_id: await cash() });
    await expect(admin("reopen_payment", { p_payment_id: first })).rejects.toThrow("posterior");
  });
  it("dos aprobaciones a la vez cuentan una sola vez", async () => {
    const one = await enroll("Luz", "Rep Luz", "32", DAY, plan);
    const id = await admin("submit_admin_payment", { p_representative_id: one.rep, p_items: [{ subscription_id: one.sub }], p_method_id: efectivo, p_paid_amount: 20, p_paid_currency: "USD", p_paid_on: DAY });
    const both = await Promise.allSettled([1, 2, 3].map(() => admin("approve_payment", { p_payment_id: id })));
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await due(one.sub)).toBe(addMonths(DAY, 1, Number(DAY.slice(8))));
  });
  it("si alguien escribe entre leer y guardar, se repite con los datos nuevos", async () => {
    let turns = 0;
    await change(db, null, async (tx) => {
      const s = await loadSettings(tx);
      if (turns++ === 0) await save("settings", { due_soon_days: s.due_soon_days + 1 }, 1);
      tx.write("update settings set due_soon_days = ?", s.due_soon_days + 10);
    });
    expect(turns).toBe(2);
    expect(await get("select due_soon_days from settings")).toBe(16);
    await save("settings", { due_soon_days: 5 }, 1);
  });
});

describe("altas, pausas e historial", () => {
  it("el alta es completa o no deja restos", async () => {
    const dani = await enroll("Dani", "Rep Tres", "3", DAY, plan);
    expect((await admin("panel")).subscriptions.find((s: any) => s.id === dani.sub).representative_name).toBe("Rep Tres");
    await expect(enroll("X", "Rep X", "", DAY, plan)).rejects.toMatchObject({ code: "23514" });
    expect(await get("select count(*) from representatives where full_name = 'Rep X'")).toBe(0);
  });
  it("reactivar no cobra la pausa", async () => {
    await admin("set_subscription_status", { p_subscription_id: ana, p_status: "paused" });
    await admin("set_subscription_status", { p_subscription_id: ana, p_status: "active", p_resume_on: addDays(DAY, 3) });
    expect(await due(ana)).toBe(addDays(DAY, 3));
  });
  it("volver el mismo día no cambia nada, y una pausa larga congela el saldo", async () => {
    const eva = await enroll("Pau", "Rep Pau", "33", addDays(DAY, -40), plan);
    const start = await due(eva.sub);
    await admin("set_subscription_status", { p_subscription_id: eva.sub, p_status: "paused" });
    await run("update subscriptions set paused_on = ? where id = ?", addDays(DAY, -10), eva.sub);
    const shown = (await admin("panel")).subscriptions.find((s: any) => s.id === eva.sub).resume_due_on;
    expect(shown).toBe(addDays(String(start), 10));
    await admin("set_subscription_status", { p_subscription_id: eva.sub, p_status: "active" });
    expect(await due(eva.sub)).toBe(shown);
    await admin("set_subscription_status", { p_subscription_id: eva.sub, p_status: "cancelled" });
    await expect(admin("set_subscription_status", { p_subscription_id: eva.sub, p_status: "active" })).rejects.toThrow("cancelada");
  });
  it("queda en el historial con quién lo hizo", async () => {
    expect(await get("select count(*) > 5 from audit_log where actor = 'admin-1'")).toBe(1);
  });
});

describe("portal", () => {
  it("muestra solo su familia, sin llenar el historial", async () => {
    const audited = await get("select count(*) from audit_log where table_name = 'access_links'");
    const view = await portal("portal_view", { p_link: link1 });
    expect(view.subscriptions.map((s: any) => s.athlete_name)).toEqual(["Ana", "Beto"]);
    expect(view.payments.length).toBeGreaterThan(0);
    expect(view.rates).toHaveLength(2);
    expect(await get("select count(*) from audit_log where table_name = 'access_links'")).toBe(audited);
  });
  it("un enlace inventado o anulado no sirve", async () => {
    expect(await portal("portal_view", { p_link: crypto.randomUUID() })).toBeNull();
    await expect(pay(crypto.randomUUID(), [], movil, 15)).rejects.toThrow("ya no funciona");
    const fresh = await admin("renew_access_link", { p_representative_id: rep1 });
    expect(await portal("portal_view", { p_link: link1 })).toBeNull();
    expect(await portal("portal_view", { p_link: fresh })).not.toBeNull();
    await expect(portal("renew_access_link", { p_representative_id: rep1 })).rejects.toThrow("No autorizado");
  });
});

describe("interesados", () => {
  const person = (id: string) => row("select * from prospects where id = ?", id);
  let luis: string, eva: string;
  it("cuándo toca escribirle", async () => {
    luis = await save("prospects", { full_name: "Luis Mora", phone: "0412 0000001" });
    eva = await save("prospects", { full_name: "Eva Paz", phone: "0412 0000002" });
    expect((await person(luis)).follow_up_on).toBe(DAY);
    await admin("mark_contacted", { p_prospect_id: luis });
    expect((await person(luis)).follow_up_on).toBe(addDays(DAY, 3));
    await expect(admin("schedule_trial", { p_prospect_id: luis, p_trial_on: addDays(DAY, -1) })).rejects.toThrow("hoy o después");
    await admin("schedule_trial", { p_prospect_id: luis, p_trial_on: addDays(DAY, 5) });
    expect((await person(luis)).follow_up_on).toBe(addDays(DAY, 4));
    await admin("mark_contacted", { p_prospect_id: luis });
    expect((await person(luis)).follow_up_on).toBe(addDays(DAY, 6));
    await admin("schedule_trial", { p_prospect_id: eva, p_trial_on: DAY });
    expect((await person(eva)).follow_up_on).toBe(DAY);
  });
  it("inscribir es todo o nada", async () => {
    await expect(save("prospects", { status: "enrolled" }, luis)).rejects.toThrow("No autorizado");
    await expect(admin("enroll_prospect", { p_prospect_id: luis, p_athlete_name: "Leo", p_plan_id: "x", p_starts_on: DAY })).rejects.toThrow("plan no está disponible");
    expect(await get("select count(*) from representatives where full_name = 'Luis Mora'")).toBe(0);
    const leo = await admin("enroll_prospect", { p_prospect_id: luis, p_athlete_name: "Leo Mora", p_plan_id: plan, p_starts_on: DAY });
    expect((await admin("panel")).subscriptions.find((s: any) => s.id === leo)).toMatchObject({ representative_name: "Luis Mora", phone: "0412 0000001" });
    expect((await person(luis)).status).toBe("enrolled");
    await expect(admin("enroll_prospect", { p_prospect_id: luis, p_athlete_name: "Leo", p_plan_id: plan, p_starts_on: DAY })).rejects.toThrow("ya no está abierto");
    await expect(admin("reopen_prospect", { p_prospect_id: luis })).rejects.toThrow("no se inscribió");
  });
  it("cerrar pide motivo y se puede retomar", async () => {
    await expect(admin("close_prospect", { p_prospect_id: eva, p_reason: " " })).rejects.toThrow("por qué");
    await admin("close_prospect", { p_prospect_id: eva, p_reason: "El precio" });
    await expect(admin("schedule_trial", { p_prospect_id: eva, p_trial_on: DAY })).rejects.toThrow("ya no está abierto");
    await admin("reopen_prospect", { p_prospect_id: eva });
    expect(await person(eva)).toMatchObject({ status: "open", lost_reason: null });
  });
  it("un hermano no duplica al representante", async () => {
    const other = await save("prospects", { full_name: "Rep Uno", phone: "1" });
    await admin("enroll_prospect", { p_prospect_id: other, p_athlete_name: "Dani", p_plan_id: plan, p_starts_on: DAY, p_representative_id: rep1 });
    expect(await get("select count(*) from representatives where full_name = 'Rep Uno'")).toBe(1);
  });
});

describe("conversaciones", () => {
  const NORA = "584125550101";
  const now = () => new Date().toISOString();
  const receive = (id: string, phone: string, body: string, more: object = {}) => server("receive_message", { p_external_id: id, p_phone: phone, p_name: "Nora", p_body: body, p_at: now(), ...more });
  const talk = (phone: string) => row("select * from conversations where phone = ?", phone);
  const message = (id: string) => row("select * from messages where id = ?", id);
  let msg: string, foto: string, ticket: string, voz: string;

  it("un teléfono escrito de varias formas es la misma persona", () => {
    expect(phoneKey("0412 555-0101")).toBe(phoneKey("+58 (412) 5550101"));
    expect(phoneKey("4125550101")).toBe(NORA);
  });
  it("lo que llega se guarda una vez y crea al interesado", async () => {
    expect(await receive("wa1", NORA, "Hola, ¿precio?")).toBe(true);
    expect(await receive("wa1", NORA, "Hola, ¿precio?")).toBe(false);
    expect(await get("select full_name from prospects where phone = ?", `+${NORA}`)).toBe("Nora");
    expect((await talk(NORA)).unread).toBe(1);
    await receive("wa2", NORA, "Aló");
    await receive("wa3", "1234567", "x", { p_at: new Date(Date.now() - 2 * 864e5).toISOString() });
    expect(await get("select count(*) from prospects where phone_key = ?", NORA)).toBe(1);
  });
  it("pasadas 24 horas hace falta plantilla", async () => {
    msg = await admin("queue_message", { p_phone: "0412 5550101", p_body: "Son $15 al mes" });
    await expect(admin("queue_message", { p_phone: "1234567", p_body: "Hola" })).rejects.toThrow("24 horas");
    await save("message_templates", { meta_name: "recordatorio" }, "payment_reminder");
    const withTemplate = await admin("queue_message", { p_phone: "1234567", p_body: "Hola", p_template: "payment_reminder", p_params: ["Ana"] });
    expect((await server("claim_message", { p_id: withTemplate }))[0]).toMatchObject({ template: "recordatorio", params: ["Ana"] });
    await expect(admin("finish_message", { p_id: msg })).rejects.toThrow("No autorizado");
    await expect(admin("receive_message", {})).rejects.toThrow("No autorizado");
  });
  it("se envía una sola vez y el estado no retrocede", async () => {
    expect((await server("claim_message", { p_id: msg }))[0].body).toBe("Son $15 al mes");
    expect(await server("claim_message", { p_id: msg })).toEqual([]);
    await server("finish_message", { p_id: msg, p_external_id: "out1" });
    await server("update_message_status", { p_external_id: "out1", p_status: "read" });
    await server("update_message_status", { p_external_id: "out1", p_status: "delivered" });
    expect((await message(msg)).status).toBe("read");
    expect((await talk(NORA)).unread).toBe(0);
    expect(await get("select follow_up_on from prospects where phone_key = ?", NORA)).toBe(addDays(DAY, 3));
  });
  it("la web no duplica a quien ya está y agrega a quien no", async () => {
    await server("add_web_prospect", { p_name: "Nora", p_phone: "04125550101", p_message: "Quiero inscribir a mi hija" });
    await server("add_web_prospect", { p_name: "Web Nueva", p_phone: "0424 5550102", p_message: "Información" });
    expect(await get("select count(*) from prospects where phone_key = ?", NORA)).toBe(1);
    expect(await get("select s.label from prospects p join lead_sources s on s.id = p.source_id where p.full_name = 'Web Nueva'")).toBe("Página web");
    await admin("log_manual_message", { p_phone: "0424 5550102", p_body: "Hola" });
    expect(await get("select status from messages where phone = '584245550102'")).toBe("sent");
    expect((await admin("talk", { p_phone: NORA })).notes).toHaveLength(1);
  });
  it("archivos y reacciones", async () => {
    await receive("f1", NORA, "", { p_kind: "image", p_media_id: "meta1", p_mime: "image/jpeg" });
    await receive("f2", NORA, "", { p_kind: "document", p_media_id: "meta2", p_mime: "application/pdf", p_file_name: "cedula.pdf" });
    await server("react_message", { p_external_id: "f1", p_emoji: "👍" });
    foto = String(await get("select id from messages where external_id = 'f1'"));
    const texto = await get("select id from messages where external_id = 'wa1'");
    expect((await talk(NORA)).last_body).toBe("Documento: cedula.pdf");
    expect((await message(foto)).reaction).toBe("👍");
    ticket = await admin("open_media", { p_message_id: foto });
    await expect(admin("open_media", { p_message_id: texto })).rejects.toThrow("ya no está");
    await expect(admin("read_media_ticket", { p_ticket: ticket })).rejects.toThrow("No autorizado");
    await expect(admin("queue_message", { p_phone: "1234567", p_body: "", p_kind: "image", p_mime: "image/jpeg" })).rejects.toThrow("24 horas");
    voz = await admin("queue_message", { p_phone: NORA, p_body: "", p_kind: "audio", p_mime: "audio/ogg" });
    await expect(admin("keep_media", { p_message_id: texto, p_base64: "aG9sYQ==" })).rejects.toThrow("no tiene archivo");
  });
  it("guardar un archivo y dejar de guardarlo", async () => {
    await admin("keep_media", { p_message_id: foto, p_base64: "aG9sYQ==" });
    expect(await admin("read_kept_media", { p_message_id: foto })).toBe("aG9sYQ==");
    expect((await message(foto)).kept).toBe(1);
    await expect(admin("keep_media", { p_message_id: foto, p_base64: "A".repeat(1_400_004) })).rejects.toThrow("1 MB");
    await admin("keep_media", { p_message_id: foto });
    expect((await message(foto)).kept).toBe(0);
    expect(await admin("read_kept_media", { p_message_id: foto })).toBeNull();
  });
  it("el permiso para abrir un archivo vence", async () => {
    expect(await server("read_media_ticket", { p_ticket: ticket })).toBe("meta1");
    expect((await server("claim_message", { p_id: voz }))[0]).toMatchObject({ kind: "audio", mime: "audio/ogg" });
    await server("finish_message", { p_id: voz, p_external_id: "outv", p_media_id: "meta3" });
    await run("update media_tickets set expires_at = ?", new Date(Date.now() - 1000).toISOString());
    expect(await server("read_media_ticket", { p_ticket: ticket })).toBeNull();
  });
});

describe("conciliación de Binance", () => {
  let binance: string, one: Awaited<ReturnType<typeof enroll>>, two: Awaited<ReturnType<typeof enroll>>, c1: number, c2: number, claim: string;
  const got = (id: string, amount: number, at = new Date()) => server("save_binance", { p_received: [{ id, amount: Math.round(amount * 100) / 100, at: at.toISOString(), payer: "P" }] });
  beforeAll(async () => {
    binance = await save("payment_methods", { name: "Binance" });
    one = await enroll("Uno A", "Bin Uno", "91", DAY, plan);
    two = await enroll("Dos A", "Bin Dos", "92", DAY, plan);
    c1 = Number(await get("select binance_cents from representatives where id = ?", one.rep));
    c2 = Number(await get("select binance_cents from representatives where id = ?", two.rep));
  });
  it("nadie más que el servidor puede decir qué llegó", async () => {
    expect(c1).not.toBe(c2);
    await expect(admin("save_binance", { p_received: [] })).rejects.toThrow("No autorizado");
    await expect(portal("save_binance", { p_received: [] })).rejects.toThrow("No autorizado");
    expect((await portal("portal_view", { p_link: one.link })).binance_cents).toBeNull();
    expect(await admin("loose_binance")).toBeNull();
  });
  it("se consulta por turnos", async () => {
    expect(Date.parse(await server("claim_binance_sync"))).toBeLessThan(Date.now() - 6 * 864e5);
    expect(await server("claim_binance_sync")).toBeNull();
  });
  it("aprueba solo lo que reconoce, una vez", async () => {
    expect(await got("t1", 20 + c1 / 100)).toBe(1);
    expect(await got("t1", 20 + c1 / 100)).toBe(0);
    expect(await got("t2", 20)).toBe(0);
    expect(await got("t3", 7.77)).toBe(0);
    expect(await got("t4", 20 + c2 / 100, new Date(Date.now() - 8 * 864e5))).toBe(0);
    expect(await get("select group_concat(id) from (select id from binance_received order by id)")).toBe("t1,t2");
    expect(await due(one.sub)).toBe(addMonths(DAY, 1, Number(DAY.slice(8))));
    expect(await due(two.sub)).toBe(DAY);
    expect(await payment(String(await get("select payment_id from binance_received where id = 't1'")))).toMatchObject({ source: "binance", status: "approved", reviewed_by: null });
    expect((await portal("portal_view", { p_link: one.link })).binance_cents).toBe(c1);
  });
  it("una captura se aprueba cuando llega el dinero", async () => {
    claim = await pay(two.link, [two.sub], binance, 20 + c2 / 100, { p_reference: "999", ...PHOTO });
    expect(await server("save_binance", { p_received: [] })).toBe(0);
    expect(await got("t5", 20 + c2 / 100)).toBe(1);
    expect(await get("select payment_id from binance_received where id = 't5'")).toBe(claim);
  });
  it("lo que se reabre no se vuelve a aprobar solo", async () => {
    await admin("reopen_payment", { p_payment_id: claim });
    expect(await got("t5", 20 + c2 / 100)).toBe(0);
    await admin("reject_payment", { p_payment_id: claim, p_reason: "Prueba" });
  });
  it("dos meses de una vez", async () => {
    expect(await got("t6", 40 + c2 / 100)).toBe(1);
    expect(await due(two.sub)).toBe(addMonths(DAY, 2, Number(DAY.slice(8))));
  });
  it("si puede ser de dos familias no se aprueba", async () => {
    await save("discounts", { subscription_id: two.sub, kind: "fixed", value: Math.abs(c2 - c1) / 100, reason: "Empate", starts_on: "2020-01-01" });
    expect(await got("t7", 20 + c1 / 100)).toBe(0);
  });
  it("dos avisos a la vez no aprueban dos veces", async () => {
    const three = await enroll("Tres A", "Bin Tres", "93", DAY, plan);
    const cents = Number(await get("select binance_cents from representatives where id = ?", three.rep));
    const counts = await Promise.all([got("t8", 20 + cents / 100), got("t8", 20 + cents / 100)]);
    expect(counts.sort()).toEqual([0, 1]);
    expect(await due(three.sub)).toBe(addMonths(DAY, 1, Number(DAY.slice(8))));
  });
});
