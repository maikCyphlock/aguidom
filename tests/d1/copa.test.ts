import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call } from "@/server/api";
import type { Database } from "@/server/d1";
import { localD1 } from "./local";

let db: Database;
let stop: () => Promise<void>;
beforeAll(async () => ({ db, stop } = await localD1()), 30_000);
afterAll(() => stop());

const admin = { role: "admin", id: "yo" } as const;
const server = { role: "server" } as const;
const view = async () => (await call(db, server, "copa_public")).data as { athletes: Record<string, unknown>[]; results: unknown[] };

describe("copa en la base", () => {
  it("no publica nombres sin permiso, ni años de nacimiento", async () => {
    const club = (await call(db, admin, "save", { p_table: "copa_clubs", p_row: { name: "Club" } })).data;
    const added = await call(db, admin, "copa_add_athletes", { p_club_id: club, p_rows: [
      { full_name: "Con Permiso", birth_year: 2018, sex: "F", consent: true },
      { full_name: "Sin Permiso", birth_year: 2018, sex: "M" },
    ] });
    expect(added.error).toBeNull();
    const text = JSON.stringify(await view());
    expect(text).toContain("Con Permiso");
    expect(text).not.toContain("Sin Permiso");
    expect(text).not.toContain("2018");
  });

  it("guarda, corrige y borra marcas", async () => {
    const athlete_id = (await view()).athletes[0].id;
    const put = (mark: string) => call(db, admin, "copa_set_results", { p_round_id: "f1", p_event_id: "velocidad", p_rows: [{ athlete_id, mark }] });
    await put("9,10");
    await put("8,90");
    expect((await view()).results).toEqual([{ round_id: "f1", event_id: "velocidad", athlete_id, value: 890 }]);
    expect((await put("nueve")).error).toBeTruthy();
    await put("");
    expect((await view()).results).toEqual([]);
  });

  it("recibe solicitudes sin mostrarlas al público y el portal no toca la copa", async () => {
    const sent = await call(db, server, "copa_request", { p_kind: "sponsor", p_name: "Tienda", p_contact: "Ana", p_phone: "0414 1234567" });
    expect(sent.error).toBeNull();
    expect(JSON.stringify(await view())).not.toContain("1234567");
    expect((await call(db, { role: "portal" }, "copa_admin")).error?.code).toBe("42501");
    expect((await call(db, server, "copa_request", { p_name: "x", p_contact: "y", p_phone: "1" })).error).toBeTruthy();
  });
});
