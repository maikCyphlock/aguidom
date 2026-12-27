// Crea una clave para entrar al panel. Se muestra una sola vez; en la base queda
// solo su huella. Uso: node scripts/crear-clave.mjs "Nombre" [--remote]
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";

const [name, where = "--local"] = process.argv.slice(2);
if (!name || !["--local", "--remote"].includes(where)) {
  console.error('Uso: node scripts/crear-clave.mjs "Nombre" [--remote]');
  process.exit(1);
}
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // sin letras que se confundan
const letters = [...randomBytes(200)].filter((b) => b < 248).slice(0, 28).map((b) => ALPHABET[b % 31]).join("");
const key = letters.match(/.{4}/g).join("-");
const hash = createHash("sha256").update(key).digest("hex");
const sql = `insert into admins (id, name, key_hash) values ('${randomUUID()}', '${name.replaceAll("'", "''")}', '${hash}')`;
execFileSync("npx", ["wrangler", "d1", "execute", "DB", where, "--command", sql], { stdio: ["inherit", "ignore", "inherit"] });
console.log(`\nClave de ${name} para el panel:\n\n  ${key}\n\nGuárdala en tu gestor de contraseñas. No se puede volver a ver.`);
