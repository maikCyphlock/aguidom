import {
  MAP_LINK,
  MONTHLY_FEE,
  PRACTICE_SCHEDULE,
  SESSIONS,
  STATS,
  TRAINING_DAYS,
  WHATSAPP_URL,
} from "@/consts/club";
import { formatTime, getNextPractice } from "@/lib/next-practice";
import { CintaMeta, CurvaPista, Destellos, Velocidad } from "@/components/decorativos/Decoraciones";
import { Animation } from "./Animation";
import { NextPracticeTitle, SeeYouTitle } from "./NextPractice";

const card =
  "flex min-h-[340px] flex-col justify-between gap-7 rounded-[30px] bg-[#171a13] p-7";
const cardTitle =
  "text-[1.75rem] font-bold leading-tight tracking-[-0.02em] [font-stretch:112%]";
const display =
  "text-balance font-[750] leading-[1.02] tracking-[-0.035em] [font-stretch:118%]";

// Un color por sesión, en el mismo orden que SESSIONS.
const sessionColors = ["bg-lima", "bg-[#f4f6ef]"];
const sessionNames = ["Fondo", "Velocidad"];

const activeDays = new Intl.ListFormat("es").format(
  TRAINING_DAYS.filter((day) => day.active).map((day) => day.name.toLowerCase()),
);
const medalists = STATS.find((stat) => stat.label === "Medallistas nacionales");

function WhatsAppButton() {
  return (
    <a
      href={WHATSAPP_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-full bg-lima px-9 py-5 text-xl font-bold text-tinta transition-transform duration-200 active:scale-[0.97] motion-reduce:transition-none"
    >
      Escribir por WhatsApp
    </a>
  );
}

function Week() {
  return (
    <div className={`${card} lg:col-span-2`}>
      <h2 className={`${cardTitle} first-letter:uppercase`}>{activeDays}</h2>
      <div aria-hidden className="grid grid-cols-7 gap-1.5 md:gap-3">
        {TRAINING_DAYS.map((day) => (
          <div key={day.name} className="flex flex-col gap-1.5 text-center">
            {SESSIONS.map((session, i) => (
              <span
                key={session.time}
                className={`h-14 rounded-xl ${day.active ? sessionColors[i] : "bg-[#262b20]"}`}
              />
            ))}
            <span className={`font-semibold ${day.active ? "" : "text-[#98a088]"}`}>
              {day.label}
            </span>
          </div>
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-7 gap-y-2 text-[#c3c9b7]">
        {SESSIONS.map((session, i) => (
          <li key={session.time} className="flex items-center gap-2.5">
            <span aria-hidden className={`h-3.5 w-3.5 rounded ${sessionColors[i]}`} />
            {formatTime(session.time)} {sessionNames[i]}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Fee() {
  return (
    <div id="precios" className={`${card} scroll-mt-24 !bg-lima text-tinta`}>
      <h2 className={cardTitle}>Una sola cuota al mes</h2>
      <p className="text-[7rem] font-extrabold leading-[0.9] tracking-[-0.06em] [font-stretch:122%]">
        {MONTHLY_FEE}
      </p>
      <p className="font-medium">
        Sin matrícula. Sin permanencia mínima. Con chequeo de fisioterapeuta.
      </p>
    </div>
  );
}

function Track() {
  return (
    <div className={card}>
      <h2 className={cardTitle}>Estadio José Antonio Páez</h2>
      <svg aria-hidden viewBox="0 0 320 160" fill="none" className="h-auto w-full">
        {[4, 16, 28, 40].map((inset) => (
          <rect
            key={inset}
            x={inset}
            y={inset}
            width={320 - inset * 2}
            height={160 - inset * 2}
            rx={80 - inset}
            stroke="#4a5140"
            strokeWidth="3"
          />
        ))}
        <path
          d="M92 138H228A58 58 0 0 0 286 80"
          className="stroke-lima"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <circle cx="286" cy="80" r="10" fill="#f4f6ef" />
      </svg>
      <a
        href={MAP_LINK}
        target="_blank"
        rel="noopener noreferrer"
        className="py-1.5 font-semibold underline underline-offset-4"
      >
        Ver cómo llegar
      </a>
    </div>
  );
}

export function Landing() {
  const initial = getNextPractice(new Date(), PRACTICE_SCHEDULE);

  return (
    <div className="overflow-hidden bg-[#050604] font-archivo text-lg leading-normal text-[#f4f6ef]">
      <section id="inicio" className="relative flex flex-col items-center">
        <CurvaPista
          esquina="arriba-izquierda"
          velocidad={0.5}
          className="absolute left-0 top-0 hidden opacity-40 lg:block"
        />
        <CurvaPista
          esquina="arriba-derecha"
          velocidad={0.5}
          className="absolute right-0 top-0 hidden opacity-40 lg:block"
        />
        <div className="relative z-10 flex flex-col items-center gap-5 px-5 pt-10 text-center md:pt-16">
          <h1 className={`${display} max-w-[13em] text-[clamp(2.375rem,6.2vw,5.75rem)]`}>
            <NextPracticeTitle initial={initial} />
          </h1>
          <p className="max-w-[34em] text-balance text-[#c3c9b7] md:text-xl">
            Atletismo de pista en Acarigua y Araure. Niños, jóvenes y adultos.
          </p>
          <WhatsAppButton />
        </div>
        <img
          src="/landing/noche.webp"
          alt="Dos niñas y un niño del club en posición de salida"
          width={1700}
          height={1945}
          fetchPriority="high"
          className="landing-hero-photo h-auto w-[min(980px,114vw)] max-w-none"
        />
      </section>

      <section
        id="entrenamiento"
        aria-label="Horario, precio y sede"
        className="relative z-10 scroll-mt-24 px-4 md:px-10"
      >
        <div className="mx-auto grid max-w-[1240px] gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Week />
          <Fee />
          <Track />
          <img
            src="/landing/medalla.webp"
            alt="Niño del club sonríe y muestra su medalla"
            loading="lazy"
            className="h-[440px] w-full rounded-[30px] object-cover object-[50%_42%] lg:col-span-2"
          />
          <div className="flex h-[440px] flex-col overflow-hidden rounded-[30px] bg-[#171a13] lg:col-span-2">
            <img
              src="/landing/equipo.webp"
              alt="Atletas del club, niños y jóvenes, en las gradas con sus dorsales"
              loading="lazy"
              className="min-h-0 w-full flex-1 object-cover object-[50%_34%]"
            />
            {medalists && (
              <p className="relative flex items-center gap-4 px-7 py-5">
                <Destellos velocidad={0.7} className="absolute right-3 top-0" />
                <strong className="text-5xl font-extrabold leading-none tracking-[-0.05em] [font-stretch:120%]">
                  {medalists.value}
                  {medalists.suffix}
                </strong>
                <span className="lowercase">{medalists.label}</span>
              </p>
            )}
          </div>
        </div>
      </section>

      <CintaMeta
        texto="NIÑOS · JÓVENES · ADULTOS"
        fondo="#9ecc30"
        color="#12160d"
        velocidad={0.7}
        className="mt-20 md:mt-32"
      />

      <div className="mx-auto max-w-[1320px] px-4 pt-20 md:px-10 md:pt-32">
        <Animation />
      </div>

      <section
        id="historia"
        className="mx-auto grid max-w-[1320px] scroll-mt-24 items-center gap-10 px-5 pt-20 md:px-10 md:pt-36 lg:grid-cols-2 lg:gap-16"
      >
        <img
          src="/landing/entrenador.webp"
          alt="El profesor Douglas Aguilar, con la camisa del Club Aguidom, habla por micrófono en el estadio"
          loading="lazy"
          className="h-[clamp(380px,42vw,580px)] w-full rounded-[30px] object-cover object-[50%_20%]"
        />
        <div id="atletas" className="flex scroll-mt-24 flex-col gap-6">
          <h2 className={`${display} text-[clamp(2rem,3.6vw,3.375rem)]`}>
            El mismo entrenador desde 1999
          </h2>
          <p className="max-w-[30em] text-xl text-[#c3c9b7]">
            El profesor Douglas Aguilar fundó el club y sigue en la pista. En el
            club entrenan Isabella Cuello, top 10 de la selección en 100 metros,
            y Adriana Zabaleta, campeona máster en la Maratón CAF.
          </p>
          <a href="/fama" className="self-start py-1.5 font-semibold underline underline-offset-4">
            Conoce a los atletas
          </a>
        </div>
      </section>

      <section className="flex flex-col items-center gap-8 pt-24 text-center md:pt-40">
        <h2 className={`${display} px-5 text-[clamp(2.375rem,6vw,5.5rem)]`}>
          <SeeYouTitle initial={initial} />
        </h2>
        <div className="relative">
          <Velocidad className="absolute right-full top-1/2 mr-2 -translate-y-1/2 max-md:hidden" />
          <WhatsAppButton />
          <Velocidad className="absolute left-full top-1/2 ml-2 -translate-y-1/2 -scale-x-100 max-md:hidden" />
        </div>
        <img
          src="/landing/salida.webp"
          alt="Atleta del Club Aguidom agachada en la línea de salida, con la cabeza baja"
          loading="lazy"
          className="landing-closing-photo h-[clamp(420px,61vw,980px)] w-full object-cover"
        />
      </section>
    </div>
  );
}
