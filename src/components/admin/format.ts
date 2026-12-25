export function money(amount: number, currency: string) {
  const n = Number(amount).toLocaleString("es-VE", { minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 });
  if (currency === "USD") return `$${n}`;
  return currency === "VES" ? `Bs. ${n}` : `${n} ${currency}`;
}

/** Fechas AAAA-MM-DD sin hora: se leen en UTC para que no se corran un día. */
export const shortDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("es-VE", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });

/** Día con su nombre, para acordar una cita: "sábado, 2 de enero". */
export const weekDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("es-VE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5);

/** Fecha contada en días: "Hoy", "En 5 días", "Hace 3 días". */
export function fromToday(iso: string, today: string) {
  const days = daysBetween(today, iso.slice(0, 10));
  if (days === 0) return "Hoy";
  if (days === 1) return "Mañana";
  if (days === -1) return "Ayer";
  return days > 0 ? `En ${days} días` : `Hace ${-days} días`;
}

/** Acepta "15,50", "15.50", "5.400" y "5.400,50". Devuelve NaN si no es un número. */
export const parseAmount = (text: string) => {
  // Un punto seguido de tres cifras separa miles, como se escribe en Venezuela.
  const clean = text.trim().replace(/^\d{1,3}(\.\d{3})+(?=,|$)/, (n) => n.replace(/\./g, "")).replace(",", ".");
  return clean === "" ? NaN : Number(clean);
};

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const matches = (query: string, ...fields: string[]) =>
  plain(fields.join(" ")).includes(plain(query.trim()));
