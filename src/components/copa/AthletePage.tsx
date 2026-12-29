"use client";

import { useEffect, useState } from "react";
import { athleteStandings, formatMark, records, score, type Copa } from "./score";
import { Bolt, Logo, Shell } from "./Shell";
import { useCopa } from "./useCopa";

export default function AthletePage() {
  const state = useCopa();
  return <Shell state={state}>{state.copa && <Content copa={state.copa} />}</Shell>;
}

function Content({ copa }: { copa: Copa }) {
  const [id, setId] = useState("");
  const [shared, setShared] = useState("");
  useEffect(() => {
    const read = () => setId(location.hash.slice(1));
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  const athlete = copa.athletes.find((a) => a.id === id && a.name);
  if (!athlete) return <section className="ct-section ct-page"><h1>Ficha no <em>disponible</em></h1><p><a href="/copa/ranking">Ir al ranking</a></p></section>;

  const scored = score(copa);
  const category = copa.categories.find((c) => c.id === athlete.category_id);
  const standing = category && athleteStandings(copa, scored, category.id, athlete.sex).find((s) => s.item.id === athlete.id);
  const club = copa.clubs.find((c) => c.id === athlete.club_id);
  const mine = scored.filter((s) => s.athlete_id === athlete.id);
  const held = category ? records(copa, category.id, athlete.sex).filter((r) => r.athlete.id === athlete.id) : [];
  const rounds = [...copa.rounds].sort((a, b) => a.position - b.position);

  async function share() {
    const data = { title: `${athlete!.name} en la Copa Trueno`, url: location.href };
    if (navigator.share) return navigator.share(data).catch(() => {});
    await navigator.clipboard.writeText(data.url).then(() => setShared("Enlace copiado"), () => setShared("Copia la dirección de arriba"));
  }

  return (
    <section className="ct-section ct-page">
      <div className="ct-card" style={{ "--club": club?.color } as React.CSSProperties}>
        <Logo />
        <Bolt className="ct-card__bolt" />
        <p className="ct-muted">{category?.name} · {club?.name}</p>
        <h1>{athlete.name}</h1>
        {standing && (
          <div className="ct-stats">
            <div><strong>{standing.place}.º</strong><span>en su categoría</span></div>
            <div><strong>{standing.points}</strong><span>puntos</span></div>
            <div><strong>{standing.golds}</strong><span>primeros lugares</span></div>
          </div>
        )}
        {held.map((r) => <p key={r.event.id} className="ct-record">Récord de la copa en {r.event.name}: {formatMark(r.event.kind, r.result.value)}</p>)}
      </div>
      <div className="ct-actions">
        <button className="ct-btn" onClick={() => void share()}>Compartir</button>
        <button className="ct-btn ct-btn--ghost" onClick={() => print()}>Imprimir diploma</button>
      </div>
      <p role="status" className="ct-muted">{shared}</p>

      {[...copa.events].sort((a, b) => a.position - b.position).map((event) => {
        const marks = rounds.flatMap((r) => {
          const s = mine.find((m) => m.event_id === event.id && m.round_id === r.id);
          return s ? [{ round: r, ...s }] : [];
        });
        if (!marks.length) return null;
        const values = marks.map((m) => m.value);
        const [min, max] = [Math.min(...values), Math.max(...values)];
        // Barra más larga = mejor marca, también en las pruebas de tiempo.
        const width = (v: number) => (event.kind === "time" ? min / v : v / max) * 100;
        return (
          <div key={event.id} className="ct-progress">
            <h2>{event.name}</h2>
            {marks.map((m) => (
              <div key={m.round.id} className="ct-progress__row">
                <span>{m.round.name}</span>
                <span className="ct-progress__bar"><i style={{ width: `${width(m.value)}%` }} /></span>
                <strong>{formatMark(event.kind, m.value)}</strong>
                <small>{m.place}.º · {m.points} pts{m.improved ? " · mejoró" : ""}</small>
              </div>
            ))}
          </div>
        );
      })}
    </section>
  );
}
