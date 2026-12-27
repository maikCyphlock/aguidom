import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Los de src/lib y src/app usan bun: `bun test src/lib src/app`.
  test: { include: ["tests/d1/**/*.test.ts", "src/components/**/*.test.ts", "puente-binance/**/*.test.ts"] },
});
