import { describe, expect, it } from "vitest";
import { guessMethod, usdt } from "./binance";

const movil = { id: "m", name: "Pago móvil" };
const binance = { id: "b", name: "Binance Pay" };

describe("guessMethod", () => {
  it("reconoce el método por la moneda de la captura", () => {
    expect(guessMethod([binance, movil], { usdt: true, currency: "USD" })).toBe("b");
    expect(guessMethod([binance, movil], { currency: "VES" })).toBe("m");
  });
  it("pregunta cuando no está claro", () => {
    expect(guessMethod([binance, movil], {})).toBeUndefined();
    expect(guessMethod([binance, movil], { currency: "USD" })).toBeUndefined();
    expect(guessMethod([movil], { usdt: true, currency: "USD" })).toBeUndefined();
    expect(guessMethod([binance, movil, { id: "t", name: "Transferencia" }], { currency: "VES" })).toBeUndefined();
  });
  it("escribe el monto en USDT", () => {
    expect(usdt(15)).toBe("15 USDT");
    expect(usdt(12.5)).toBe("12,5 USDT");
  });
});
