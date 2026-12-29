"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { categoryOf, formatMark, parseMark, type Copa, type Sex } from "@/components/copa/score";
import { useAdmin } from "./AdminApp";
import { ask, remove, save } from "./api";
import { Dialog, DialogActions, Empty, Icon, Input, Notice, Select, Switch, Tabs } from "./ui";
import { whatsappNumber } from "./whatsapp";

type Person = { id: string; club_id: string; full_name: string; birth_year: number; sex: Sex; consent: boolean };
type Request = { id: string; kind: "club" | "sponsor"; name: string; contact: string; phone: string; message: string; handled: boolean };
type CopaData = Omit<Copa, "clubs" | "events" | "sponsors"> & {
  clubs: { id: string; name: string; color: string; active: boolean }[];
  events: { id: string; name: string; kind: "time" | "distance"; position: number; active: boolean }[];
  sponsors: { id: string; name: string; tier: string; active: boolean }[];
  people: Person[];
  requests: Request[];
};
type Run = (work: () => Promise<unknown>, done: string) => Promise<boolean>;
type Props = { copa: CopaData; run: Run };

export default function CopaAdmin() {
  const { db, act } = useAdmin();
  const [copa, setCopa] = useState<CopaData | null>(null);
  const [failed, setFailed] = useState("");
  const [view, setView] = useState<"marks" | "athletes" | "setup" | "requests">("marks");

  const load = useCallback(async () => {
    try {
      setCopa((await ask(db.rpc("copa_admin"))) as CopaData);
      setFailed("");
    } catch (error) {
      setFailed((error as Error).message);
    }
  }, [db]);
  useEffect(() => { void load(); }, [load]);
  const run: Run = (work, done) => act(async () => { await work(); await load(); }, done);

  if (failed) return <Notice tone="danger">{failed}</Notice>;
  if (!copa) return <p className="adm-muted" role="status">Cargando…</p>;
  const open = copa.requests.filter((r) => !r.handled).length;
  return (
    <div className="adm-stack">
      <Tabs label="Copa" value={view} onChange={setView} options={[["marks", "Marcas"], ["athletes", "Atletas"], ["setup", "Copa"], ["requests", "Solicitudes", open]]} />
      <a className="ag-button ag-button--plain" href="/copa" target="_blank">Ver la web de la copa</a>
      {view === "marks" && <Marks copa={copa} run={run} />}
      {view === "athletes" && <Athletes copa={copa} run={run} />}
      {view === "setup" && <Setup copa={copa} run={run} />}
      {view === "requests" && <Requests copa={copa} run={run} />}
    </div>
  );
}

function Marks({ copa, run }: Props) {
  const { db, busy } = useAdmin();
  const [round, setRound] = useState(copa.rounds[0]?.id ?? "");
  const [event, setEvent] = useState(copa.events[0]?.id ?? "");
  const [category, setCategory] = useState(copa.categories[0]?.id ?? "");
  const [sex, setSex] = useState<Sex>("F");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const kind = copa.events.find((e) => e.id === event)?.kind ?? "time";
  const people = copa.people.filter((p) => p.sex === sex && categoryOf(copa.categories, copa.config.year, p.birth_year) === category);
  const saved = (id: string) => {
    const r = copa.results.find((x) => x.round_id === round && x.event_id === event && x.athlete_id === id);
    return r ? formatMark(kind, r.value).replace(/ [sm]$/, "") : "";
  };
  const changed = people.filter((p) => typed[p.id] !== undefined && typed[p.id] !== saved(p.id));
  const bad = changed.filter((p) => typed[p.id].trim() && parseMark(kind, typed[p.id]) === null);
  const pick = (set: (v: string) => void) => (e: { target: { value: string } }) => { set(e.target.value); setTyped({}); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const rows = changed.map((p) => ({ athlete_id: p.id, mark: typed[p.id] }));
    const ok = await run(async () => {
      for (let i = 0; i < rows.length; i += 40) await ask(db.rpc("copa_set_results", { p_round_id: round, p_event_id: event, p_rows: rows.slice(i, i + 40) }));
    }, "Marcas guardadas");
    if (ok) setTyped({});
  }

  return (
    <form className="adm-stack" onSubmit={submit}>
      <div className="adm-two">
        <Select label="Fecha" value={round} onChange={pick(setRound)}>{copa.rounds.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
        <Select label="Prueba" value={event} onChange={pick(setEvent)}>{copa.events.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
        <Select label="Categoría" value={category} onChange={pick(setCategory)}>{copa.categories.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
        <Select label="Rama" value={sex} onChange={pick((v) => setSex(v as Sex))}><option value="F">Niñas</option><option value="M">Niños</option></Select>
      </div>
      {people.length === 0 ? <Empty title="Nadie en esta categoría">Agrega atletas en la pestaña Atletas.</Empty> : (
        <>
          {people.map((p) => (
            <Input key={p.id} label={p.full_name} inputMode="decimal" placeholder={kind === "time" ? "8,42" : "3,25"}
              hint={copa.clubs.find((c) => c.id === p.club_id)?.name} value={typed[p.id] ?? saved(p.id)}
              onChange={(e) => setTyped({ ...typed, [p.id]: e.target.value })} />
          ))}
          {bad.length > 0 && <Notice tone="danger">Revisa la marca de {bad.map((p) => p.full_name).join(", ")}</Notice>}
          <button className="ag-button ag-button--primary ag-button--block" disabled={busy || !changed.length || bad.length > 0}>Guardar {changed.length || ""} marcas</button>
        </>
      )}
    </form>
  );
}

/** "Nombre Apellido, 2018, F" por línea. */
function readList(text: string) {
  return text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const [full_name = "", year = "", sex = ""] = line.split(/[,;\t]/).map((part) => part.trim());
    const birth_year = Number(year);
    const s = /^(f|niña)$/i.test(sex) ? "F" : /^(m|niño)$/i.test(sex) ? "M" : "";
    return { line, full_name, birth_year, sex: s, ok: Boolean(full_name && s && birth_year > 1940 && birth_year <= new Date().getFullYear()) };
  });
}

function Athletes({ copa, run }: Props) {
  const { db, busy } = useAdmin();
  const [club, setClub] = useState(copa.clubs[0]?.id ?? "");
  const [text, setText] = useState("");
  const [consent, setConsent] = useState(false);
  const [editing, setEditing] = useState<Person | null>(null);
  const rows = readList(text);
  const bad = rows.filter((r) => !r.ok);
  if (!copa.clubs.length) return <Empty title="Primero agrega un club">En la pestaña Copa.</Empty>;

  async function add(e: FormEvent) {
    e.preventDefault();
    const clean = rows.map(({ full_name, birth_year, sex }) => ({ full_name, birth_year, sex, consent }));
    const ok = await run(async () => {
      for (let i = 0; i < clean.length; i += 40) await ask(db.rpc("copa_add_athletes", { p_club_id: club, p_rows: clean.slice(i, i + 40) }));
    }, `${clean.length} agregados`);
    if (ok) { setText(""); setConsent(false); }
  }

  return (
    <div className="adm-stack">
      <form className="adm-form" onSubmit={add}>
        <Select label="Club" value={club} onChange={(e) => setClub(e.target.value)}>{copa.clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <label className="ag-field">
          <span className="ag-field__label">Pega la lista: nombre, año de nacimiento, F o M</span>
          <textarea className="ag-field__input" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Nombre Apellido, 2018, F"} />
        </label>
        <Switch label="Tengo el permiso firmado de todos para publicar su nombre" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        {bad.length > 0 && <Notice tone="warning">No entiendo: {bad.map((r) => r.line).join(" · ")}</Notice>}
        <button className="ag-button ag-button--primary" disabled={busy || !rows.length || bad.length > 0}>Agregar {rows.length || ""}</button>
      </form>
      <ul className="ag-list">
        {copa.people.filter((p) => p.club_id === club).map((p) => (
          <li key={p.id}>
            <button className="ag-row" onClick={() => setEditing(p)}>
              <span className="ag-row__main"><span className="ag-row__title">{p.full_name}</span><span className="ag-row__sub">{p.birth_year} · {p.sex === "F" ? "Niña" : "Niño"}</span></span>
              {!p.consent && <span className="ag-badge ag-badge--warning">Sin permiso</span>}
              <Icon name="next" />
            </button>
          </li>
        ))}
      </ul>
      {editing && <Edit table="copa_athletes" title={editing.full_name} row={editing} fields={[
        ["full_name", "Nombre"], ["birth_year", "Año de nacimiento", "number"], ["sex", "Rama", [["F", "Niña"], ["M", "Niño"]]], ["club_id", "Club", copa.clubs.map((c) => [c.id, c.name])], ["consent", "Permiso firmado para publicar", "switch"],
      ]} removable run={run} onClose={() => setEditing(null)} />}
    </div>
  );
}

type Field = [key: string, label: string, type?: "number" | "date" | "switch" | "color" | [string, string][]];
type Row = Record<string, unknown> & { id?: string | number };

function Edit({ table, title, row, fields, removable, run, onClose }: { table: string; title: string; row: Row; fields: Field[]; removable?: boolean; run: Run; onClose: () => void }) {
  const { db, busy } = useAdmin();
  const [sure, setSure] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const values = Object.fromEntries(fields.map(([key, , type]) => [key,
      type === "switch" ? data.has(key) : type === "number" ? Number(data.get(key)) : type === "date" ? data.get(key) || null : String(data.get(key)).trim()]));
    if (await run(() => save(db, table, values, row.id), "Guardado")) onClose();
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="adm-form" onSubmit={submit}>
        {fields.map(([key, label, type]) => {
          const value = row[key];
          if (type === "switch") return <Switch key={key} name={key} label={label} defaultChecked={Boolean(value)} />;
          if (Array.isArray(type)) return <Select key={key} name={key} label={label} defaultValue={String(value ?? type[0]?.[0])}>{type.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Select>;
          return <Input key={key} name={key} label={label} type={type ?? "text"} defaultValue={String(value ?? "")} required={type !== "date" && key !== "venue"} />;
        })}
        {removable && row.id != null && (
          <button type="button" className="ag-button ag-button--plain" disabled={busy} onClick={async () => {
            if (!sure) return setSure(true);
            if (await run(() => remove(db, table, String(row.id)), "Quitado")) onClose();
          }}>{sure ? "Toca otra vez para quitarlo" : "Quitar"}</button>
        )}
        <DialogActions onCancel={onClose} busy={busy}>Guardar</DialogActions>
      </form>
    </Dialog>
  );
}

type Editing = { table: string; title: string; row: Row; fields: Field[]; removable?: boolean };

function Setup({ copa, run }: Props) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const config: Field[] = [["name", "Nombre"], ["year", "Año de la temporada", "number"], ["points", "Puntos del 1.º en adelante, con comas"], ["participation_points", "Puntos por participar", "number"], ["improvement_points", "Puntos extra por mejorar", "number"]];
  const groups: { title: string; table: string; fields: Field[]; removable?: boolean; blank: Row; rows: (Row & { label: string; sub: string })[] }[] = [
    { title: "Clubes", table: "copa_clubs", removable: true, blank: { color: "#9ecc30", active: true },
      fields: [["name", "Nombre"], ["color", "Color", "color"], ["active", "Participa", "switch"]],
      rows: copa.clubs.map((c) => ({ ...c, label: c.name, sub: c.active ? "Participa" : "Desactivado" })) },
    { title: "Fechas", table: "copa_rounds", removable: true, blank: { position: copa.rounds.length + 1 },
      fields: [["name", "Nombre"], ["day", "Día", "date"], ["venue", "Sede"], ["position", "Orden", "number"]],
      rows: copa.rounds.map((r) => ({ ...r, label: r.name, sub: [r.day ?? "Sin día", r.venue].filter(Boolean).join(" · ") })) },
    { title: "Pruebas", table: "copa_events", blank: { position: copa.events.length + 1, active: true },
      fields: [["name", "Nombre"], ["kind", "Se mide en", [["time", "Tiempo"], ["distance", "Distancia"]]], ["position", "Orden", "number"], ["active", "Se compite", "switch"]],
      rows: copa.events.map((r) => ({ ...r, label: r.name, sub: r.kind === "time" ? "Tiempo" : "Distancia" })) },
    { title: "Categorías", table: "copa_categories", removable: true, blank: {},
      fields: [["name", "Nombre"], ["min_age", "Desde (años)", "number"], ["max_age", "Hasta (años)", "number"]],
      rows: copa.categories.map((r) => ({ ...r, label: r.name, sub: `${r.min_age} a ${r.max_age} años` })) },
    { title: "Patrocinantes", table: "copa_sponsors", removable: true, blank: { active: true },
      fields: [["name", "Nombre"], ["tier", "Plan", [["temporada", "Temporada"], ["fecha", "Una fecha"], ["beca", "Beca un atleta"]]], ["active", "Se muestra", "switch"]],
      rows: copa.sponsors.map((r) => ({ ...r, label: r.name, sub: r.tier })) },
  ];
  return (
    <div className="adm-stack">
      <button className="ag-button" onClick={() => setEditing({ table: "copa_config", title: "Reglas", row: { ...copa.config, id: 1 }, fields: config })}><Icon name="edit" />Nombre, año y puntos</button>
      {groups.map((g) => (
        <section key={g.table} className="adm-stack" aria-label={g.title}>
          <div className="adm-section-head">
            <h2>{g.title}</h2>
            <button className="ag-button ag-button--primary" onClick={() => setEditing({ table: g.table, title: g.title, row: g.blank, fields: g.fields })}><Icon name="plus" />Agregar</button>
          </div>
          <ul className="ag-list">
            {g.rows.map((r) => (
              <li key={r.id}>
                <button className="ag-row" onClick={() => setEditing({ table: g.table, title: r.label, row: r, fields: g.fields, removable: g.removable })}>
                  <span className="ag-row__main"><span className="ag-row__title">{r.label}</span><span className="ag-row__sub">{r.sub}</span></span>
                  <Icon name="next" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {editing && <Edit {...editing} run={run} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Requests({ copa, run }: Props) {
  const { db, busy } = useAdmin();
  if (!copa.requests.length) return <Empty title="Sin solicitudes todavía">Aquí llegan los clubes y comercios que escriban desde la web.</Empty>;
  return (
    <ul className="ag-list">
      {copa.requests.map((r) => (
        <li key={r.id} className="ag-row">
          <span className="ag-row__main">
            <span className="ag-row__title">{r.name}</span>
            <span className="ag-row__sub">{r.kind === "club" ? "Club" : "Patrocinio"} · {r.contact} · {r.phone}{r.message && ` · ${r.message}`}</span>
          </span>
          <a className="ag-button" href={`https://wa.me/${whatsappNumber(r.phone)}`} target="_blank" rel="noopener">WhatsApp</a>
          {!r.handled && <button className="ag-button" disabled={busy} onClick={() => run(() => save(db, "copa_requests", { handled: true }, r.id), "Marcada como atendida")}>Atendida</button>}
        </li>
      ))}
    </ul>
  );
}
