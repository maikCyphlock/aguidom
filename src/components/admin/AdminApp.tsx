"use client";

import { createContext, type FormEvent, useCallback, useContext, useEffect, useRef, useState } from "react";
import { type Backend, type Data, connect, loadAll } from "./api";
import { syncBinance } from "@/components/payments/binance";
import { syncRates } from "@/components/payments/rates";
import Athletes from "./Athletes";
import Payments from "./Payments";
import CommunityAdmin from "./Community";
import CopaAdmin from "./Copa";
import Crm from "./Crm";
import SettingsView from "./Settings";
import { Input, Notice, Tabs } from "./ui";
import { reviewMessage, whatsappNumber } from "./whatsapp";

type Undo = { label: string; run: () => Promise<unknown> };
type Admin = {
  db: Backend;
  data: Data;
  busy: boolean;
  /** Ejecuta un cambio, recarga los datos y avisa. Devuelve si salió bien. `reviewed` es el pago del que se puede avisar a la familia. */
  act: (work: () => Promise<unknown>, done: string, undo?: Undo, reviewed?: string) => Promise<boolean>;
  /** Vuelve a cargar los datos sin avisar. */
  refresh: () => Promise<void>;
};

const Context = createContext<Admin | null>(null);
export const useAdmin = () => {
  const value = useContext(Context);
  if (!value) throw new Error("useAdmin fuera del panel");
  return value;
};

type Gate = "loading" | "signed-out" | "ready" | "offline";
const session = (method: "GET" | "POST" | "DELETE", key?: string) =>
  fetch("/api/sesion", { method, ...(key && { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) }) });

const db = connect("panel");

export default function AdminApp() {
  const [gate, setGate] = useState<Gate>("loading");

  const check = useCallback(async () => {
    try {
      const response = await session("GET");
      setGate(!response.ok ? "offline" : (await response.json()).open ? "ready" : "signed-out");
    } catch {
      setGate("offline");
    }
  }, []);

  useEffect(() => { void check(); }, [check]);

  const signOut = async () => { await session("DELETE").catch(() => {}); void check(); };

  if (gate === "loading") return <main className="adm-login"><p className="adm-muted" role="status">Cargando…</p></main>;
  if (gate === "signed-out") return <Login onDone={() => setGate("ready")} />;
  if (gate === "offline") {
    return (
      <main className="adm-login">
        <h1>No pudimos conectar</h1>
        <p className="adm-muted">Revisa tu internet e intenta de nuevo.</p>
        <button className="ag-button ag-button--primary" onClick={() => { setGate("loading"); void check(); }}>Reintentar</button>
      </main>
    );
  }
  return <Panel db={db} onSignOut={signOut} />;
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = String(new FormData(event.currentTarget).get("password"));
    setBusy(true);
    setError("");
    const status = await session("POST", key).then((r) => r.status, () => 0);
    if (status === 200) return onDone();
    setError(status === 401 ? "Esa clave no es. Cópiala completa, con los guiones." : "No pudimos entrar. Intenta de nuevo en un momento.");
    setBusy(false);
  }

  return (
    <main className="adm-login">
      <h1>Panel del club</h1>
      <form className="adm-form" onSubmit={submit}>
        {/* Para que el teléfono ofrezca guardar la clave. */}
        <input type="text" name="username" autoComplete="username" value="Club Aguidom" readOnly hidden />
        <Input label="Clave" name="password" type="password" autoComplete="current-password" required />
        {error && <div role="alert"><Notice tone="danger">{error}</Notice></div>}
        <button className="ag-button ag-button--primary ag-button--block" disabled={busy}>{busy ? "Entrando…" : "Entrar"}</button>
      </form>
    </main>
  );
}

/** Lo que falta revisar y lo ya revisado. */
function PaymentsView() {
  const [mode, setMode] = useState<"review" | "history">("review");
  return (
    <div className="adm-stack">
      <Tabs label="Pagos" value={mode} onChange={setMode} options={[["review", "Por revisar"], ["history", "Historial"]]} />
      <div><Payments key={mode} mode={mode} /></div>
    </div>
  );
}

type View = "payments" | "athletes" | "crm" | "community" | "copa" | "settings";
type Toast = { text: string; undo?: Undo; reviewed?: string; tone?: "danger" };

function Panel({ db, onSignOut }: { db: Backend; onSignOut: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [view, setView] = useState<View>("payments");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const working = useRef(false);

  const reload = useCallback(async () => {
    try {
      setData(await loadAll(db));
      setFailed("");
    } catch (error) {
      setFailed((error as Error).message);
    }
  }, [db]);

  useEffect(() => {
    void reload();
    const freshen = async () => {
      const [rates, approved] = await Promise.all([syncRates(), syncBinance()]);
      if (rates || (approved !== "failed" && approved > 0)) await reload();
    };
    void freshen();
    const onFocus = () => { if (document.visibilityState === "visible" && !working.current) { void reload(); void freshen(); } };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [reload]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 8000 : 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const act = useCallback<Admin["act"]>(async (work, done, undo, reviewed) => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    try {
      await work();
      await reload();
      setToast({ text: done, undo, reviewed });
      return true;
    } catch (error) {
      setToast({ text: (error as Error).message, tone: "danger" });
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }, [reload]);

  const count = data?.pending.length ?? 0;
  // Personas a las que toca escribirles o que esperan respuesta, sin contarlas dos veces.
  const toWrite = data ? new Set([
    ...data.prospects.filter((p) => p.status === "open" && p.follow_up_on <= data.today).map((p) => whatsappNumber(p.phone)),
    ...data.conversations.filter((c) => c.unread > 0).map((c) => c.phone),
  ]).size : 0;
  const reviewed = toast?.reviewed && data?.history.find((p) => p.id === toast.reviewed);
  const message = data && reviewed ? reviewMessage(data, reviewed) : null;
  return (
    <div className="adm">
      <header className="adm-bar">
        <h1>Club Aguidom</h1>
        <Tabs label="Sección" value={view} onChange={setView} options={[
          ["payments", "Pagos", count], ["athletes", "Atletas"], ["crm", "CRM", toWrite], ["community", "Avisos"], ["copa", "Copa"], ["settings", "Ajustes"],
        ]} />
        <button className="ag-button ag-button--plain" onClick={onSignOut}>Salir</button>
      </header>
      {failed && (
        <div className="adm-stack" role="alert">
          <Notice tone="danger">{failed}</Notice>
          <button className="ag-button" onClick={() => void reload()}>Reintentar</button>
        </div>
      )}
      {!data && !failed && <p className="adm-muted" role="status">Cargando…</p>}
      {data && (
        <Context.Provider value={{ db, data, busy, act, refresh: reload }}>
          <main>
            {view === "payments" && <PaymentsView />}
            {view === "athletes" && <Athletes />}
            {view === "crm" && <Crm />}
            {view === "community" && <CommunityAdmin />}
            {view === "copa" && <CopaAdmin />}
            {view === "settings" && <SettingsView />}
          </main>
        </Context.Provider>
      )}
      <div className="adm-toast" popover="manual" ref={(el) => { if (el) toast ? !el.matches(":popover-open") && el.showPopover() : el.matches(":popover-open") && el.hidePopover(); }}>
        <div role={toast?.tone ? "alert" : "status"}>
          {toast && (
            <div className="ag-toast">
              {toast.text}
              {message && <a className="ag-button" href={message} target="_blank" rel="noopener">Avisar</a>}
              {toast.undo && <button className="ag-button" disabled={busy} onClick={() => act(toast.undo!.run, "Listo, quedó como antes")}>{toast.undo.label}</button>}
              {!toast.undo && <button className="ag-button" onClick={() => setToast(null)}>Cerrar</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
