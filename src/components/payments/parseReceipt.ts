export type ReceiptData = { amount?: number; currency?: "VES" | "USD"; reference?: string; date?: string; /** Pagado en USDT o USDC: el monto va en dólares, 1 a 1. */ usdt?: true };

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** "5.400,50", "5,400.50" y "5400,50": el último separador con dos cifras detrás marca los decimales. */
function toNumber(text: string) {
  const parts = text.match(/^([\d.,\s]*\d)[.,](\d{2})$/);
  const whole = (parts ? parts[1] : text).replace(/\D/g, "");
  return Number(`${whole}.${parts?.[2] ?? "0"}`);
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function findDate(text: string, today: string) {
  const found: string[] = [];
  const add = (y: string, m: number, d: string) => {
    const iso = `${y.length === 2 ? `20${y}` : y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`;
    const real = new Date(`${iso}T00:00:00Z`);
    // Fuera quedan fechas imposibles, futuras o de hace más de un año.
    if (!Number.isNaN(real.getTime()) && real.toISOString().startsWith(iso) && iso <= today
      && Date.parse(today) - real.getTime() < 366 * 864e5) found.push(iso);
  };
  for (const [, y, m, d] of Array.from(text.matchAll(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g))) add(y, Number(m), d);
  for (const [, d, m, y] of Array.from(text.matchAll(/\b(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(20\d{2}|\d{2})\b/g))) add(y, Number(m), d);
  for (const [, d, m, y] of Array.from(text.matchAll(/\b(\d{1,2})\s*(?:de\s+|[-/]\s*)?([a-z]{3})[a-z]*\.?,?\s*(?:de[l]?\s+|[-/]\s*)?(20\d{2})\b/g))) {
    const month = MONTHS.indexOf(m === "set" ? "sep" : m);
    if (month >= 0) add(y, month + 1, d);
  }
  return found[0];
}

const AMOUNT = String.raw`\d{1,3}(?:[.,\s]\d{3})+(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?`;

function findAmount(lines: string[]) {
  const candidates: { value: number; score: number; currency?: "VES" | "USD" }[] = [];
  lines.forEach((line, i) => {
    const before = lines[i - 1] ?? "";
    // La comisión no es lo que se pagó, y ni el saldo ni la tasa tampoco.
    const other = /comision|saldo|tasa|iva\b|igtf/;
    if (other.test(line) || (other.test(before) && !/\d/.test(before) && !/monto|total/.test(line))) return;
    for (const match of Array.from(line.matchAll(new RegExp(`(bs\\.?\\s?[sd]?\\.?|ves|usd|\\$)?\\s*(?<![\\d/:.-])(${AMOUNT})(?![\\d/:-])\\s*(bs|ves|usd|\\$|bolivares|dolares)?`, "g")))) {
      const [, left, digits, right] = match;
      const value = toNumber(digits);
      const unit = left ?? right ?? "";
      const label = /monto|importe|total|pagaste|enviaste|pagado|transferid/.test(line) ? 3
        : /monto|importe|total|pagaste|enviaste/.test(before) && !/\d/.test(before) ? 3 : 0;
      const decimals = /[.,]\d{2}$/.test(digits);
      const score = label + (unit ? 3 : 0) + (decimals ? 2 : 0);
      if (value > 0 && score >= 3) candidates.push({ value, score, currency: /usd|\$|dolar/.test(unit) ? "USD" : unit ? "VES" : undefined });
    }
  });
  return candidates.sort((a, b) => b.score - a.score)[0];
}

/** "-15.00 USDT": las capturas de Binance traen signo y hasta ocho decimales, y el único separador es el decimal. */
function findUsdt(lines: string[]) {
  for (const line of lines) {
    if (/comision|\bfee\b|saldo|balance|tasa/.test(line)) continue;
    const digits = line.match(/(\d[\d.,]*)\s*usd[tc]\b/)?.[1];
    if (!digits) continue;
    const [, whole, decimals] = digits.match(/^(.*?)(?:[.,](\d*))?$/)!;
    const value = Math.round(Number(`${whole.replace(/\D/g, "")}.${decimals || 0}`) * 100) / 100;
    if (value > 0) return value;
  }
}

function findReference(lines: string[]) {
  const LABEL = /\bord(?:er|en)\s*(?:id|n)|\bid\s*(?:de\s+)?(?:la\s+|el\s+)?(?:orden|pedido|transaccion)|\btransaction\s*id|referencia|\bref\b\.?|(?:nro|numero|n[°ºo]|codigo)\.?\s*(?:de\s+)?(?:la\s+)?(?:operacion|transaccion|comprobante|confirmacion)|\boperacion\s*(?::|n|#|\d)|comprobante\s*(?:n|#|:|\d)/;
  // Los lectores confunden la O con el cero entre cifras.
  const digits = (text: string) => text.replace(/(?<=\d)o(?=\d|\b)/g, "0").match(/(?<![\d/:.,-])\d{4,20}(?![\d/:,-])/)?.[0];
  for (let i = 0; i < lines.length; i++) {
    const at = lines[i].search(LABEL);
    if (at < 0) continue;
    const found = digits(lines[i].slice(at));
    if (found) return found;
    // El valor puede ir en las líneas de abajo, antes de la próxima etiqueta.
    for (const next of lines.slice(i + 1, i + 3)) {
      if (/telefono|celular|cedula|cuenta|banco|monto|fecha|\brif\b/.test(next)) break;
      const below = digits(next);
      if (below) return below;
    }
  }
}

/** Saca los datos del texto de un comprobante. Lo que no encuentra queda sin definir, nunca inventado. */
export function parseReceipt(text: string, today: string): ReceiptData {
  const lines = plain(text).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const rest = { reference: findReference(lines), date: findDate(lines.join("\n"), today) };
  const inUsdt = findUsdt(lines);
  if (inUsdt) return { amount: inUsdt, currency: "USD", usdt: true, ...rest };
  const amount = findAmount(lines);
  return { amount: amount?.value, currency: amount?.currency, ...rest };
}
