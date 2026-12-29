// La Copa Trueno en la base. Lo público nunca lleva teléfonos, años de
// nacimiento ni el nombre de quien no tiene permiso firmado.
import { categoryOf, parseMark, type Category, type Config, type Kind } from "@/components/copa/score";
import { RuleError, type Row, type Tx } from "./d1";

type Args = Record<string, unknown>;
const id = () => crypto.randomUUID();
const bools = (rows: Row[], ...keys: string[]) => rows.map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, Boolean(r[k])])) }));

const config = async (tx: Tx) => (await tx.first<Config>("select name, year, points, participation_points, improvement_points from copa_config"))!;

export async function publicView(tx: Tx) {
  const settings = await config(tx);
  const categories = await tx.all<Category>("select id, name, min_age, max_age from copa_categories order by min_age");
  const athletes = await tx.all<{ id: string; club_id: string; full_name: string; birth_year: number; sex: string; consent: number }>(
    "select id, club_id, full_name, birth_year, sex, consent from copa_athletes");
  return {
    config: settings,
    categories,
    rounds: await tx.all("select id, name, day, venue, position from copa_rounds order by position"),
    events: await tx.all("select id, name, kind, position from copa_events where active = 1 order by position"),
    clubs: await tx.all("select id, name, color from copa_clubs where active = 1 order by name"),
    athletes: athletes.map((a) => ({
      id: a.id, club_id: a.club_id, sex: a.sex,
      name: a.consent ? a.full_name : null,
      category_id: categoryOf(categories, settings.year, a.birth_year),
    })),
    results: await tx.all("select round_id, event_id, athlete_id, value from copa_results"),
    sponsors: await tx.all("select name, tier from copa_sponsors where active = 1 order by name"),
  };
}

const field = (value: unknown, max: number, required = true) => {
  const text = String(value ?? "").trim().replace(/\s+/g, " ");
  if (text.length > max || (required && !text)) throw new RuleError("Revisa los datos");
  return text;
};

/** Formulario público. El tope de pendientes evita que un robot llene la base. */
export async function request(tx: Tx, a: Args) {
  const kind = a.p_kind === "sponsor" ? "sponsor" : "club";
  const phone = field(a.p_phone, 30);
  if (phone.replace(/\D/g, "").length < 10) throw new RuleError("Escribe el teléfono completo");
  const { open } = (await tx.first<{ open: number }>("select count(*) as open from copa_requests where handled = 0"))!;
  if (open >= 200) throw new RuleError("No pudimos guardar. Escríbenos por WhatsApp.");
  tx.insert("copa_requests", {
    id: id(), kind, name: field(a.p_name, 80), contact: field(a.p_contact, 80), phone,
    message: field(a.p_message, 300, false), created_at: new Date().toISOString(),
  });
}

export async function adminView(tx: Tx) {
  return {
    ...(await publicView(tx)),
    events: bools(await tx.all("select * from copa_events order by position"), "active"),
    clubs: bools(await tx.all("select * from copa_clubs order by name"), "active"),
    people: bools(await tx.all("select id, club_id, full_name, birth_year, sex, consent from copa_athletes order by full_name"), "consent"),
    sponsors: bools(await tx.all("select * from copa_sponsors order by name"), "active"),
    requests: bools(await tx.all("select * from copa_requests order by handled, created_at desc limit 200"), "handled"),
  };
}

/** Hasta 40 por vez: el plan gratis permite 50 consultas por visita. */
const list = (value: unknown) => {
  if (!Array.isArray(value) || value.length === 0 || value.length > 40) throw new RuleError("Manda entre 1 y 40 a la vez");
  return value as Args[];
};

export async function addAthletes(tx: Tx, a: Args) {
  const year = new Date().getUTCFullYear();
  for (const row of list(a.p_rows)) {
    const birth = Number(row.birth_year);
    if (!Number.isInteger(birth) || birth < 1940 || birth > year) throw new RuleError("Revisa el año de nacimiento");
    if (row.sex !== "F" && row.sex !== "M") throw new RuleError("Falta si es niña (F) o niño (M)");
    tx.insert("copa_athletes", {
      id: id(), club_id: a.p_club_id, full_name: field(row.full_name, 80), birth_year: birth,
      sex: row.sex, consent: row.consent === true, created_at: new Date().toISOString(),
    });
  }
}

/** Guarda marcas tal como se escriben. Una casilla vacía borra la marca. */
export async function setResults(tx: Tx, a: Args) {
  const event = await tx.first<{ kind: Kind }>("select kind from copa_events where id = ?", a.p_event_id);
  if (!event) throw new RuleError("Esa prueba no existe");
  for (const row of list(a.p_rows)) {
    const text = String(row.mark ?? "").trim();
    if (!text) {
      tx.write("delete from copa_results where round_id = ? and event_id = ? and athlete_id = ?", a.p_round_id, a.p_event_id, row.athlete_id);
      continue;
    }
    const value = parseMark(event.kind, text);
    if (value === null) throw new RuleError(`No entiendo la marca "${text}"`);
    tx.write(`insert into copa_results (round_id, event_id, athlete_id, value) values (?, ?, ?, ?)
      on conflict (round_id, event_id, athlete_id) do update set value = excluded.value`, a.p_round_id, a.p_event_id, row.athlete_id, value);
  }
}
