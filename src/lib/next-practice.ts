/** Venezuela no cambia de hora: siempre UTC-4. */
const VENEZUELA_OFFSET_MS = -4 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS_AHEAD = 21;

const DAY_NAMES = [
  "domingo",
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
];

const MONTH_NAMES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

export interface PracticeSchedule {
  /** Siete días, empezando por el lunes. */
  days: readonly { active: boolean }[];
  /** Horas de inicio en formato "HH:MM" de 24 horas. */
  times: readonly string[];
  /** Fechas sin práctica, en formato "AAAA-MM-DD". */
  suspended: readonly string[];
}

export interface NextPractice {
  /** "hoy", "mañana", "el lunes" o "el lunes 11 de enero". */
  day: string;
  /** "6:00 a.m." */
  time: string;
}

export function formatTime(time: string): string {
  const [hours, minutes] = time.split(":").map(Number);
  const suffix = hours < 12 ? "a.m." : "p.m.";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function describeDay(date: Date, daysAway: number): string {
  if (daysAway === 0) return "hoy";
  if (daysAway === 1) return "mañana";
  const name = `el ${DAY_NAMES[date.getUTCDay()]}`;
  // A una semana o más, "el lunes" solo se entendería como el más cercano.
  if (daysAway < 7) return name;
  return `${name} ${date.getUTCDate()} de ${MONTH_NAMES[date.getUTCMonth()]}`;
}

/** La primera práctica que aún no ha empezado, o null si no hay en tres semanas. */
export function getNextPractice(
  now: Date,
  { days, times, suspended }: PracticeSchedule,
): NextPractice | null {
  // Fecha desplazada: sus campos UTC son la hora local de Venezuela.
  const local = new Date(now.getTime() + VENEZUELA_OFFSET_MS);
  const currentTime = local.toISOString().slice(11, 16);

  for (let daysAway = 0; daysAway <= DAYS_AHEAD; daysAway++) {
    const date = new Date(local.getTime() + daysAway * DAY_MS);
    const mondayFirst = (date.getUTCDay() + 6) % 7;
    if (!days[mondayFirst]?.active) continue;
    if (suspended.includes(date.toISOString().slice(0, 10))) continue;

    const time = [...times]
      .sort()
      .find((start) => daysAway > 0 || start > currentTime);
    if (time) return { day: describeDay(date, daysAway), time: formatTime(time) };
  }
  return null;
}
