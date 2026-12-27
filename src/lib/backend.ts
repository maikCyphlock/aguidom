import { getCloudflareContext } from "@opennextjs/cloudflare";
import { call } from "@/server/api";
import type { Database } from "@/server/d1";

/** La base D1 de este despliegue. Null si no la tiene. */
export function database(): Database | null {
  try {
    return (getCloudflareContext().env as { DB?: Database }).DB ?? null;
  } catch {
    return null;
  }
}

/** Base de datos con los permisos del servidor. Null si este despliegue no la tiene. */
export function serverBackend() {
  const db = database();
  return db && { rpc: (name: string, args?: Record<string, unknown>) => call(db, { role: "server" }, name, args) };
}
