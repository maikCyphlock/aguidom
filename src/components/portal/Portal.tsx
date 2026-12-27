"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { type Backend, type BillingState, type Method, type Payment, ask, connect } from "@/components/admin/api";
import { daysBetween, money, shortDate } from "@/components/admin/format";
import { Icon, Notice, PaymentBadge } from "@/components/admin/ui";
import { isBinance, syncBinance, usdt } from "@/components/payments/binance";
import { type Rate, convert, rateOn, syncRates } from "@/components/payments/rates";
import { preloadReader } from "@/components/payments/readReceipt";
import SendPayment, { photoMethods } from "./SendPayment";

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
  /** Céntimos con los que se reconoce a esta familia. Null: Binance se revisa con captura. */
  binance_cents: number | null;
};

const CLUB_WHATSAPP = "https://wa.me/584262499393";
const LINK = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const names = (list: string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} y ${list[list.length - 1]}`);

/** "11 de enero" */
export const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("es-VE", { day: "numeric", month: "long", timeZone: "UTC" });

type State = { kind: "loading" | "no-link" | "bad-link" | "offline" } | { kind: "ready"; data: PortalData };

export default function Portal({ url, publishableKey }: { url: string; publishableKey: string }) {
  const db = useMemo<Backend | null>(() => (url && publishableKey ? connect(url, publishableKey) : null), [url, publishableKey]);
  const [link, setLink] = useState("");
  const [state, setState] = useState<State>({ kind: "loading" });
  const [photo, setPhoto] = useState<File | null>(null);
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
    // Al volver de la app de Binance el pago ya suele estar.
    const check = () => void syncBinance().then((approved) => { if (approved) void load(); });
    check();
    const onVisible = () => { if (document.visibilityState === "visible") { void load(); check(); } };
    const onHash = () => { setSent(false); setPhoto(null); setState({ kind: "loading" }); void load(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("hashchange", onHash);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("hashchange", onHash);
    };
  }, [load]);

  // El lector se descarga mientras la persona mira la pantalla.
  const canRead = state.kind === "ready";
  useEffect(() => { if (canRead) void preloadReader().catch(() => {}); }, [canRead]);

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
  // Un pago recién conciliado no pasa por revisión: se dice aquí, o la familia no sabría si llegó.
  const arrived = data.payments[0]?.status === "approved" && daysBetween(data.payments[0].paid_on, data.today) <= 1 && isBinance({ name: data.payments[0].method_name });
  const waiting = data.subscriptions.filter((s) => s.has_pending_payment);
  const rejected = data.payments[0]?.status === "rejected" ? data.payments[0] : null;
  // Recién pagado y al día: se esconden los datos para pagar, para que nadie pague dos veces.
  const settled = arrived && payable.every((s) => s.billing_state === "up_to_date");
  const canPay = payable.length > 0 && data.methods.length > 0 && !settled && db;

  return (
    <main className="prt">
      <h1>Hola, {data.representative_name.trim().split(/\s+/)[0]}</h1>
      <div role="status">
        {waiting.length > 0 && (
          <div className="prt__done">
            <Icon name="check" />
            <strong>{sent ? "¡Listo! Ya lo recibimos" : "Estamos revisando tu pago"}</strong>
            <span>No tienes que hacer nada más.{payable.length > 0 && ` Es el pago de ${names(waiting.map((s) => s.athlete_name))}.`}</span>
          </div>
        )}
      </div>
      {arrived && waiting.length === 0 && (
        <div className="prt__done" role="status"><Icon name="check" /><strong>¡Listo! Tu pago llegó</strong><span>No tienes que hacer nada más.</span></div>
      )}
      {rejected && waiting.length === 0 && <Notice tone="danger">Tu último pago no pasó: {rejected.rejection_reason}. Manda la captura otra vez.</Notice>}
      {data.subscriptions.length === 0 && <Notice>No tienes atletas inscritos ahora. Escríbele al club si crees que es un error.</Notice>}

      {payable.length > 0 && <Due subs={payable} data={data} />}
      {canPay && (
        <>
          <Accounts data={data} subs={payable} onPaid={async () => { await syncBinance(); await load(); }} />
          <section className="prt__step">
            <h2>{photoMethods(data).some((m) => m.details) ? "2. Manda la captura" : "Manda la captura"}</h2>
            <label className="ag-button ag-button--primary prt__big prt__pick">
              <Icon name="up" />Mandar la captura
              <input type="file" accept="image/*,application/pdf" onChange={(e) => { setSent(false); setPhoto(e.target.files?.[0] ?? null); e.target.value = ""; }} />
            </label>
          </section>
        </>
      )}

      {data.subscriptions.some((s) => s.status === "paused") && (
        <p className="adm-muted">{names(data.subscriptions.filter((s) => s.status === "paused").map((s) => s.athlete_name))}: en pausa, por ahora no se cobra.</p>
      )}
      {data.payments.length > 0 && (
        <details className="prt__old">
          <summary>Ver mis pagos anteriores</summary>
          <ul className="ag-list">
            {data.payments.map((p) => (
              <li key={p.id}><div className="ag-row">
                <span className="ag-row__main">
                  <span className="ag-row__title">{money(p.paid_amount, p.paid_currency)}</span>
                  <span className="ag-row__sub">{shortDate(p.paid_on)}, {names(p.athletes)}</span>
                  {p.reference && <span className="ag-row__sub">Referencia {p.reference}</span>}
                </span>
                <PaymentBadge status={p.status} />
              </div></li>
            ))}
          </ul>
        </details>
      )}
      <a className="ag-button prt__help" href={CLUB_WHATSAPP}>¿Necesitas ayuda? Escríbenos</a>

      {photo && canPay && (
        <SendPayment key={`${photo.name}${photo.lastModified}`} db={db} link={link} data={data} payable={payable} photo={photo} onClose={() => setPhoto(null)}
          onSent={async () => { setSent(true); await load(); setPhoto(null); window.scrollTo({ top: 0 }); }} />
      )}
    </main>
  );
}

/** A quiénes les toca pagar ya. Si todos están al día, son todos: es su próximo pago. */
export function dueNow(subs: PortalSubscription[]) {
  const now = subs.filter((s) => s.billing_state !== "up_to_date");
  return now.length > 0 ? now : subs;
}

/** Una sola cifra grande: lo que toca pagar hoy entre todos, y hasta cuándo. */
function Due({ subs, data }: { subs: PortalSubscription[]; data: PortalData }) {
  const plan = subs[0].currency;
  const same = subs.filter((s) => s.currency === plan);
  const list = dueNow(same);
  const upToDate = list.every((s) => s.billing_state === "up_to_date");
  const total = list.reduce((sum, s) => sum + Number(s.quotes[0].amount_due), 0);
  const bolivars = plan === "USD" ? convert(total, "USD", "VES", rateOn(data.rates, data.today)?.rate) : undefined;

  return (
    <article className="ag-widget prt__due">
      <span>{upToDate ? "Estás al día. Tu próximo pago" : "Te toca pagar"}</span>
      <strong className="ag-widget__number">{money(bolivars ?? total, bolivars === undefined ? plan : "VES")}</strong>
      {bolivars !== undefined && <span>Son {money(total, "USD")} a la tasa de hoy</span>}
      <ul>
        {list.map((s) => {
          const days = daysBetween(data.today, s.next_due_on);
          return (
            <li key={s.id} data-late={days < 0}>
              <b>{s.athlete_name}</b>: {days < 0 ? `venció el ${longDate(s.next_due_on)}` : days === 0 ? "vence hoy" : `hasta el ${longDate(s.next_due_on)}`}
            </li>
          );
        })}
      </ul>
    </article>
  );
}

/** Los datos para pagar, uno por línea y cada uno con su botón de copiar. */
function Accounts({ data, subs, onPaid }: { data: PortalData; subs: PortalSubscription[]; onPaid: () => Promise<void> }) {
  const [copied, setCopied] = useState("");
  const [paid, setPaid] = useState<"no" | "checking" | "missing">("no");
  const methods = photoMethods(data).filter((m) => m.details);
  if (methods.length === 0) return null;
  // Arriba el total se ve en bolívares: a quien paga con Binance hay que decirle cuántos USDT mandar.
  const due = dueNow(subs.filter((s) => s.currency === subs[0].currency)).reduce((sum, s) => sum + Number(s.quotes[0].amount_due), 0);
  const cents = data.binance_cents ?? 0;
  const amount = due + cents / 100;
  const inDollars = subs[0].currency === "USD" && due > 0;
  const toPay = inDollars ? `${cents ? "Manda exactamente" : "Manda"}: ${usdt(amount)}\n` : "";
  return (
    <section className="prt__step">
      <h2>1. Paga con estos datos</h2>
      {methods.map((m) => (
        <div key={m.id} className="adm-card prt__card">
          <h3>{m.name}</h3>
          {`${isBinance(m) ? toPay : ""}${m.details}`.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
            const [, label, value] = line.match(/^([^:]{1,30}):\s*(.+)$/) ?? [null, "", line];
            const id = `${m.id}${line}`;
            return (
              <div key={id} className="prt__line">
                <span>{label && <small>{label}</small>}<b>{value}</b></span>
                <button className="ag-button" aria-label={`Copiar ${label || value}`} onClick={() => {
                  // "15 USDT" se copia como 15, que es lo que acepta la casilla de Binance.
                  void navigator.clipboard.writeText(toPay.includes(line) && line ? String(Math.round(amount * 100) / 100) : value).then(() => setCopied(id)).catch(() => {});
                }}>{copied === id ? "Copiado" : "Copiar"}</button>
              </div>
            );
          })}
          {isBinance(m) && inDollars && cents > 0 && (
            <div className="prt__auto">
              <p role="status">{paid === "missing"
                ? "Todavía no llega. Espera un minuto y toca otra vez. Si mandaste otro monto, manda la captura."
                : "Con esos céntimos sabemos que eres tú. No hace falta captura."}</p>
              <button className="ag-button ag-button--primary prt__big" disabled={paid === "checking"} onClick={async () => {
                setPaid("checking");
                await onPaid();
                setPaid("missing");
              }}>{paid === "checking" ? "Buscando tu pago…" : "Ya pagué con Binance"}</button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
