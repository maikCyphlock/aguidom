"use client";

import { type FormEvent, useEffect, useState } from "react";
import { athleteStandings, clubStandings, pointsTable, score, type Copa, type Sex } from "./score";
import { Bolt, day, Shell, WHATSAPP } from "./Shell";
import { useCopa } from "./useCopa";

export default function Home() {
  const state = useCopa();
  return <Shell state={state}>{state.copa && <Content copa={state.copa} demo={state.demo} />}</Shell>;
}

/** Cuenta atrás hasta las 8 de la mañana, hora de Venezuela, del día de la fecha. */
function Countdown({ iso, name }: { iso: string; name: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.floor((Date.parse(`${iso}T08:00:00-04:00`) - now) / 1000));
  if (!left) return null;
  const parts: [number, string][] = [[Math.floor(left / 86400), "días"], [Math.floor(left / 3600) % 24, "horas"], [Math.floor(left / 60) % 60, "min"], [left % 60, "seg"]];
  return (
    <div className="ct-count" role="timer" aria-label={`Faltan ${parts[0][0]} días para ${name}`}>
      {parts.map(([n, label]) => <div key={label}><strong>{String(n).padStart(2, "0")}</strong><span>{label}</span></div>)}
    </div>
  );
}

function Content({ copa, demo }: { copa: Copa; demo: boolean }) {
  const scored = score(copa);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
  const next = copa.rounds.find((r) => r.day && r.day >= today);
  const table = pointsTable(copa.config.points);
  const clubs = clubStandings(copa, scored).slice(0, 5);
  const leaders = copa.categories.flatMap((c) => (["F", "M"] as Sex[]).flatMap((sex) => {
    const top = athleteStandings(copa, scored, c.id, sex).find((s) => s.item.name);
    return top ? [{ category: c.name, sex, ...top }] : [];
  }));

  return (
    <>
      <section className="ct-hero">
        <div className="ct-sky" aria-hidden="true"><Bolt className="ct-strike ct-strike--a" /><Bolt className="ct-strike ct-strike--b" /></div>
        <p className="ct-kicker">Temporada {copa.config.year} · Portuguesa</p>
        <h1><span>Copa</span><em>Trueno</em></h1>
        <p className="ct-lead">Tres fechas de atletismo para correr, saltar y lanzar. Ranking, récords y una gran final.</p>
        <div className="ct-actions">
          <a className="ct-btn" href="#unete">Inscribe tu club</a>
          <a className="ct-btn ct-btn--ghost" href={demo ? "/copa/ranking?demo" : "/copa/ranking"}>Ver el ranking</a>
        </div>
        {next?.day && <><p className="ct-next">{next.name}: {day(next.day)}</p><Countdown iso={next.day} name={next.name} /></>}
        <div className="ct-track" aria-hidden="true" />
      </section>

      <section className="ct-section" id="fechas">
        <h2>Tres fechas, <em>una temporada</em></h2>
        <ol className="ct-rounds">
          {copa.rounds.map((round, i) => (
            <li key={round.id}>
              <span className="ct-rounds__n">{i + 1}</span>
              <h3>{round.name}</h3>
              <p>{round.day ? day(round.day) : "Fecha por anunciar"}</p>
              <p className="ct-muted">{round.venue || "Sede por confirmar"}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="ct-section">
        <h2>Encuentra <em>tu categoría</em></h2>
        <ul className="ct-cats">
          {copa.categories.map((c) => (
            <li key={c.id}><strong>{c.name}</strong><span>{c.max_age >= 99 ? `${c.min_age} años o más` : `${c.min_age} a ${c.max_age} años`}</span></li>
          ))}
        </ul>
        <ul className="ct-events">{copa.events.map((e) => <li key={e.id}><Bolt />{e.name}</li>)}</ul>
      </section>

      <section className="ct-section ct-section--lima">
        <h2>Cómo se suman <em>puntos</em></h2>
        <div className="ct-points">
          {table.slice(0, 3).map((p, i) => <div key={i}><strong>{p}</strong><span>{i + 1}.º lugar</span></div>)}
          <div><strong>+{copa.config.improvement_points}</strong><span>si mejoras tu marca</span></div>
        </div>
        <p>Del 4.º en adelante también suman. Aquí se premia ganar y también crecer.</p>
      </section>

      {leaders.length > 0 && (
        <section className="ct-section">
          <h2>Van <em>adelante</em></h2>
          <ul className="ct-leaders">
            {leaders.map((l) => (
              <li key={`${l.category}${l.sex}`}>
                <a href={`/copa/atleta${demo ? "?demo" : ""}#${l.item.id}`}>
                  <span className="ct-muted">{l.category} {l.sex === "F" ? "femenino" : "masculino"}</span>
                  <strong>{l.item.name}</strong>
                  <span className="ct-pts">{l.points} pts</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {clubs.length > 0 && (
        <section className="ct-section">
          <h2>Tabla de <em>clubes</em></h2>
          <ol className="ct-table">
            {clubs.map((c) => (
              <li key={c.item.id}><span className="ct-place">{c.place}</span><span className="ct-dot" style={{ background: c.item.color }} /><span>{c.item.name}</span><strong>{c.points}</strong></li>
            ))}
          </ol>
        </section>
      )}

      <section className="ct-section">
        <h2>Marcas que <em>empujan</em></h2>
        <div className="ct-tiers">
          <article><h3>Patrocina la temporada</h3><p>Tu nombre junto a la copa, pancarta y mención en las tres fechas.</p></article>
          <article><h3>Patrocina una fecha</h3><p>Pancarta y mención el día de la competencia.</p></article>
          <article><h3>Beca un atleta</h3><p>Tu logo en el uniforme de un niño todo el año, con permiso de sus padres.</p></article>
        </div>
        {copa.sponsors.length > 0 && <ul className="ct-sponsors">{copa.sponsors.map((s) => <li key={s.name} data-tier={s.tier}>{s.name}</li>)}</ul>}
      </section>

      <Join />
    </>
  );
}

function Join() {
  const [kind, setKind] = useState<"club" | "sponsor">("club");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const club = kind === "club";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    const response = await fetch("/api/copa", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ p_kind: kind, p_name: data.name, p_contact: data.contact, p_phone: data.phone, p_message: data.message, web: data.web }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null);
    setBusy(false);
    if (response?.ok) return setSent(true);
    setError(body?.error?.message ?? "No pudimos enviar. Escríbenos por WhatsApp.");
  }

  const hello = encodeURIComponent(club ? "Hola, queremos inscribir nuestro club en la Copa Trueno." : "Hola, quiero patrocinar la Copa Trueno.");
  return (
    <section className="ct-section ct-join" id="unete">
      <h2>Súmate a la <em>copa</em></h2>
      <div className="ct-switch" role="group" aria-label="Quién eres">
        <button type="button" aria-pressed={club} onClick={() => { setKind("club"); setSent(false); }}>Soy un club</button>
        <button type="button" aria-pressed={!club} onClick={() => { setKind("sponsor"); setSent(false); }}>Quiero patrocinar</button>
      </div>
      {sent ? (
        <p className="ct-sent" role="status"><Bolt />Listo. Te escribimos pronto.</p>
      ) : (
        <form onSubmit={submit}>
          <label>{club ? "Nombre del club" : "Nombre del negocio"}<input name="name" required maxLength={80} /></label>
          <label>Tu nombre<input name="contact" required maxLength={80} autoComplete="name" /></label>
          <label>Tu WhatsApp<input name="phone" required maxLength={30} type="tel" inputMode="tel" autoComplete="tel" /></label>
          <label>{club ? "¿Cuántos atletas tienes? (opcional)" : "Cuéntanos (opcional)"}<input name="message" maxLength={300} /></label>
          <input className="ct-trap" name="web" tabIndex={-1} autoComplete="off" aria-hidden="true" />
          {error && <p role="alert" className="ct-error">{error}</p>}
          <button className="ct-btn" disabled={busy}>{busy ? "Enviando…" : "Enviar"}</button>
        </form>
      )}
      <a className="ct-wa" href={WHATSAPP + hello} target="_blank" rel="noopener noreferrer">O escríbenos por WhatsApp</a>
    </section>
  );
}
