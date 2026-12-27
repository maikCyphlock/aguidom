import { database } from "@/lib/backend";
import { adminOf, signIn, signOut } from "@/server/session";

const offline = () => Response.json({ open: false }, { status: 503 });

/** Si este navegador ya entró al panel. */
export async function GET(request: Request) {
  const db = database();
  return db ? Response.json({ open: Boolean(await adminOf(db, request)) }, { headers: { "Cache-Control": "no-store" } }) : offline();
}

export async function POST(request: Request) {
  const db = database();
  if (!db) return offline();
  const { key } = await request.json().catch(() => ({}));
  const cookie = typeof key === "string" && key.length < 200 ? await signIn(db, key) : null;
  return cookie ? Response.json({ open: true }, { headers: { "Set-Cookie": cookie } }) : Response.json({ open: false }, { status: 401 });
}

export async function DELETE(request: Request) {
  const db = database();
  return db ? Response.json({ open: false }, { headers: { "Set-Cookie": await signOut(db, request) } }) : offline();
}
