"use client";

import { type FormEvent, useEffect, useState } from "react";
import { useAdmin } from "./AdminApp";
import { type Payment, ask, loadReceipt } from "./api";
import { daysBetween, matches, money, shortDate } from "./format";
import { Avatar, Dialog, DialogActions, Empty, Icon, Input, Notice, PaymentBadge } from "./ui";
import { WhatsApp, reviewMessage } from "./whatsapp";

/** Nombres de los atletas que cubre un pago y de quien lo hizo. */
function usePeople() {
  const { data } = useAdmin();
  const byId = new Map(data.subscriptions.map((s) => [s.id, s]));
  return (payment: Payment) => {
    const covered = payment.payment_items.map((item) => ({ ...item, sub: byId.get(item.subscription_id) }));
    return {
      covered,
      athletes: covered.map((c) => c.sub?.athlete_name ?? "Atleta").join(" y "),
      representative: data.subscriptions.find((s) => s.representative_id === payment.representative_id)?.representative_name ?? "",
    };
  };
}

export default function Payments({ mode }: { mode: "review" | "history" }) {
  const { data } = useAdmin();
  const people = usePeople();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);

  const all = mode === "review" ? data.pending : data.history;
  const list = query
    ? all.filter((p) => matches(query, people(p).athletes, people(p).representative, p.reference ?? ""))
    : all;
  const selected = list.find((p) => p.id === picked) ?? list[0];

  return (
    <>
      {mode === "review" && <Summary />}
      {all.length === 0 ? (
        <div className="adm-card">
          {mode === "review"
            ? <Empty title="No hay pagos por revisar">Cuando llegue un comprobante aparecerá aquí.</Empty>
            : <Empty title="Todavía no hay historial">Aquí quedan los pagos aprobados y rechazados.</Empty>}
        </div>
      ) : (
        <div className="adm-split" data-open={list.some((p) => p.id === picked)}>
          <div className="adm-stack">
            {mode === "history" && <Input label="Buscar" type="search" placeholder="Atleta, representante o referencia" value={query} onChange={(e) => setQuery(e.target.value)} />}
            {list.length === 0 && <p className="adm-muted">Ningún pago coincide con la búsqueda.</p>}
            {list.length > 0 && (
              <ul className="ag-list">
                {list.map((p) => (
                  <li key={p.id}>
                    <button className="ag-row" aria-current={p.id === selected?.id} onClick={() => setPicked(p.id)}>
                      <Avatar name={people(p).athletes} />
                      <span className="ag-row__main">
                        <span className="ag-row__title">{people(p).athletes}</span>
                        <span className="ag-row__sub">{shortDate(p.paid_on)}</span>
                      </span>
                      <span className="ag-row__end">
                        {money(p.paid_amount, p.paid_currency)}
                        {mode === "history" && <PaymentBadge status={p.status} />}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {selected && <Detail key={selected.id} payment={selected} onBack={() => setPicked(null)} />}
        </div>
      )}
    </>
  );
}

function Summary() {
  const { data } = useAdmin();
  const paid = data.history.filter((p) => p.status === "approved" && daysBetween(p.paid_on, data.today) < 30);
  const totals = new Map<string, number>();
  for (const p of paid) totals.set(p.currency, (totals.get(p.currency) ?? 0) + Number(p.credited_amount ?? p.amount_due));

  const active = data.subscriptions.filter((s) => s.status === "active");
  const parts = [
    { label: "al día", color: "--primary", n: active.filter((s) => s.billing_state === "up_to_date").length },
    { label: "por vencer", color: "--soon", n: active.filter((s) => s.billing_state === "due_soon" || s.billing_state === "grace").length },
    { label: "vencidos", color: "--late", n: active.filter((s) => s.billing_state === "overdue").length },
  ].filter((p) => p.n > 0);

  return (
    <div className="adm-bento">
      <article className="ag-widget">
        <div className="ag-widget__head">Cobrado en 30 días</div>
        <span className="ag-widget__number">
          {totals.size ? Array.from(totals).map(([currency, total]) => money(total, currency)).join(" + ") : money(0, "USD")}
        </span>
      </article>
      <article className="ag-widget">
        <div className="ag-widget__head"><span>Atletas activos</span><span className="ag-widget__number ag-widget__number--sm">{active.length}</span></div>
        {parts.length > 0 && (
          <>
            <div className="ag-split" aria-hidden="true">
              {parts.map((p) => <span key={p.label} className="ag-split__part" style={{ "--v": p.n, "--c": `var(${p.color})` } as React.CSSProperties} />)}
            </div>
            <div className="ag-split__key">
              {parts.map((p) => <span key={p.label} style={{ "--c": `var(${p.color})` } as React.CSSProperties}>{p.n} {p.label}</span>)}
            </div>
          </>
        )}
      </article>
    </div>
  );
}

function Detail({ payment: p, onBack }: { payment: Payment; onBack: () => void }) {
  const { db, data, busy, act } = useAdmin();
  const { covered, athletes, representative } = usePeople()(p);
  const [rejecting, setRejecting] = useState(false);

  const open = p.status === "pending";
  const discount = covered.reduce((sum, c) => sum + Number(c.discount_amount), 0);
  const sameCurrency = p.paid_currency === p.currency;
  const noRate = p.credited_amount === null;
  const short = noRate ? 0 : Number(p.amount_due) - Number(p.credited_amount);
  const missing = short > (Number(p.amount_due) * Number(data.settings.underpaid_tolerance)) / 100 ? short : 0;
  const reopen = () => ask(db.rpc("reopen_payment", { p_payment_id: p.id }));

  return (
    <section className="adm-card" aria-label={`Pago de ${athletes}`}>
      <button className="ag-button ag-button--plain adm-back" onClick={onBack}><Icon name="back" />Pagos</button>
      <div className="adm-head">
        <div><h2>{athletes}</h2><p className="adm-muted">{representative}</p></div>
        {!open && <PaymentBadge status={p.status} />}
      </div>
      {open && data.repeated.has(p.id) && <Notice tone="danger">Esta referencia ya aparece en otro pago con el mismo método. Compárala en tu banco antes de aprobar.</Notice>}
      {open && noRate && <Notice tone="warning">Falta la tasa del {shortDate(p.paid_on)}. Escríbela en Ajustes, Tasa del día, para poder aprobar.</Notice>}
      {open && missing > 0 && <Notice tone="warning">Pagó {money(missing, p.currency)} menos de lo que toca.</Notice>}
      {p.rejection_reason && <Notice tone="danger">{p.rejection_reason}</Notice>}
      <Receipt payment={p} />
      <dl className="adm-facts">
        <div><dt>Pagó</dt><dd>{money(p.paid_amount, p.paid_currency)}</dd></div>
        <div><dt>Le toca</dt><dd>{money(p.amount_due, p.currency)}{discount > 0 && ` (con ${money(discount, p.currency)} de descuento)`}</dd></div>
        {!sameCurrency && !noRate && (
          <>
            <div><dt>Abona</dt><dd>{money(Number(p.credited_amount), p.currency)}</dd></div>
            <div><dt>Tasa del {shortDate(p.rate_day!)}</dt><dd>{money(Number(p.exchange_rate), "VES")} por dólar</dd></div>
          </>
        )}
        <div><dt>Método</dt><dd>{p.method_name}</dd></div>
        {p.reference && <div><dt>Referencia</dt><dd>{p.reference}</dd></div>}
        <div><dt>Fecha del pago</dt><dd>{shortDate(p.paid_on)}</dd></div>
        {covered.map((c) => (
          <div key={c.subscription_id}>
            <dt>{c.sub?.athlete_name ?? "Atleta"}</dt>
            <dd>{c.periods === 1 ? "1 período" : `${c.periods} períodos`}{c.period_end && `, hasta el ${shortDate(c.period_end)}`}</dd>
          </div>
        ))}
      </dl>
      {open ? (
        <div className="adm-actions adm-actions--fill">
          <button className="ag-button ag-button--danger" disabled={busy} onClick={() => setRejecting(true)}>Rechazar</button>
          <button className="ag-button ag-button--primary" disabled={busy} onClick={() => act(
            () => ask(db.rpc("approve_payment", { p_payment_id: p.id })), "Pago aprobado", { label: "Deshacer", run: reopen }, p.id,
          )}>Aprobar</button>
        </div>
      ) : (
        <div className="adm-actions">
          <WhatsApp href={reviewMessage(data, p)}>Avisar por WhatsApp</WhatsApp>
          <button className="ag-button" disabled={busy} onClick={() => act(reopen, "El pago volvió a revisión")}>Volver a revisar</button>
        </div>
      )}
      {rejecting && <Reject onClose={() => setRejecting(false)} onReject={(reason) => act(
        () => ask(db.rpc("reject_payment", { p_payment_id: p.id, p_reason: reason })), "Pago rechazado", { label: "Deshacer", run: reopen }, p.id,
      )} />}
    </section>
  );
}

function Receipt({ payment }: { payment: Payment }) {
  const { db } = useAdmin();
  const [state, setState] = useState<{ url: string; pdf: boolean } | "loading" | "none" | "failed">("loading");

  useEffect(() => {
    let url = "";
    let live = true;
    loadReceipt(db, payment.id).then((blob) => {
      if (!live) return;
      if (!blob) return setState("none");
      url = URL.createObjectURL(blob);
      setState({ url, pdf: blob.type === "application/pdf" });
    }).catch(() => live && setState("failed"));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [db, payment.id]);

  if (state === "loading") return <p className="adm-muted" role="status">Cargando comprobante…</p>;
  if (state === "none") return <p className="adm-muted">Este pago no tiene foto.</p>;
  if (state === "failed") return <Notice tone="danger">No pudimos cargar el comprobante. Vuelve a abrir el pago.</Notice>;
  return (
    <a href={state.url} target="_blank" rel="noopener" className={state.pdf ? "ag-button" : undefined}>
      {state.pdf ? "Abrir PDF" : <img className="adm-shot" src={state.url} alt="Comprobante. Ábrelo para verlo completo." />}
    </a>
  );
}

function Reject({ onClose, onReject }: { onClose: () => void; onReject: (reason: string) => Promise<boolean> }) {
  const { data, busy } = useAdmin();
  const reasons = data.reasons.filter((r) => r.active);
  const [reason, setReason] = useState(reasons[0]?.label ?? "");
  const [other, setOther] = useState(reasons.length === 0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await onReject(reason)) onClose();
  }
  return (
    <Dialog title="¿Por qué lo rechazas?" onClose={onClose}>
      <form onSubmit={submit}>
        {reasons.map((r) => (
          <label key={r.id} className="ag-choice">
            <input type="radio" name="reason" checked={!other && reason === r.label} onChange={() => { setOther(false); setReason(r.label); }} />{r.label}
          </label>
        ))}
        <label className="ag-choice"><input type="radio" name="reason" checked={other} onChange={() => { setOther(true); setReason(""); }} />Otro motivo</label>
        {other && <Input label="Motivo" value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={200} />}
        <DialogActions onCancel={onClose} busy={busy} danger>Rechazar</DialogActions>
      </form>
    </Dialog>
  );
}
