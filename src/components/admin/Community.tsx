"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { useAdmin } from "./AdminApp";
import { ask, remove, save } from "./api";
import { shortDate } from "./format";
import { Empty, Input, Notice } from "./ui";

type Post = { id: string; title: string; body: string; day: string | null; going: string[] };

/** Para pegar en el grupo: sin enlaces personales, que cada familia tiene el suyo. */
const share = (post: Post) =>
  `https://wa.me/?text=${encodeURIComponent([post.day ? `${post.title} (${shortDate(post.day)})` : post.title, post.body, post.day ? "Confirma en tu enlace del club, en \u201cAvisos del club\u201d." : ""].filter(Boolean).join("\n\n"))}`;

export default function CommunityAdmin() {
  const { db, act, busy } = useAdmin();
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [failed, setFailed] = useState("");

  const load = useCallback(async () => {
    try {
      setPosts(await ask<Post[]>(db.rpc("community_admin")));
      setFailed("");
    } catch (error) {
      setFailed((error as Error).message);
    }
  }, [db]);
  useEffect(() => { void load(); }, [load]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const value = (name: string) => String(new FormData(form).get(name) ?? "").trim();
    const row = { title: value("title"), body: value("body"), day: value("day") || null };
    if (await act(async () => { await save(db, "community_posts", row); await load(); }, "Publicado")) form.reset();
  }

  if (failed) return <Notice tone="danger">{failed}</Notice>;
  if (!posts) return <p className="adm-muted" role="status">Cargando…</p>;
  return (
    <div className="adm-stack">
      <form className="adm-card adm-form" onSubmit={publish}>
        <Input label="Título" name="title" maxLength={80} required />
        <label className="ag-field"><span className="ag-field__label">Mensaje</span><textarea className="ag-field__input" name="body" maxLength={1000} rows={3} /></label>
        <Input label="Fecha, si es una actividad" name="day" type="date" />
        <button className="ag-button ag-button--primary" disabled={busy}>Publicar</button>
      </form>
      {posts.length === 0 && <Empty title="Todavía no hay avisos" />}
      {posts.map((post) => (
        <article key={post.id} className="adm-card">
          {post.day && <span className="adm-muted">{shortDate(post.day)}</span>}
          <h3>{post.title}</h3>
          {post.body && <p style={{ whiteSpace: "pre-line" }}>{post.body}</p>}
          {post.day && (
            <details>
              <summary>{post.going.length === 1 ? "Va 1 familia" : `Van ${post.going.length} familias`}</summary>
              <p>{post.going.join(", ")}</p>
            </details>
          )}
          <a className="ag-button" href={share(post)} target="_blank" rel="noopener">Mandar al grupo</a>
          <button className="ag-button ag-button--plain" disabled={busy}
            onClick={() => { if (confirm(`¿Quitar "${post.title}"?`)) void act(async () => { await remove(db, "community_posts", post.id); await load(); }, "Quitado"); }}>
            Quitar
          </button>
        </article>
      ))}
    </div>
  );
}
