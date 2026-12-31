import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call } from "@/server/api";
import type { Database } from "@/server/d1";
import { localD1 } from "./local";

let db: Database;
let stop: () => Promise<void>;
beforeAll(async () => ({ db, stop } = await localD1()), 30_000);
afterAll(() => stop());

const admin = { role: "admin", id: "yo" } as const;
const family = { role: "portal" } as const;
const links = ["11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"];

describe("comunidad en la base", () => {
  it("publica, cada familia responde sin ver a las demás y el club las cuenta", async () => {
    for (const [i, link] of links.entries()) {
      await db.batch([
        db.prepare("insert into representatives (id, full_name, phone, phone_key, created_at) values (?, ?, ?, ?, ?)").bind(`r${i}`, `Familia ${i}`, `0414000000${i}`, `414000000${i}`, "2027-01-01"),
        db.prepare("insert into access_links (id, representative_id, created_at) values (?, ?, ?)").bind(link, `r${i}`, "2027-01-01"),
      ]);
    }
    const post = (await call(db, admin, "save", { p_table: "community_posts", p_row: { title: "Caminata", body: "", day: "2099-01-10" } })).data;
    await call(db, admin, "save", { p_table: "community_posts", p_row: { title: "Vieja", body: "", day: "2020-01-01" } });
    for (const going of [false, true]) expect((await call(db, family, "community_answer", { p_link: links[0], p_post_id: post, p_going: going })).error).toBeNull();

    const other = JSON.stringify((await call(db, family, "community_view", { p_link: links[1] })).data);
    expect(other).toContain("Caminata");
    expect(other).not.toContain("Vieja");
    expect(other).not.toContain("Familia 0");
    expect((await call(db, admin, "community_admin")).data).toMatchObject([{ title: "Caminata", going: ["Familia 0"] }]);
  });

  it("sin enlace no se ve ni se responde, y una familia no publica", async () => {
    expect((await call(db, family, "community_view", { p_link: "nada" })).data).toBeNull();
    expect((await call(db, family, "community_answer", { p_link: "nada", p_post_id: "x", p_going: true })).error).toBeTruthy();
    expect((await call(db, family, "save", { p_table: "community_posts", p_row: { title: "x" } })).error?.code).toBe("42501");
  });
});
