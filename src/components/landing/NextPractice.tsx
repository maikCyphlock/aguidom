"use client";

import { useEffect, useState } from "react";
import { PRACTICE_SCHEDULE, VACATION_RETURN } from "@/consts/club";
import { getNextPractice, type NextPractice } from "@/lib/next-practice";

/**
 * `initial` viene del servidor y puede tener unos minutos;
 * al montar se recalcula y luego se revisa cada minuto.
 */
function useNextPractice(initial: NextPractice | null) {
  const [next, setNext] = useState(initial);

  useEffect(() => {
    const update = () => setNext(getNextPractice(new Date(), PRACTICE_SCHEDULE));
    update();
    const timer = setInterval(update, 60_000);
    return () => clearInterval(timer);
  }, []);

  return next;
}

export function NextPracticeTitle({ initial }: { initial: NextPractice | null }) {
  const next = useNextPractice(initial);
  if (VACATION_RETURN) {
    return (
      <>
        Volvemos a la pista <span className="text-lima">{VACATION_RETURN}</span>
      </>
    );
  }
  if (!next) return <>Atletismo de pista en Acarigua</>;
  return (
    <>
      La próxima práctica es{" "}
      <span className="text-lima">
        {next.day} a las <span className="whitespace-nowrap">{next.time}</span>
      </span>
    </>
  );
}

export function SeeYouTitle({ initial }: { initial: NextPractice | null }) {
  const next = useNextPractice(initial);
  return <>Nos vemos {VACATION_RETURN ?? next?.day ?? "en la pista"}</>;
}
