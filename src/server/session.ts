import { type Database } from "./d1";

// Entrada al panel. La clave la genera scripts/crear-clave.mjs: es larga y al
// azar, así que basta guardar su huella. Una contraseña elegida por una persona
// necesitaría un cálculo lento que no cabe en el plan gratis de Cloudflare.

const COOKIE = "__Host-panel";
const DAYS = 180;

export async function fingerprint(secret: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

const cookie = (value: string, seconds: number) => `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict`;
const tokenOf = (request: Request) => request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-panel=([\w-]+)/)?.[1];

/** Id del administrador que tiene la sesión abierta, o null. */
export async function adminOf(db: Database, request: Request) {
  const token = tokenOf(request);
  if (!token) return null;
  const { results } = await db.prepare("select admin_id from sessions where token_hash = ? and expires_at > ?")
    .bind(await fingerprint(token), new Date().toISOString()).all<{ admin_id: string }>();
  return results[0]?.admin_id ?? null;
}

/** La galleta de la sesión nueva, o null si la clave no es de nadie. */
export async function signIn(db: Database, key: string) {
  const { results } = await db.prepare("select id from admins where key_hash = ?").bind(await fingerprint(key.trim())).all<{ id: string }>();
  if (!results[0]) return null;
  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  await db.batch([
    db.prepare("delete from sessions where expires_at < ?").bind(new Date().toISOString()),
    db.prepare("insert into sessions (token_hash, admin_id, expires_at) values (?, ?, ?)").bind(await fingerprint(token), results[0].id, new Date(Date.now() + DAYS * 864e5).toISOString()),
  ]);
  return cookie(token, DAYS * 86400);
}

export async function signOut(db: Database, request: Request) {
  const token = tokenOf(request);
  if (token) await db.batch([db.prepare("delete from sessions where token_hash = ?").bind(await fingerprint(token))]);
  return cookie("", 0);
}
