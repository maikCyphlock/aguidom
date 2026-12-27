import type { PSM, Worker } from "tesseract.js";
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

/**
 * Deja el texto en negro sobre blanco aunque la captura mezcle fondos: los
 * bancos suelen poner el monto en letra clara dentro de un recuadro de color.
 * El fondo de cada zona es su tono más repetido, y el texto es lo que se aparta de él.
 */
function flatten(image: ImageBitmap, target: number) {
  const scale = Math.min(target / image.width, 3600 / image.height);
  const canvas = document.createElement("canvas");
  const width = (canvas.width = Math.round(image.width * scale));
  const height = (canvas.height = Math.round(image.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height);
  const { data } = pixels;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11;

  const zone = Math.round(width / 20);
  for (let top = 0; top < height; top += zone) {
    for (let left = 0; left < width; left += zone) {
      // Se mira un poco más allá de la zona, para no tomar una letra grande por fondo.
      const tones = new Uint32Array(32);
      for (let y = Math.max(0, top - (zone >> 1)); y < Math.min(height, top + zone * 1.5); y++) {
        for (let x = Math.max(0, left - (zone >> 1)); x < Math.min(width, left + zone * 1.5); x++) tones[gray[y * width + x] >> 3]++;
      }
      const background = tones.indexOf(Math.max(...Array.from(tones))) * 8 + 4;
      const gain = 255 / Math.max(background, 255 - background);
      for (let y = top; y < Math.min(height, top + zone); y++) {
        for (let x = left; x < Math.min(width, left + zone); x++) {
          const at = y * width + x;
          data[at * 4] = data[at * 4 + 1] = data[at * 4 + 2] = 255 - Math.min(255, Math.abs(gray[at] - background) * gain);
        }
      }
    }
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

/** Cada dato vale si al menos dos lecturas coinciden. Si no, es mejor preguntarlo que dar una cifra equivocada. */
export function agree(reads: ReceiptData[]): ReceiptData {
  const vote = <K extends keyof ReceiptData>(key: K) =>
    reads.map((r) => r[key]).find((value, i, all) => value !== undefined && all.indexOf(value) !== i);
  return { amount: vote("amount"), currency: vote("currency"), reference: vote("reference"), date: vote("date"), usdt: vote("usdt") };
}

// A estos anchos se leyeron mejor las cifras grandes de los comprobantes. Cada
// tamaño falla en cifras distintas, y por eso se comparan.
const WIDTHS = [640, 720, 800];

const LIMIT = 45_000;

/** Lee los datos de una captura. Si no se puede, devuelve null y se escriben a mano. */
export async function readReceipt(file: File, today: string): Promise<ReceiptData | null> {
  if (!file.type.startsWith("image/")) return null;
  try {
    const work = (async () => {
      const [reader, image] = await Promise.all([preloadReader(), createImageBitmap(file)]);
      // Las filas de un comprobante van de lado a lado: se leen como un solo bloque.
      await reader.setParameters({ tessedit_pageseg_mode: "6" as PSM });
      const read = async (width: number) => parseReceipt((await reader.recognize(flatten(image, width))).data.text, today);
      const reads: ReceiptData[] = [];
      for (const width of WIDTHS) {
        reads.push(await read(width));
        const { amount, reference, date } = agree(reads);
        if (amount && reference && date) break;
      }
      // Leído como un solo bloque se pierde una cifra mucho más grande que el resto, como en Binance.
      if (!agree(reads).amount) {
        await reader.setParameters({ tessedit_pageseg_mode: "3" as PSM });
        for (const width of [640, 800]) reads.push(await read(width));
      }
      return agree(reads);
    })();
    return await Promise.race([work, new Promise<null>((resolve) => setTimeout(() => resolve(null), LIMIT))]);
  } catch (error) {
    console.warn("No se pudo leer el comprobante", error);
    return null;
  }
}
