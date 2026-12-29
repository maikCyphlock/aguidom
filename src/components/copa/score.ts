// Puntos, ranking y récords de la copa. Puro: lo usan la web y sus pruebas.

export type Kind = "time" | "distance";
export type Sex = "F" | "M";
export type Config = { name: string; year: number; points: string; participation_points: number; improvement_points: number };
export type Round = { id: string; name: string; day: string | null; venue: string; position: number };
export type Category = { id: string; name: string; min_age: number; max_age: number };
export type Event = { id: string; name: string; kind: Kind; position: number };
export type Club = { id: string; name: string; color: string };
/** name null: no hay permiso para publicarlo. */
export type Athlete = { id: string; club_id: string; name: string | null; category_id: string | null; sex: Sex };
export type Result = { round_id: string; event_id: string; athlete_id: string; value: number };
export type Sponsor = { name: string; tier: "temporada" | "fecha" | "beca" };
export type Copa = {
  config: Config; rounds: Round[]; categories: Category[]; events: Event[];
  clubs: Club[]; athletes: Athlete[]; results: Result[]; sponsors: Sponsor[];
};

export const categoryOf = (categories: Category[], year: number, birthYear: number) =>
  categories.find((c) => year - birthYear >= c.min_age && year - birthYear <= c.max_age)?.id ?? null;

export const pointsTable = (text: string) => text.split(",").map((n) => Number(n.trim())).filter((n) => Number.isFinite(n) && n >= 0);
const better = (kind: Kind, a: number, b: number) => (kind === "time" ? a < b : a > b);

export type Scored = Result & { place: number; points: number; improved: boolean };

/** Cada fecha, prueba, categoría y sexo se puntúa aparte. Empate: mismo puesto y mismos puntos. */
export function score(copa: Copa): Scored[] {
  const table = pointsTable(copa.config.points);
  const athletes = new Map(copa.athletes.map((a) => [a.id, a]));
  const events = new Map(copa.events.map((e) => [e.id, e]));
  const order = new Map([...copa.rounds].sort((a, b) => a.position - b.position).map((r, i) => [r.id, i]));
  const results = copa.results
    .filter((r) => athletes.has(r.athlete_id) && events.has(r.event_id) && order.has(r.round_id))
    .sort((a, b) => order.get(a.round_id)! - order.get(b.round_id)!);

  const groups = new Map<string, Result[]>();
  for (const r of results) {
    const a = athletes.get(r.athlete_id)!;
    if (!a.category_id) continue;
    const key = [r.round_id, r.event_id, a.category_id, a.sex].join("|");
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }

  const best = new Map<string, number>();
  const scored: Scored[] = [];
  for (const group of Array.from(groups.values())) {
    const kind = events.get(group[0].event_id)!.kind;
    for (const r of group) {
      const place = 1 + group.filter((other) => better(kind, other.value, r.value)).length;
      const key = `${r.athlete_id}|${r.event_id}`;
      const previous = best.get(key);
      const improved = previous !== undefined && better(kind, r.value, previous);
      if (previous === undefined || improved) best.set(key, r.value);
      const points = (table[place - 1] ?? copa.config.participation_points) + (improved ? copa.config.improvement_points : 0);
      scored.push({ ...r, place, points, improved });
    }
  }
  return scored;
}

export type Standing<T> = { item: T; points: number; golds: number; place: number };

/** Ordena por puntos y, si empatan, por primeros lugares. */
function rank<T>(rows: { item: T; points: number; golds: number }[]): Standing<T>[] {
  const ahead = (a: { points: number; golds: number }, b: { points: number; golds: number }) => a.points > b.points || (a.points === b.points && a.golds > b.golds);
  return rows
    .map((row) => ({ ...row, place: 1 + rows.filter((other) => ahead(other, row)).length }))
    .sort((a, b) => a.place - b.place);
}

function totals<T extends { id: string }>(items: T[], scored: Scored[], idOf: (s: Scored) => string | undefined) {
  const sum = new Map<string, { points: number; golds: number }>();
  for (const s of scored) {
    const id = idOf(s);
    if (!id) continue;
    const t = sum.get(id) ?? { points: 0, golds: 0 };
    sum.set(id, { points: t.points + s.points, golds: t.golds + (s.place === 1 ? 1 : 0) });
  }
  return rank(items.filter((i) => sum.has(i.id)).map((item) => ({ item, ...sum.get(item.id)! })));
}

export const athleteStandings = (copa: Copa, scored: Scored[], category: string, sex: Sex) =>
  totals(copa.athletes.filter((a) => a.category_id === category && a.sex === sex), scored, (s) => s.athlete_id);

export function clubStandings(copa: Copa, scored: Scored[]) {
  const club = new Map(copa.athletes.map((a) => [a.id, a.club_id]));
  return totals(copa.clubs, scored, (s) => club.get(s.athlete_id));
}

/** La mejor marca de cada prueba. Solo de quienes tienen permiso: un récord lleva nombre. */
export function records(copa: Copa, category: string, sex: Sex) {
  const athletes = new Map(copa.athletes.filter((a) => a.name && a.category_id === category && a.sex === sex).map((a) => [a.id, a]));
  return [...copa.events].sort((a, b) => a.position - b.position).flatMap((event) => {
    let top: Result | undefined;
    for (const r of copa.results) {
      if (r.event_id === event.id && athletes.has(r.athlete_id) && (!top || better(event.kind, r.value, top.value))) top = r;
    }
    return top ? [{ event, result: top, athlete: athletes.get(top.athlete_id)! }] : [];
  });
}

export function formatMark(kind: Kind, value: number) {
  const two = (n: number) => String(n).padStart(2, "0");
  if (kind === "distance") return `${Math.floor(value / 100)},${two(value % 100)} m`;
  if (value < 6000) return `${Math.floor(value / 100)},${two(value % 100)} s`;
  return `${Math.floor(value / 6000)}:${two(Math.floor((value % 6000) / 100))},${two(value % 100)}`;
}

/** "8,42", "1:05,2" o "3.25". Devuelve centésimas o centímetros, o null si no se entiende. */
export function parseMark(kind: Kind, text: string): number | null {
  const match = text.trim().replace(/\s*(s|m)$/i, "").match(/^(?:(\d{1,2}):)?(\d{1,4})(?:[.,](\d{1,2}))?$/);
  if (!match) return null;
  const [, minutes, whole, fraction = ""] = match;
  if (minutes && (kind === "distance" || Number(whole) > 59)) return null;
  const value = Number(minutes ?? 0) * 6000 + Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return value > 0 ? value : null;
}
