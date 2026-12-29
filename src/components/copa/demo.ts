import type { Copa } from "./score";

// Datos inventados para ver la web sin base de datos. La página lo avisa.
const names: [string, "F" | "M"][] = [["Atleta Sol", "F"], ["Atleta Luna", "F"], ["Atleta Brisa", "F"], ["Atleta Río", "M"], ["Atleta Cerro", "M"], ["Atleta Llano", "M"]];
const categories = [
  { id: "chispas", name: "Chispas", min_age: 5, max_age: 6 }, { id: "relampagos", name: "Relámpagos", min_age: 7, max_age: 8 },
  { id: "centellas", name: "Centellas", min_age: 9, max_age: 10 }, { id: "rayos", name: "Rayos", min_age: 11, max_age: 12 },
  { id: "truenos", name: "Truenos", min_age: 13, max_age: 15 }, { id: "tormenta", name: "Tormenta", min_age: 16, max_age: 99 },
];
const athletes = categories.flatMap((c, i) => names.map(([name, sex], j) => ({ id: `${c.id}-${j}`, club_id: `c${(i + j) % 3}`, name, sex, category_id: c.id })));
const events = [
  { id: "velocidad", name: "Velocidad 50 m", kind: "time" as const, position: 1 },
  { id: "salto", name: "Salto largo", kind: "distance" as const, position: 2 },
  { id: "pelota", name: "Lanzamiento de pelota", kind: "distance" as const, position: 3 },
];

export const DEMO: Copa = {
  config: { name: "Copa Trueno", year: 2027, points: "10,8,6,5,4,3,2", participation_points: 1, improvement_points: 1 },
  rounds: [
    { id: "f1", name: "Fecha 1", day: null, venue: "", position: 1 },
    { id: "f2", name: "Fecha 2", day: null, venue: "", position: 2 },
    { id: "final", name: "Gran final", day: null, venue: "", position: 3 },
  ],
  categories,
  events,
  clubs: [{ id: "c0", name: "Club de ejemplo Norte", color: "#9ecc30" }, { id: "c1", name: "Club de ejemplo Sur", color: "#ffd60a" }, { id: "c2", name: "Club de ejemplo Centro", color: "#5ac8fa" }],
  athletes,
  results: ["f1", "f2"].flatMap((round, r) => athletes.flatMap((a, n) => events.map((e, k) => {
    const noise = (n * 37 + k * 11 + r * 53) % 97;
    const value = e.kind === "time" ? 1100 - Math.floor(n / 6) * 50 + noise - r * 15 : (k === 1 ? 150 : 900) + Math.floor(n / 6) * (k === 1 ? 45 : 350) + noise + r * 10;
    return { round_id: round, event_id: e.id, athlete_id: a.id, value };
  }))),
  sponsors: [],
};
