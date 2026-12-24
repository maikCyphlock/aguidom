export type Rate = { day: string; rate: number };

const MAX_AGE = 10 * 864e5;

/** La misma regla que rate_on en la base: la última publicada hasta ese día. `rates` viene de la más nueva a la más vieja. */
export function rateOn<T extends Rate>(rates: T[], day: string): T | undefined {
  const found = rates.find((r) => r.day <= day);
  return found && Date.parse(day) - Date.parse(found.day) <= MAX_AGE ? found : undefined;
}

/** Convierte entre dólares y bolívares; undefined si falta la tasa. */
export function convert(amount: number, from: string, to: string, rate?: number) {
  if (from === to) return amount;
  if (!rate) return undefined;
  return Math.round((from === "VES" ? amount / rate : amount * rate) * 100) / 100;
}

/** Pide al servidor las tasas nuevas. Devuelve si llegó alguna. */
export async function syncRates() {
  try {
    const response = await fetch("/api/tasa", { method: "POST" });
    return response.ok && (await response.json()).saved > 0;
  } catch {
    return false;
  }
}
