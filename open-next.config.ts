import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

// Las páginas se arman al compilar y se sirven ya hechas: el plan gratis da poco
// procesador por visita. Nada se regenera después, así que no hace falta más caché.
export default defineCloudflareConfig({ incrementalCache: staticAssetsIncrementalCache, enableCacheInterception: true });
