// Copia a public/ocr el lector de texto y el idioma, para servirlos desde el
// propio sitio y no desde un tercero. Corre solo después de instalar.
import { cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const tesseract = dirname(require.resolve("tesseract.js/package.json"));
const core = dirname(createRequire(join(tesseract, "package.json")).resolve("tesseract.js-core/package.json"));
const spanish = dirname(require.resolve("@tesseract.js-data/spa/package.json"));
const out = join(import.meta.dirname, "..", "public", "ocr");

mkdirSync(out, { recursive: true });
cpSync(join(tesseract, "dist", "worker.min.js"), join(out, "worker.min.js"));
cpSync(join(spanish, "4.0.0_best_int", "spa.traineddata.gz"), join(out, "spa.traineddata.gz"));
for (const kind of ["lstm", "simd-lstm", "relaxedsimd-lstm"]) {
  const file = `tesseract-core-${kind}.wasm.js`;
  cpSync(join(core, file), join(out, file));
}
