/**
 * Datos reales del club, en un solo lugar.
 * Todo lo que la landing afirma sale de aquí.
 */

export const PHONE = "+58 422 525 9367";
/** Enlace de WhatsApp con el primer mensaje ya escrito. */
export const whatsappUrl = (message: string) =>
  `https://wa.me/584225259367?text=${encodeURIComponent(message)}`;
export const WHATSAPP_URL = whatsappUrl(
  "Hola, quiero información para inscribirme en el Club Aguidom.",
);

export const EMAIL = "team@aguidom.com";

export const ADDRESS = "Estadio José Antonio Páez, Acarigua, Portuguesa, Venezuela";
export const MAP_EMBED =
  "https://www.openstreetmap.org/export/embed.html?bbox=-69.21650648117067%2C9.568906952315094%2C-69.20754790306093%2C9.573646561807903&layer=mapnik";
export const MAP_LINK = "https://www.openstreetmap.org/?mlat=9.5714&mlon=-69.2120#map=17/9.5714/-69.2120";

export const INSTAGRAM = "https://www.instagram.com/agui_dom";

export const STATS = [
  { value: "25", suffix: "", label: "Años en la pista" },
  { value: "100", suffix: "+", label: "Atletas formados" },
  { value: "50", suffix: "+", label: "Medallistas nacionales" },
];

export const SESSIONS = [
  {
    time: "06:00",
    name: "Sesión mañana",
    focus: "Fondo y resistencia",
    detail: "Trabajo aeróbico, volumen y base de temporada.",
  },
  {
    time: "16:00",
    name: "Sesión tarde",
    focus: "Velocidad y fuerza",
    detail: "Técnica de carrera, salidas, series y trabajo de potencia.",
  },
];

// Lunes, martes y jueves.
export const TRAINING_DAYS = [
  { label: "L", name: "Lunes", active: true },
  { label: "M", name: "Martes", active: true },
  { label: "M", name: "Miércoles", active: false },
  { label: "J", name: "Jueves", active: true },
  { label: "V", name: "Viernes", active: false },
  { label: "S", name: "Sábado", active: false },
  { label: "D", name: "Domingo", active: false },
];

// Fechas sin práctica (feriados, vacaciones, lluvia), en formato "AAAA-MM-DD".
// La portada las salta al anunciar la próxima práctica.
export const SUSPENDED_DATES: string[] = [];

// Vacaciones sin día de regreso confirmado: la portada dice "Volvemos a la pista
// en enero" y no anuncia ninguna práctica. Con la fecha exacta, pon null aquí y
// los días sin práctica en SUSPENDED_DATES.
export const VACATION_RETURN: string | null = "en enero";

export const PRACTICE_SCHEDULE = {
  days: TRAINING_DAYS,
  times: SESSIONS.map((session) => session.time),
  suspended: SUSPENDED_DATES,
};

export const MONTHLY_FEE = "$15";

// Confirmado por el club el 26-dic-2026.
export const MIN_AGE = 5;
export const PRACTICE_LENGTH = "1 hora y 40 minutos";
export const FREE_TRIAL = "Los dos primeros días son gratis";
