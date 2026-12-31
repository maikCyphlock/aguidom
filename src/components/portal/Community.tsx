"use client";

import { useCallback, useEffect, useState } from "react";
import { ask, connect } from "@/components/admin/api";
import { Icon, Notice } from "@/components/admin/ui";

type Post = { id: string; title: string; body: string; day: string | null; going: boolean | null };
type State = { kind: "loading" | "no-link" | "bad-link" | "offline" } | { kind: "ready"; name: string; posts: Post[] };

const CLUB_WHATSAPP = "https://wa.me/584262499393";
const LINK = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Para que baste escribir la dirección la próxima vez. */
const SAVED = "aguidom-familia";
const db = connect("portal");

const part = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("es-VE", { ...options, timeZone: "UTC" }).replace(".", "");
const stored = () => { try { return localStorage.getItem(SAVED) ?? ""; } catch { return ""; } };

export default function Community() {
  const [link, setLink] = useState("");
  const [state, setState] = useState<State>({ kind: "loading" });
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const key = window.location.hash.slice(1) || stored();
    setLink(key);
    if (!key) return setState({ kind: "no-link" });
    if (!LINK.test(key)) return setState({ kind: "bad-link" });
    try {
      const data = await ask<{ name: string; posts: Post[] } | null>(db.rpc("community_view", { p_link: key }));
      if (!data) return setState({ kind: "bad-link" });
      try { localStorage.setItem(SAVED, key); } catch {}
      setState({ kind: "ready", ...data });
    } catch {
      setState((now) => (now.kind === "ready" ? now : { kind: "offline" }));
    }
  }, []);

  useEffect(() => {
    void load();
    const again = () => { if (document.visibilityState === "visible") void load(); };
    const onHash = () => void load();
    document.addEventListener("visibilitychange", again);
    window.addEventListener("hashchange", onHash);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("hashchange", onHash);
    };
  }, [load]);

  async function answer(post: Post, going: boolean) {
    setBusy(true);
    setFailed("");
    try {
      await ask(db.rpc("community_answer", { p_link: link, p_post_id: post.id, p_going: going }));
      await load();
    } catch (error) {
      setFailed((error as Error).message);
    }
    setBusy(false);
  }

  if (state.kind === "loading") return <main className="adm-login"><p className="adm-muted" role="status">Cargando…</p></main>;
  if (state.kind !== "ready") {
    const [title, help] = {
      "no-link": ["Entra con tu enlace personal", "Es el mismo que usas para pagar. Ábrelo y toca \u201cAvisos del club\u201d."],
      "bad-link": ["Este enlace no funciona", "Puede haber cambiado. Abre el último que te mandó el club o pide uno nuevo."],
      offline: ["No pudimos conectar", "Revisa tu internet e intenta de nuevo."],
    }[state.kind];
    return (
      <main className="adm-login">
        <h1>{title}</h1>
        <p className="adm-muted">{help}</p>
        {state.kind === "offline" && <button className="ag-button ag-button--primary" onClick={() => void load()}>Reintentar</button>}
        <a className="ag-button" href={CLUB_WHATSAPP}>Escribir al club</a>
      </main>
    );
  }

  const activities = state.posts.filter((p) => p.day);
  const news = state.posts.filter((p) => !p.day);
  return (
    <main className="com">
      <header className="com__hero">
        <img className="com__logo" src="/logo-para-fondo-oscuro.svg" alt="Club Aguidom" width={48} height={48} />
        <img className="com__runner" src="/comunidad/corredor.svg" alt="" width={132} height={132} />
        <p>Hola, {state.name.trim().split(/\s+/)[0]}</p>
        <h1>Nos vemos<br /><em>en la pista</em></h1>
      </header>
      <div className="com__body">
        {failed && <div role="alert"><Notice tone="danger">{failed}</Notice></div>}
        {state.posts.length === 0 && <p className="com__empty">Por ahora no hay avisos.</p>}
        {activities.map((post) => (
          <article key={post.id} className="com__event">
            <div className="com__head">
              <time className="com__date" dateTime={post.day!}>
                <span>{part(post.day!, { weekday: "short" })}</span>
                <strong>{part(post.day!, { day: "numeric" })}</strong>
                <span>{part(post.day!, { month: "short" })}</span>
              </time>
              <h2>{post.title}</h2>
            </div>
            {post.body && <p>{post.body}</p>}
            <div className="com__answer" role="group" aria-label={`¿Van a ${post.title}?`}>
              {([[true, "Vamos"], [false, "No podemos"]] as const).map(([going, label]) => (
                <button key={label} data-going={going} aria-pressed={post.going === going} disabled={busy} onClick={() => void answer(post, going)}>
                  {post.going === going && <Icon name="check" />}{label}
                </button>
              ))}
            </div>
          </article>
        ))}
        {news.length > 0 && <h2 className="com__title">Avisos <em>del club</em></h2>}
        {news.map((post) => (
          <article key={post.id} className="com__news">
            <h3>{post.title}</h3>
            {post.body && <p>{post.body}</p>}
          </article>
        ))}
        <nav className="com__links">
          <a href={`/pagos#${link}`}><Icon name="cash" />Mis pagos</a>
          <a href="/copa/ranking"><Icon name="day" />Copa Trueno</a>
        </nav>
      </div>
    </main>
  );
}
