// Después de compilar: deja las páginas ya hechas como archivos, con las cabeceras
// de next.config.js, para que worker.ts las sirva sin despertar a Next.
import { cpSync, globSync, readFileSync, writeFileSync } from "node:fs";
import nextConfig from "../next.config.js";

const from = ".next/server/app/";
const files = globSync(`${from}**/*.html`).map((file) => file.slice(from.length)).filter((file) => !file.startsWith("_"));
for (const file of files) cpSync(from + file, `.open-next/assets/_paginas/${file}`);
const pages = files.map((file) => `/${file.slice(0, -".html".length)}`.replace(/^\/index$/, "/"));
cpSync(`${from}_not-found.html`, ".open-next/assets/_paginas/_no-encontrada.html");
// Iconos, robots y mapa del sitio son archivos comunes.
const bodies = globSync(`${from}**/*.body`).map((file) => file.slice(from.length, -".body".length));
for (const file of bodies) cpSync(`${from}${file}.body`, `.open-next/assets/${file}`);

// worker.ts responde "no encontrada" a lo que no esté aquí: una página que no quede hecha no abriría.
const { staticRoutes, dynamicRoutes } = JSON.parse(readFileSync(".next/routes-manifest.json", "utf8"));
const ready = new Set([...pages, ...bodies.map((file) => `/${file}`)]);
const missing = [
  ...staticRoutes.map((r) => r.page).filter((page) => !page.startsWith("/_") && !page.startsWith("/api/") && !ready.has(page)),
  ...dynamicRoutes.filter((r) => !pages.some((page) => new RegExp(r.regex).test(page))).map((r) => r.page),
];
if (missing.length > 0) throw new Error(`Estas páginas no quedaron hechas al compilar: ${missing.join(", ")}`);
writeFileSync(".open-next/paginas.js", `export const pages = ${JSON.stringify(pages)};\n`);

const headers = (await nextConfig.headers()).map(({ source, headers }) => {
  const path = source === "/(.*)" ? "/*" : `/_paginas${source}`;
  // "!" quita la cabecera general antes de poner la de esa página.
  return [path, ...headers.flatMap(({ key, value }) => [...(path === "/*" ? [] : [`  ! ${key}`]), `  ${key}: ${value}`])].join("\n");
});
headers.push("/_next/static/*\n  Cache-Control: public, max-age=31536000, immutable");
writeFileSync(".open-next/assets/_headers", `${headers.join("\n")}\n`);
console.log(`${pages.length} páginas listas`);
