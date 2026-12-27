import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import type { Database } from "@/server/d1";

/** Una D1 de verdad, en memoria: la misma que usa Cloudflare en local. */
export async function localD1() {
  const { env, dispose } = await getPlatformProxy<{ DB: Database }>({ persist: false });
  const db = env.DB;
  for (const file of readdirSync("d1/migrations").sort()) {
    const sql = readFileSync(`d1/migrations/${file}`, "utf8").replace(/^\s*--.*$/gm, "");
    // Cada instrucción termina en fin de línea; un disparador, en "end;".
    const statements = sql.match(/^create trigger[^]*?\bend;$|^\w[^]*?;$/gm) ?? [];
    await db.batch(statements.map((s) => db.prepare(s)));
  }
  return { db, stop: dispose };
}
