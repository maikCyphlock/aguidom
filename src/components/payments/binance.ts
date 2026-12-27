import type { ReceiptData } from "./parseReceipt";

type Named = { id: string; name: string };

/** Los métodos se crean en Ajustes: el de Binance se reconoce por su nombre. */
export const isBinance = (method?: { name: string }) => /binance/i.test(method?.name ?? "");

/** 1 USDT se cobra como 1 dólar. */
export const usdt = (amount: number) => `${amount.toLocaleString("es-VE", { maximumFractionDigits: 2 })} USDT`;

/** Con qué se pagó, según la captura. Sin definir si hay más de una respuesta posible: entonces se pregunta. */
export function guessMethod(methods: Named[], read: ReceiptData) {
  const options = read.usdt ? methods.filter(isBinance) : read.currency === "VES" ? methods.filter((m) => !isBinance(m)) : [];
  return options.length === 1 ? options[0].id : undefined;
}

/** Pide al servidor revisar Binance. "failed" si no está conectado o no respondió. */
export async function syncBinance(): Promise<number | "failed"> {
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch("/api/binance", { method: "POST" });
      if (!response.ok) return "failed";
      const result = await response.json();
      if (!result.wait) return result.approved;
      // Otra persona acaba de consultar: el turno vuelve en 5 segundos.
      await new Promise((resolve) => setTimeout(resolve, 5500));
    }
    return 0;
  } catch {
    return "failed";
  }
}
