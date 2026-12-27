// Después de compilar: deja las páginas ya hechas como archivos, con las cabeceras
// de next.config.js, para que worker.ts las sirva sin despertar a Next.
import { cpSync, globSync, writeFileSync } from "node:fs";
import nextConfig from "../next.config.js";

const from = ".next/server/app/";
const files = globSync(`${from}**/*.html`).map((file) => file.slice(from.length)).filter((file) => !file.startsWith("_"));
for (const file of files) cpSync(from + file, `.open-next/assets/_paginas/${file}`);
const pages = files.map((file) => `/${file.slice(0, -".html".length)}`.replace(/^\/index$/, "/"));
writeFileSync(".open-next/paginas.js", `export const pages = ${JSON.stringify(pages)};\n`);

const headers = (await nextConfig.headers()).map(({ source, headers }) => {
  const path = source === "/(.*)" ? "/*" : `/_paginas${source}`;
  // "!" quita la cabecera general antes de poner la de esa página.
  return [path, ...headers.flatMap(({ key, value }) => [...(path === "/*" ? [] : [`  ! ${key}`]), `  ${key}: ${value}`])].join("\n");
});
headers.push("/_next/static/*\n  Cache-Control: public, max-age=31536000, immutable");
writeFileSync(".open-next/assets/_headers", `${headers.join("\n")}\n`);
console.log(`${pages.length} páginas listas`);
