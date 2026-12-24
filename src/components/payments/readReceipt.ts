import type { Worker } from "tesseract.js";
import { type ReceiptData, parseReceipt } from "./parseReceipt";

// El lector corre en el teléfono: la foto no va a ningún servicio de terceros y
// no cuesta nada. Son unos 4 MB la primera vez; después quedan guardados.
let worker: Promise<Worker> | null = null;

export function preloadReader() {
  worker ??= import("tesseract.js").then(({ createWorker }) =>
    createWorker("spa", 1, { workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr", workerBlobURL: false }),
  );
  worker.catch(() => { worker = null; });
  return worker;
}

/** Texto oscuro sobre fondo claro y a buen tamaño, que es lo que mejor lee. */
async function clean(file: File) {
  const image = await createImageBitmap(file);
  const scale = Math.min(2000 / Math.max(image.width, image.height), Math.max(1, 1000 / image.width));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = pixels;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
    sum += data[i];
  }
  if (sum / (data.length / 4) < 110) for (let i = 0; i < data.length; i++) if (i % 4 !== 3) data[i] = 255 - data[i];
  context.putImageData(pixels, 0, 0);
  return canvas;
}

const LIMIT = 45_000;

/** Lee los datos de una captura. Si no se puede, devuelve null y se escriben a mano. */
export async function readReceipt(file: File, today: string): Promise<ReceiptData | null> {
  if (!file.type.startsWith("image/")) return null;
  try {
    const work = (async () => {
      const [reader, canvas] = await Promise.all([preloadReader(), clean(file)]);
      return parseReceipt((await reader.recognize(canvas)).data.text, today);
    })();
    return await Promise.race([work, new Promise<null>((resolve) => setTimeout(() => resolve(null), LIMIT))]);
  } catch (error) {
    console.warn("No se pudo leer el comprobante", error);
    return null;
  }
}
