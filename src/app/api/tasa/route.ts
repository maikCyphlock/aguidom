import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

export const dynamic = "force-dynamic";

// Publica la tasa oficial del BCV de cada día, sin clave. Trae también los días
// anteriores, así que no hace falta una tarea diaria: se ponen al día al entrar.
const SOURCE = process.env.BCV_RATES_URL ?? "https://ve.dolarapi.com/v1/historicos/dolares/oficial";
const EVERY = 30 * 60 * 1000;
const DAYS = 400;

type Quote = { fecha?: string; promedio?: number | null; venta?: number | null };
let last = 0;

/** Trae las tasas nuevas a la base. Es público: no recibe nada y como mucho consulta cada media hora. */
export async function POST() {
  const url = process.env.AMPLIFY_BACKEND_URL;
  if (!url) return Response.json({ saved: 0 }, { status: 503 });
  if (Date.now() - last < EVERY) return Response.json({ saved: 0 });
  last = Date.now();
  try {
    const response = await fetch(SOURCE, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`La fuente respondió ${response.status}`);
    const quotes = (await response.json()) as Quote[];
    const rates = quotes
      .map((q) => ({ day: q.fecha?.slice(0, 10), rate: Number(q.promedio ?? q.venta) }))
      .filter((r) => r.day && r.rate > 0)
      .sort((a, b) => b.day!.localeCompare(a.day!))
      .slice(0, DAYS);
    const db = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
    const { data, error } = await db.rpc("save_rates", { p_rates: rates });
    if (error) throw new Error(error.message);
    return Response.json({ saved: data });
  } catch (error) {
    // Un fallo se reintenta en un minuto, no en media hora.
    last = Date.now() - EVERY + 60_000;
    console.error("tasa:", error);
    return Response.json({ saved: 0 }, { status: 502 });
  }
}
