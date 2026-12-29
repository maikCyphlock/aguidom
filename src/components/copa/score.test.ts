import { describe, expect, it } from "vitest";
import { DEMO } from "./demo";
import { athleteStandings, categoryOf, clubStandings, formatMark, parseMark, records, score, type Copa } from "./score";

const copa: Copa = {
  ...DEMO,
  clubs: [{ id: "a", name: "A", color: "#000" }, { id: "b", name: "B", color: "#fff" }],
  athletes: [
    { id: "1", club_id: "a", name: "Uno", sex: "F", category_id: "rayos" },
    { id: "2", club_id: "b", name: "Dos", sex: "F", category_id: "rayos" },
    { id: "3", club_id: "b", name: null, sex: "F", category_id: "rayos" },
  ],
  results: [
    { round_id: "f2", event_id: "velocidad", athlete_id: "1", value: 800 },
    { round_id: "f1", event_id: "velocidad", athlete_id: "1", value: 900 },
    { round_id: "f1", event_id: "velocidad", athlete_id: "2", value: 850 },
    { round_id: "f1", event_id: "velocidad", athlete_id: "3", value: 850 },
  ],
};

describe("puntos de la copa", () => {
  it("empata, respeta el orden de las fechas y premia mejorar", () => {
    const scored = score(copa);
    const of = (a: string, r: string) => scored.find((s) => s.athlete_id === a && s.round_id === r)!;
    expect(of("2", "f1")).toMatchObject({ place: 1, points: 10, improved: false });
    expect(of("3", "f1")).toMatchObject({ place: 1, points: 10 });
    expect(of("1", "f1")).toMatchObject({ place: 3, points: 6 });
    expect(of("1", "f2")).toMatchObject({ place: 1, points: 11, improved: true });
    expect(athleteStandings(copa, scored, "rayos", "F").map((s) => [s.item.id, s.points])).toEqual([["1", 17], ["2", 10], ["3", 10]]);
    expect(clubStandings(copa, scored).map((s) => [s.item.id, s.points])).toEqual([["b", 20], ["a", 17]]);
  });

  it("un récord nunca es de alguien sin permiso", () => {
    const only = { ...copa, results: [{ round_id: "f1", event_id: "velocidad", athlete_id: "3", value: 1 }] };
    expect(records(only, "rayos", "F")).toEqual([]);
  });

  it("lee y escribe marcas", () => {
    expect(parseMark("time", "8,42")).toBe(842);
    expect(parseMark("time", "1:05,2")).toBe(6520);
    expect(parseMark("distance", "3.25 m")).toBe(325);
    expect(parseMark("distance", "1:05")).toBeNull();
    expect(parseMark("time", "ocho")).toBeNull();
    expect(formatMark("time", 6520)).toBe("1:05,20");
    expect(formatMark("distance", 305)).toBe("3,05 m");
  });

  it("asigna la categoría por el año de nacimiento", () => {
    expect(categoryOf(DEMO.categories, 2027, 2022)).toBe("chispas");
    expect(categoryOf(DEMO.categories, 2027, 2024)).toBeNull();
  });
});
