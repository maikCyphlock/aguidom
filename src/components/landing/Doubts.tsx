import type { ReactNode } from "react";
import {
  FREE_TRIAL,
  INSTAGRAM,
  MAP_LINK,
  MIN_AGE,
  MONTHLY_FEE,
  PRACTICE_LENGTH,
  SESSIONS,
  TRAINING_DAYS,
  whatsappUrl,
} from "@/consts/club";
import { formatTime } from "@/lib/next-practice";

/**
 * Cuatro formas de decidir, dichas como la pregunta que haría cada persona:
 * ir al grano, conocer el ambiente, perder el miedo o revisar los detalles.
 * Cada respuesta abre WhatsApp con un primer mensaje distinto, así quien
 * contesta sabe por dónde empezar. No se guarda ni se rastrea nada.
 */

const days = new Intl.ListFormat("es").format(
  TRAINING_DAYS.filter((day) => day.active).map((day) => day.name.toLowerCase()),
);

const firstSteps = [
  "Nos escribes y nos cuentas su edad.",
  `Viene a practicar. ${FREE_TRIAL} y puedes quedarte a ver.`,
  "Si le gusta, se inscribe. No hay permanencia mínima.",
];

const details = [
  ["Entrenador", "Prof. Douglas Aguilar, fundador del club, en la pista desde 1999."],
  ...SESSIONS.map((session) => [formatTime(session.time), `${session.focus}. ${session.detail}`]),
  ["Días", `Los ${days}.`],
  ["Duración", `${PRACTICE_LENGTH} cada práctica.`],
  ["Edad", `Desde los ${MIN_AGE} años. También jóvenes y adultos.`],
  ["Cuota", `${MONTHLY_FEE} al mes. Sin matrícula. ${FREE_TRIAL}.`],
  ["Familia", "El representante puede quedarse a ver la práctica."],
  [
    "Incluye",
    "Entrenamiento en la pista, plan según edad y nivel, chequeo de fisioterapeuta y participación en competencias.",
  ],
  ["Lugar", "Estadio José Antonio Páez, Acarigua."],
];

const link = "self-start py-2.5 font-semibold underline underline-offset-4";

function Ask({ message, children }: { message: string; children: ReactNode }) {
  return (
    <a
      href={whatsappUrl(message)}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-full bg-lima px-7 py-4 text-center text-lg font-bold text-tinta transition-transform duration-200 active:scale-[0.97] motion-reduce:transition-none"
    >
      {children}
    </a>
  );
}

function Doubt({ question, children }: { question: string; children: ReactNode }) {
  return (
    <details name="dudas" className="group rounded-[26px] bg-[#171a13]">
      <summary className="flex min-h-[72px] cursor-pointer list-none items-center justify-between gap-4 rounded-[26px] px-6 py-4 text-xl font-bold leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-lima [&::-webkit-details-marker]:hidden">
        {question}
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-6 w-6 shrink-0 text-lima transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
        >
          <path d="M5 9l7 7 7-7" />
        </svg>
      </summary>
      <div className="flex flex-col gap-5 px-6 pb-6 pt-1 text-[#c3c9b7]">{children}</div>
    </details>
  );
}

export function Doubts() {
  return (
    <section
      id="dudas"
      aria-labelledby="dudas-titulo"
      className="relative z-10 mx-auto flex max-w-[760px] scroll-mt-24 flex-col gap-3 px-4 pb-16 md:pb-24"
    >
      <h2
        id="dudas-titulo"
        className="pb-4 text-center text-[clamp(1.75rem,3.6vw,2.75rem)] font-[750] leading-[1.05] tracking-[-0.03em] [font-stretch:118%]"
      >
        ¿Qué quieres saber primero?
      </h2>

      <Doubt question="Precio y horario">
        <p>
          <strong className="block text-6xl font-extrabold leading-none tracking-[-0.05em] text-[#f4f6ef] [font-stretch:120%]">
            {MONTHLY_FEE}
          </strong>
          <span className="mt-3 block">
            Al mes, sin matrícula. {FREE_TRIAL}. Entrenamos {days}. Elige tu hora:
          </span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {SESSIONS.map((session) => (
            <Ask
              key={session.time}
              message={`Hola, quiero inscribirme en la práctica de las ${formatTime(session.time)} ¿Qué necesito?`}
            >
              Quiero a las {formatTime(session.time)}
            </Ask>
          ))}
        </div>
      </Doubt>

      <Doubt question="Cómo es el ambiente">
        <img
          src="/landing/equipo.webp"
          alt="Atletas del club, niños y jóvenes, en las gradas con sus dorsales"
          loading="lazy"
          className="h-60 w-full rounded-2xl object-cover object-[50%_34%] md:h-80"
        />
        <p>Aquí entrenan niños, jóvenes y adultos, y también salen a competir. Ven a conocerlos.</p>
        <Ask message="Hola, me gustaría conocer el club. ¿Qué día puedo ir a ver una práctica?">
          Quiero ir a conocerlos
        </Ask>
        <a href={INSTAGRAM} target="_blank" rel="noopener noreferrer" className={link}>
          Ver fotos en Instagram
        </a>
      </Doubt>

      <Doubt question="Nunca ha entrenado">
        <p>No importa, puede empezar desde los {MIN_AGE} años. El plan se adapta a su edad y a su nivel. Se empieza así:</p>
        <ol className="flex flex-col gap-3 text-[#f4f6ef]">
          {firstSteps.map((step, i) => (
            <li key={step} className="flex items-center gap-4">
              <span
                aria-hidden
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#262b20] font-bold text-lima"
              >
                {i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
        <p>No tienes que decidir hoy. Pregunta lo que quieras, sin compromiso.</p>
        <Ask message="Hola, es para alguien que nunca ha entrenado. ¿Cómo sería su primera práctica?">
          Preguntar sin compromiso
        </Ask>
      </Doubt>

      <Doubt question="Quiero ver todos los detalles">
        <dl className="flex flex-col divide-y divide-[#2c3225]">
          {details.map(([term, text]) => (
            <div key={term} className="grid gap-x-5 gap-y-0.5 py-3 sm:grid-cols-[8rem_1fr]">
              <dt className="font-bold text-[#f4f6ef]">{term}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-x-6">
          <a href="/fama" className={link}>
            Ver los atletas y sus logros
          </a>
          <a href={MAP_LINK} target="_blank" rel="noopener noreferrer" className={link}>
            Ver el mapa
          </a>
        </div>
        <Ask message="Hola, ya leí los detalles en la web y tengo una pregunta: ">
          Preguntar otra cosa
        </Ask>
      </Doubt>
    </section>
  );
}
