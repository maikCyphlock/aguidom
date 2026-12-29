"use client";

import { useEffect, useState } from "react";
import { athleteStandings, clubStandings, score, type Sex } from "./score";
import { Logo } from "./Shell";
import { useCopa } from "./useCopa";

/** Para una pantalla en el estadio: pasa sola por cada categoría y se actualiza. */
export default function Live() {
  const { copa, demo, failed } = useCopa(20_000);
  const [step, setStep] = useState(0);
  useEffect(() => { const t = setInterval(() => setStep((s) => s + 1), 8000); return () => clearInterval(t); }, []);
  if (!copa) return <p className="ct-loading" role="status">{failed ? "Sin conexión" : "Cargando…"}</p>;

  const scored = score(copa);
  const color = new Map(copa.clubs.map((c) => [c.id, c.color]));
  const slides = [
    { title: "Clubes", rows: clubStandings(copa, scored).map((c) => ({ key: c.item.id, name: c.item.name, color: c.item.color, place: c.place, points: c.points })) },
    ...copa.categories.flatMap((cat) => (["F", "M"] as Sex[]).map((sex) => ({
      title: `${cat.name} · ${sex === "F" ? "Niñas" : "Niños"}`,
      rows: athleteStandings(copa, scored, cat.id, sex).map((s) => ({ key: s.item.id, name: s.item.name ?? "Atleta reservado", color: color.get(s.item.club_id), place: s.place, points: s.points })),
    }))),
  ].filter((s) => s.rows.length);
  const slide = slides[step % (slides.length || 1)];

  return (
    <main className="ct-live">
      <header><Logo /><p>{demo ? "Datos de ejemplo" : "En vivo"}</p></header>
      {slide ? (
        <section key={slide.title}>
          <h1>{slide.title}</h1>
          <ol className="ct-table">
            {slide.rows.slice(0, 8).map((r, i) => (
              <li key={r.key} style={{ animationDelay: `${i * 80}ms` }}>
                <span className="ct-place" data-place={r.place}>{r.place}</span><span className="ct-dot" style={{ background: r.color }} /><span>{r.name}</span><strong>{r.points}</strong>
              </li>
            ))}
          </ol>
        </section>
      ) : <p className="ct-empty">Esperando las primeras marcas…</p>}
    </main>
  );
}
