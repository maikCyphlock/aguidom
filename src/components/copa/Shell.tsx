"use client";

import type { ReactNode } from "react";
import type { State } from "./useCopa";

export const Bolt = ({ className = "" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 64 96" aria-hidden="true"><path d="M38 2 6 54h22L22 94l36-58H35z" /></svg>
);

export const Logo = () => (
  <span className="ct-logo"><Bolt className="ct-logo__bolt" /><span>Copa <em>Trueno</em></span></span>
);

export const WHATSAPP = "https://wa.me/584225259367?text=";

export function Shell({ state, children }: { state: State; children: ReactNode }) {
  const q = state.demo && typeof location !== "undefined" && location.search.includes("demo") ? "?demo" : "";
  return (
    <>
      <header className="ct-bar">
        <a href={`/copa${q}`} aria-label="Copa Trueno, inicio"><Logo /></a>
        <nav>
          <a href={`/copa/ranking${q}`}>Ranking</a>
          <a href={`/copa${q}#fechas`}>Fechas</a>
          <a className="ct-btn ct-btn--small" href={`/copa${q}#unete`}>Únete</a>
        </nav>
      </header>
      {state.demo && <p className="ct-demo" role="status">Datos de ejemplo: nombres y marcas inventados.</p>}
      {state.failed && <p className="ct-demo" role="alert">No pudimos cargar la copa. Revisa tu internet y vuelve a abrir la página.</p>}
      <main>{state.copa ? children : !state.failed && <p className="ct-loading" role="status">Cargando…</p>}</main>
      <footer className="ct-foot">
        <Logo />
        <p>Organiza Club Aguidom · Portuguesa, Venezuela</p>
        <p>Las marcas son marcas de la copa. Solo se publican nombres con permiso firmado del representante.</p>
      </footer>
    </>
  );
}

export const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-VE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
