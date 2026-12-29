"use client";

import { useState } from "react";
import { athleteStandings, clubStandings, formatMark, records, score, type Copa, type Sex } from "./score";
import { Shell } from "./Shell";
import { useCopa } from "./useCopa";

export default function Ranking() {
  const state = useCopa();
  return <Shell state={state}>{state.copa && <Content copa={state.copa} demo={state.demo} />}</Shell>;
}

function Content({ copa, demo }: { copa: Copa; demo: boolean }) {
  const [view, setView] = useState<"atletas" | "clubes" | "records">("atletas");
  const [category, setCategory] = useState(copa.categories[0]?.id ?? "");
  const [sex, setSex] = useState<Sex>("F");
  const [search, setSearch] = useState("");
  const scored = score(copa);
  const q = demo ? "?demo" : "";
  const club = new Map(copa.clubs.map((c) => [c.id, c]));
  const find = search.trim().toLocaleLowerCase("es");
  const rows = athleteStandings(copa, scored, category, sex).filter((r) => !find || r.item.name?.toLocaleLowerCase("es").includes(find));
  const clubs = clubStandings(copa, scored);
  const best = records(copa, category, sex);
  const empty = <p className="ct-empty">Todavía no hay marcas. Aparecen aquí después de la primera fecha.</p>;

  return (
    <section className="ct-section ct-page">
      <h1>Ranking <em>{copa.config.year}</em></h1>
      <div className="ct-switch" role="group" aria-label="Qué ver">
        {([["atletas", "Atletas"], ["clubes", "Clubes"], ["records", "Récords"]] as const).map(([key, label]) => (
          <button key={key} aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>
        ))}
      </div>
      {view !== "clubes" && (
        <>
          <div className="ct-chips" role="group" aria-label="Categoría">
            {copa.categories.map((c) => <button key={c.id} aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>{c.name}</button>)}
          </div>
          <div className="ct-chips" role="group" aria-label="Rama">
            <button aria-pressed={sex === "F"} onClick={() => setSex("F")}>Niñas</button>
            <button aria-pressed={sex === "M"} onClick={() => setSex("M")}>Niños</button>
          </div>
        </>
      )}
      {view === "atletas" && (
        <>
          <input className="ct-search" type="search" placeholder="Busca un nombre" aria-label="Buscar atleta" value={search} onChange={(e) => setSearch(e.target.value)} />
          {rows.length === 0 ? empty : (
            <ol className="ct-table">
              {rows.map((r) => {
                const inner = (
                  <>
                    <span className="ct-place" data-place={r.place}>{r.place}</span>
                    <span className="ct-dot" style={{ background: club.get(r.item.club_id)?.color }} />
                    <span>{r.item.name ?? "Atleta reservado"}<small>{club.get(r.item.club_id)?.name}</small></span>
                    <strong>{r.points}</strong>
                  </>
                );
                return <li key={r.item.id}>{r.item.name ? <a href={`/copa/atleta${q}#${r.item.id}`}>{inner}</a> : inner}</li>;
              })}
            </ol>
          )}
        </>
      )}
      {view === "clubes" && (clubs.length === 0 ? empty : (
        <ol className="ct-table">
          {clubs.map((c) => <li key={c.item.id}><span className="ct-place" data-place={c.place}>{c.place}</span><span className="ct-dot" style={{ background: c.item.color }} /><span>{c.item.name}<small>{c.golds} primeros lugares</small></span><strong>{c.points}</strong></li>)}
        </ol>
      ))}
      {view === "records" && (best.length === 0 ? empty : (
        <ul className="ct-records">
          {best.map((r) => (
            <li key={r.event.id}>
              <span className="ct-muted">{r.event.name}</span>
              <strong>{formatMark(r.event.kind, r.result.value)}</strong>
              <a href={`/copa/atleta${q}#${r.athlete.id}`}>{r.athlete.name}</a>
              <small>{copa.rounds.find((x) => x.id === r.result.round_id)?.name}</small>
            </li>
          ))}
        </ul>
      ))}
    </section>
  );
}
