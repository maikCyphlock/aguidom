// Entrada en Cloudflare. El plan gratis da 10 ms de procesador por visita, y solo
// despertar a Next cuesta más. Por eso las páginas, que ya vienen hechas, y las
// rutas del portal se atienden aquí. A Next solo le quedan las imágenes.
// Los archivos de .open-next los crea `bun run cloudflare`.
import next from "./.open-next/worker.js";
import { runWithCloudflareRequestContext } from "./.open-next/cloudflare/init.js";
import { pages } from "./.open-next/paginas.js";
import * as binance from "./src/app/api/binance/route";
import * as contact from "./src/app/api/contact/route";
import * as copa from "./src/app/api/copa/route";
import * as panel from "./src/app/api/panel/route";
import * as portal from "./src/app/api/portal/route";
import * as sesion from "./src/app/api/sesion/route";
import * as tasa from "./src/app/api/tasa/route";
import * as whatsapp from "./src/app/api/whatsapp/route";
import * as archivo from "./src/app/api/whatsapp/archivo/route";
import * as enviar from "./src/app/api/whatsapp/enviar/route";

type Env = { ASSETS: { fetch: (request: Request) => Promise<Response> }; COMUNIDAD_HOST?: string };
type Handler = (request: Request) => Response | Promise<Response>;

const ROUTES: Record<string, Record<string, unknown>> = {
  "/api/panel": panel, "/api/portal": portal, "/api/sesion": sesion, "/api/tasa": tasa, "/api/binance": binance, "/api/contact": contact, "/api/copa": copa,
  "/api/whatsapp": whatsapp, "/api/whatsapp/enviar": enviar, "/api/whatsapp/archivo": archivo,
};
const READY = new Set<string>(pages);

const worker = {
  async fetch(request: Request, env: Env, ctx: unknown): Promise<Response> {
    const { pathname, origin, search, hostname } = new URL(request.url);
    // El subdominio de la comunidad abre directo en ella. El nombre está en wrangler.jsonc.
    if (pathname === "/" && hostname === env.COMUNIDAD_HOST && READY.has("/comunidad")) {
      return env.ASSETS.fetch(new Request(`${origin}/_paginas/comunidad`, request));
    }
    // Al tocar un enlace Next pide aquí otra cosa (RSC). Recibe la página y la abre completa.
    if ((request.method === "GET" || request.method === "HEAD") && !/^\/(api|_next|cdn-cgi)\//.test(pathname)) {
      const path = pathname.replace(/\/+$/, "") || "/";
      if (READY.has(path)) {
        return path === pathname ? env.ASSETS.fetch(new Request(`${origin}/_paginas${pathname}`, request)) : Response.redirect(`${origin}${path}${search}`, 308);
      }
      const page = await env.ASSETS.fetch(new Request(`${origin}/_paginas/_no-encontrada`));
      return new Response(page.body, { status: 404, headers: page.headers });
    }
    const handler = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname][request.method] : undefined;
    if (handler) return runWithCloudflareRequestContext(request, env, ctx, () => (handler as Handler)(request));
    return next.fetch(request, env, ctx);
  },
};
export default worker;
