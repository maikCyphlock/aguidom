import { describe, expect, it } from "vitest";
import { guessCovered, guessCurrency, periodsFor } from "./guess";

const sub = (id: string, price: number) => ({ id, currency: "USD", quotes: [1, 2, 3, 4, 5, 6].map((n) => ({ amount_due: price * n })) });
const ana = sub("ana", 15), beto = sub("beto", 12), caro = sub("caro", 15);

describe("adivinar el pago", () => {
  it("distingue bolívares de dólares por el monto", () => {
    expect(guessCurrency(14234.5, 15, "USD", 948.97)).toBe("VES");
    expect(guessCurrency(15, 15, "USD", 948.97)).toBe("USD");
    expect(guessCurrency(30, 15, "USD", 948.97)).toBe("USD");
    expect(guessCurrency(15, 15, "USD")).toBeUndefined();
  });
  it("reconoce los meses de un solo atleta", () => {
    expect(guessCovered([ana], 15.1)).toEqual({ ids: ["ana"], periods: 1 });
    expect(guessCovered([ana], 45)).toEqual({ ids: ["ana"], periods: 3 });
    expect(guessCovered([ana], 9)).toEqual({ ids: ["ana"], periods: 1 });
    expect(periodsFor([ana], 40)).toBe(2);
  });
  it("reconoce a los hermanos", () => {
    expect(guessCovered([ana, beto], 27)).toEqual({ ids: ["ana", "beto"], periods: 1 });
    expect(guessCovered([ana, beto], 12)).toEqual({ ids: ["beto"], periods: 1 });
  });
  it("si hay duda, no adivina", () => {
    expect(guessCovered([ana, caro], 15)).toBeNull();
    expect(guessCovered([ana, beto], 20)).toBeNull();
    expect(guessCovered([ana, beto], undefined)).toBeNull();
  });
});
