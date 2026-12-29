import { describe, expect, it } from "bun:test";
import { formatTime, getNextPractice, type PracticeSchedule } from "./next-practice";

// Lunes, martes y jueves.
const schedule: PracticeSchedule = {
  days: [true, true, false, true, false, false, false].map((active) => ({ active })),
  times: ["06:00", "16:00"],
  suspended: [],
};

/** Hora de Venezuela. El 28 de diciembre de 2026 es lunes. */
const at = (local: string) => new Date(`${local}:00-04:00`);

describe("getNextPractice", () => {
  it("salta el fin de semana", () => {
    expect(getNextPractice(at("2026-12-25T20:00"), schedule)).toEqual({ day: "el lunes", time: "6:00 a.m." });
  });

  it("dice mañana la noche anterior, aunque en UTC ya sea el mismo día", () => {
    expect(getNextPractice(at("2026-12-27T22:00"), schedule)).toEqual({ day: "mañana", time: "6:00 a.m." });
  });

  it("pasa a la tarde cuando la de la mañana ya empezó", () => {
    expect(getNextPractice(at("2026-12-28T05:59"), schedule)).toEqual({ day: "hoy", time: "6:00 a.m." });
    expect(getNextPractice(at("2026-12-28T06:00"), schedule)).toEqual({ day: "hoy", time: "4:00 p.m." });
  });

  it("pasa al día siguiente después de la última", () => {
    expect(getNextPractice(at("2026-12-29T16:00"), schedule)).toEqual({ day: "el jueves", time: "6:00 a.m." });
  });

  it("se salta las fechas suspendidas y da la fecha si falta una semana o más", () => {
    const suspended = ["2026-12-28", "2026-12-29", "2026-12-31"];
    expect(getNextPractice(at("2026-12-26T09:00"), { ...schedule, suspended })).toEqual({
      day: "el lunes 4 de enero",
      time: "6:00 a.m.",
    });
  });

  it("devuelve null si no hay prácticas", () => {
    const days = schedule.days.map(() => ({ active: false }));
    expect(getNextPractice(at("2026-12-26T09:00"), { ...schedule, days })).toBeNull();
  });
});

describe("formatTime", () => {
  it("usa reloj de 12 horas", () => {
    expect(["00:30", "06:00", "12:00", "16:05"].map(formatTime)).toEqual([
      "12:30 a.m.",
      "6:00 a.m.",
      "12:00 p.m.",
      "4:05 p.m.",
    ]);
  });
});
