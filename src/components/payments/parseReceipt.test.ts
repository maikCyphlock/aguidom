import { describe, expect, it } from "vitest";
import { parseReceipt } from "./parseReceipt";

const TODAY = "2026-12-24";
const read = (text: string) => parseReceipt(text, TODAY);

// Diseños inventados con las variantes habituales: no son comprobantes reales.
describe("parseReceipt", () => {
  it("lee etiqueta y valor en la misma línea", () => {
    expect(read("¡Operación exitosa!\nMonto: Bs. 5.400,50\nFecha: 23/12/2026 10:42 AM\nReferencia: 004512778123\nBanco: 0102 - BANCO UNO\nTeléfono: 0412-1234567\nCédula: V-12345678"))
      .toEqual({ amount: 5400.5, currency: "VES", reference: "004512778123", date: "2026-12-23" });
  });
  it("lee el valor debajo de la etiqueta", () => {
    expect(read("Pago Móvil\n12.345,00 Bs\nNúmero de referencia\n123456789\nFecha\n24 dic. 2026\nCelular\n04141234567"))
      .toEqual({ amount: 12345, currency: "VES", reference: "123456789", date: "2026-12-24" });
  });
  it("no confunde comisión, saldo, teléfono ni cuenta con el pago", () => {
    expect(read("Comisión Bs. 14,00\nSaldo disponible Bs. 99.999,00\nMonto de la operación\nBs. 980,00\nTeléfono 04121234567\nCuenta 01020000000000001234\nNro. de operación 77881234"))
      .toMatchObject({ amount: 980, reference: "77881234" });
  });
  it("lee montos con coma de miles y fecha ISO", () => {
    expect(read("Total Bs 5,400.50\n2026-12-20\nRef 998877")).toEqual({ amount: 5400.5, currency: "VES", reference: "998877", date: "2026-12-20" });
  });
  it("lee pagos en dólares", () => {
    expect(read("Enviaste $15.00\nConfirmación\n12/20/2026")).toMatchObject({ amount: 15, currency: "USD", date: undefined });
  });
  it("lee pagos de Binance en USDT", () => {
    const paid = { amount: 15, currency: "USD", usdt: true, reference: "351234567890123456", date: "2026-12-23" };
    expect(read("Detalles\n-15.00 USDT\nCompletado\nFecha 2026-12-23 14:30:05\nID de la orden 351234567890123456")).toEqual(paid);
    expect(read("Payment Details\nAmount\n15 USDT\nFee 0 USDT\nOrder ID\n351234567890123456\nTime 2026-12-23 14:30:05")).toEqual(paid);
    expect(read("Enviaste 12.50000000 USDT")).toMatchObject({ amount: 12.5, usdt: true });
    expect(read("Total 1,015.50 USDT")).toMatchObject({ amount: 1015.5 });
  });
  it("no inventa lo que no está", () => {
    expect(read("Hola, te mando la foto mañana 31/12/2026")).toEqual({ amount: undefined, currency: undefined, reference: undefined, date: undefined });
  });
});
