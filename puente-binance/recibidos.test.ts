import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "./api/recibidos.js";

const row = (over: object) => ({ orderType: "C2C", transactionId: "M_P_1", transactionTime: 1798410763183, amount: "15.07", currency: "USDT", payerInfo: { name: "P", binanceId: "9" }, ...over });
async function call(authorization?: string) {
  const res = { code: 200, body: undefined as unknown, setHeader() {}, status(c: number) { this.code = c; return this; }, json(b: unknown) { this.body = b; } };
  await handler({ headers: { authorization }, query: { desde: "0" } }, res);
  return res;
}
const keys = () => { vi.stubEnv("BINANCE_API_KEY", "k"); vi.stubEnv("BINANCE_API_SECRET", "s"); vi.stubEnv("PUENTE_CLAVE", "larga"); };
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("puente con Binance", () => {
  it("no responde sin claves ni sin la contraseña", async () => {
    expect((await call("Bearer larga")).code).toBe(503);
    keys();
    expect((await call()).code).toBe(401);
    expect((await call("Bearer otra")).code).toBe(401);
  });
  it("firma la consulta y devuelve solo lo recibido en dólares", async () => {
    keys();
    const get = vi.fn(async () => Response.json({ code: "000000", data: [row({}), row({ amount: "-15" }), row({ currency: "BNB" }), row({ orderType: "PAY_REFUND" })] }));
    vi.stubGlobal("fetch", get);
    expect((await call("Bearer larga")).body).toEqual([{ id: "M_P_1", amount: "15.07", at: "2026-12-27T22:32:43.183Z", payer: "P" }]);
    const [url] = get.mock.calls[0] as unknown as [string];
    const [query, signature] = url.split("?")[1].split("&signature=");
    expect(signature).toBe(createHmac("sha256", "s").update(query).digest("hex"));
  });
  it("no muestra el error de Binance", async () => {
    keys();
    vi.stubGlobal("fetch", async () => Response.json({ code: -2008, msg: "Invalid Api-Key ID." }, { status: 400 }));
    expect(await call("Bearer larga")).toMatchObject({ code: 502, body: { error: "Binance no respondió." } });
  });
});
