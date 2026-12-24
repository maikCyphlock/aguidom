"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { type Backend, type BillingState, type Method, type Payment, ask, connect } from "@/components/admin/api";
import { daysBetween, money, shortDate } from "@/components/admin/format";
import { BillingBadge, Icon, Notice, PaymentBadge } from "@/components/admin/ui";
import { type Rate, convert, rateOn, syncRates } from "@/components/payments/rates";
import UploadPayment from "./UploadPayment";

export type PortalSubscription = {
  id: string;
  athlete_name: string;
  plan_name: string;
  status: "active" | "paused";
  next_due_on: string;
  currency: string;
  billing_state: BillingState;
  has_pending_payment: boolean;
  interval_months: number;
  /** quotes[0] es lo que toca por un período, quotes[1] por dos, etc. */
  quotes: { amount_due: number; discount_amount: number }[];
};
type PortalPayment = Pick<Payment,
  "id" | "status" | "paid_amount" | "paid_currency" | "paid_on" | "submitted_at" | "method_name" | "reference" | "rejection_reason"
> & { athletes: string[] };
export type PortalData = {
  today: string;
  representative_name: string;
  subscriptions: PortalSubscription[];
  payments: PortalPayment[];
  methods: Omit<Method, "active">[];
  rates: Rate[];
};

const CLUB_WHATSAPP = "https://wa.me/584262499393";
const LINK = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type State = { kind: "loading" | "no-link" | "bad-link" | "offline" } | { kind: "ready"; data: PortalData };

export default function Portal({ url, publishableKey }: { url: string; publishableKey: string }) {
  const db = useMemo<Backend | null>(() => (url && publishableKey ? connect(url, publishableKey) : null), [url, publishableKey]);
  const [link, setLink] = useState("");
  const [state, setState] = useState<State>({ kind: "loading" });
  const [uploading, setUploading] = useState(false);
  const [sent, setSent] = useState(false);

  const load = useCallback(async () => {
    const key = window.location.hash.slice(1);
    setLink(key);
    if (!key) return setState({ kind: "no-link" });
    if (!LINK.test(key)) return setState({ kind: "bad-link" });
    if (!db) return setState({ kind: "offline" });
    try {
      const data = await ask<PortalData | null>(db.rpc("portal_view", { p_link: key }));
      setState(data ? { kind: "ready", data } : { kind: "bad-link" });
    } catch {
      // Si ya había datos en pantalla, se quedan.
      setState((now) => (now.kind === "ready" ? now : { kind: "offline" }));
    }
  }, [db]);

  useEffect(() => {
    void load();
    void syncRates().then((news) => { if (news) void load(); });
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    const onHash = () => { setSent(false); setUploading(false); setState({ kind: "loading" }); void load(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("hashchange", onHash);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("hashchange", onHash);
    };
  }, [load]);

  if (state.kind === "loading") return <main className="adm-login"><p className="adm-muted" role="status">Cargando…</p></main>;
  if (state.kind !== "ready") {
    const bad = state.kind !== "offline";
    const [title, help] = {
      "no-link": ["Entra con tu enlace personal", "Cada familia tiene el suyo. Abre el que te mandó el club por WhatsApp, o pídelo si no lo encuentras."],
      "bad-link": ["Este enlace no funciona", "Puede estar incompleto o haber cambiado. Abre el último que te mandó el club o pide uno nuevo."],
      offline: ["No pudimos conectar", "Revisa tu internet e intenta de nuevo. Si sigue igual, escríbenos."],
    }[state.kind];
    return (
      <main className="adm-login">
        <h1>{title}</h1>
        <p className="adm-muted">{help}</p>
        {!bad && <button className="ag-button ag-button--primary" onClick={() => { setState({ kind: "loading" }); void load(); }}>Reintentar</button>}
        <a className={`ag-button${bad ? " ag-button--primary" : ""}`} href={CLUB_WHATSAPP}>Escribir al club</a>
      </main>
    );
  }

  const { data } = state;
  const payable = data.subscriptions.filter((s) => s.status === "active" && !s.has_pending_payment);
  const last = data.payments[0];
  const canPay = payable.length > 0 && data.methods.length > 0;

  return (
    <main className="prt">
      <h1>Hola, {data.representative_name.trim().split(/\s+/)[0]}</h1>
      <div role="status">{sent && <Notice>Recibimos tu comprobante. Cuando el club lo revise, aquí verás el resultado.</Notice>}</div>
      {last?.status === "rejected" && (
        <Notice tone="danger">No pudimos aprobar tu último pago: {last.rejection_reason}. Revísalo y sube el comprobante otra vez.</Notice>
      )}
      {data.subscriptions.length === 0 && <Notice>No tienes atletas con suscripción activa. Escríbele al club si crees que es un error.</Notice>}
      {data.subscriptions.map((s) => <AthleteCard key={s.id} sub={s} today={data.today} rate={rateOn(data.rates, data.today)?.rate} />)}
      {canPay && (
        <button className="ag-button ag-button--primary ag-button--block prt__cta" onClick={() => { setSent(false); setUploading(true); }}>
          <Icon name="up" />Subir comprobante
        </button>
      )}

      {data.methods.some((m) => m.details) && (
        <>
          <h2>Datos para pagar</h2>
          {data.methods.filter((m) => m.details).map((m) => (
            <div key={m.id} className="adm-card prt__card"><strong>{m.name}</strong><p className="prt__details">{m.details}</p></div>
          ))}
        </>
      )}

      {data.payments.length > 0 && (
        <>
          <h2>Tus pagos</h2>
          <ul className="ag-list">
            {data.payments.map((p) => (
              <li key={p.id}><div className="ag-row">
                <span className="ag-row__main">
                  <span className="ag-row__title">{money(p.paid_amount, p.paid_currency)}</span>
                  <span className="ag-row__sub">{shortDate(p.paid_on)}, {p.athletes.join(" y ")}</span>
                  {p.reference && <span className="ag-row__sub">Referencia {p.reference}</span>}
                </span>
                <PaymentBadge status={p.status} />
              </div></li>
            ))}
          </ul>
        </>
      )}
      <a className="ag-button ag-button--plain" href={CLUB_WHATSAPP}>¿Dudas? Escribe al club</a>

      {uploading && db && (
        <UploadPayment db={db} link={link} data={data} payable={payable} onClose={() => setUploading(false)}
          onSent={async () => { await load(); setUploading(false); setSent(true); window.scrollTo({ top: 0 }); }} />
      )}
    </main>
  );
}

const LANE = { x: 9, y: 9, width: 282, height: 114, rx: 57, pathLength: 100 };

function AthleteCard({ sub: s, today, rate }: { sub: PortalSubscription; today: string; rate?: number }) {
  const days = daysBetween(today, s.next_due_on);
  const left = Math.max(0, Math.min(100, (days / (s.interval_months * 30)) * 100));
  const tone = days < 0 ? " ag-track--danger" : s.billing_state === "due_soon" ? " ag-track--warning" : "";
  const [quote] = s.quotes;
  const bolivars = s.currency === "USD" ? convert(quote.amount_due, "USD", "VES", rate) : undefined;
  const label = days < 0 ? "de atraso" : days === 1 ? "restante" : "restantes";

  return (
    <article className="ag-widget">
      <div className="ag-widget__head">
        <span className="prt__name">{s.athlete_name}</span>
        {s.has_pending_payment ? <PaymentBadge status="pending" /> : <BillingBadge state={s.billing_state} />}
      </div>
      {s.status === "active" && (
        <div className={`ag-track${tone}`}>
          <svg viewBox="0 0 300 132" aria-hidden="true">
            <rect className="ag-track__lane" {...LANE} />
            {days > 0 && <rect className="ag-track__run" {...LANE} strokeDasharray={`${left} 100`} />}
            {days > 0 && <rect className="ag-track__dot" {...LANE} strokeDasharray=".01 200" strokeDashoffset={-left} />}
            <rect className="ag-track__line" x="23" y="23" width="254" height="86" rx="43" />
          </svg>
          <div className="ag-track__label">
            {days === 0 ? <strong>Hoy</strong> : <strong>{Math.abs(days)}</strong>}
            {days === 0 ? "vence" : `${Math.abs(days) === 1 ? "día" : "días"} ${label}`}
          </div>
        </div>
      )}
      <div className="ag-widget__head">
        <span>{s.status === "paused" ? "En pausa: por ahora no se cobra" : `${days < 0 ? "Venció" : "Vence"} el ${shortDate(s.next_due_on)}`}</span>
        {s.status === "active" && (
          <span>{money(quote.amount_due, s.currency)}{quote.discount_amount > 0 && " con descuento"}</span>
        )}
      </div>
      {s.status === "active" && bolivars !== undefined && <p className="prt__rate">Hoy son <strong>{money(bolivars, "VES")}</strong> a la tasa del BCV</p>}
    </article>
  );
}
