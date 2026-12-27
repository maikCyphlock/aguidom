"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Backend, ask } from "@/components/admin/api";
import { daysBetween, money, parseAmount } from "@/components/admin/format";
import { Icon, Notice } from "@/components/admin/ui";
import { guessMethod, isBinance, usdt } from "@/components/payments/binance";
import { convert, rateOn } from "@/components/payments/rates";
import { readReceipt } from "@/components/payments/readReceipt";
import { prepareReceipt } from "@/components/payments/receipt";
import { type Covered, guessCovered, guessCurrency, periodsFor } from "./guess";
import { type PortalData, type PortalSubscription, dueNow, longDate, names } from "./Portal";

type Question = "amount" | "currency" | "date" | "reference" | "who" | "method";
type Answers = { amount?: number; currency?: string; date?: string; reference?: string; who?: string[]; method?: string };

// Más vieja que esto, lo más probable es que eligió la captura equivocada.
const OLD_DAYS = 45;
const dayBefore = (iso: string) => new Date(Date.parse(iso) - 864e5).toISOString().slice(0, 10);

/**
 * De la foto a "Sí, enviar". Se pregunta de a una cosa, y solo lo que la foto no
 * dejó leer. Lo que se puede deducir del monto (moneda, meses, atletas) no se pregunta.
 */
export default function SendPayment({ db, link, data, payable, photo, onClose, onSent }: {
  db: Backend; link: string; data: PortalData; payable: PortalSubscription[]; photo: File; onClose: () => void; onSent: () => Promise<void>;
}) {
  // Un pago no puede mezclar monedas: van los atletas de la moneda del primero.
  const plan = payable[0].currency;
  const subs = payable.filter((s) => s.currency === plan);
  const methods = photoMethods(data);

  const [receipt, setReceipt] = useState<{ type: string; base64: string } | null>(null);
  const [reading, setReading] = useState(true);
  const [answers, setAnswers] = useState<Answers>({ method: methods.length === 1 ? methods[0].id : undefined });
  const [changing, setChanging] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [oldIsFine, setOldIsFine] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const top = useRef<HTMLHeadingElement>(null);

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const file = await prepareReceipt(photo);
        if (!live) return;
        setReceipt(file);
      } catch (e) {
        if (live) { setError((e as Error).message); setReading(false); }
        return;
      }
      const found = await readReceipt(photo, data.today);
      if (!live) return;
      // Lo que ya respondió a mano mientras se leía, manda.
      if (found) setAnswers((now) => ({
        ...now,
        ...(now.amount ? {} : { amount: found.amount, currency: found.currency }),
        method: now.method ?? guessMethod(methods, found),
        date: now.date ?? found.date, reference: now.reference ?? found.reference,
      }));
      setReading(false);
    })();
    return () => { live = false; };
  }, [photo, data.today]);

  const sum = (list: PortalSubscription[], n: number) => list.reduce((total, s) => total + Number(s.quotes[n - 1].amount_due), 0);
  const due = sum(dueNow(subs), 1);
  const rate = rateOn(data.rates, answers.date ?? data.today)?.rate;
  const method = methods.find((m) => m.id === answers.method);
  const binance = isBinance(method);
  const paidText = (amount: number, unit: string) => (binance && unit === "USD" ? usdt(amount) : money(amount, unit));
  const currency = answers.currency ?? (binance ? "USD" : undefined) ?? (answers.amount ? guessCurrency(answers.amount, due, plan, rate) : undefined);
  const credited = answers.amount && currency ? convert(answers.amount, currency, plan, rate) : undefined;
  const chosen = answers.who && subs.filter((s) => answers.who!.includes(s.id));
  const covered: Covered | null = chosen ? { ids: answers.who!, periods: periodsFor(chosen, credited) } : guessCovered(subs, credited);

  const missing: Question | undefined =
    !method ? "method" : !answers.amount ? "amount" : !currency ? "currency" : !answers.date ? "date"
      : method.requires_reference && !answers.reference ? "reference" : !covered ? "who" : undefined;
  const question = changing ?? missing;
  const old = !oldIsFine && !!answers.date && daysBetween(answers.date, data.today) > OLD_DAYS;
  const screen = !receipt && error ? "bad-photo" : reading ? "reading" : old && !changing ? "old" : question ?? "confirm";

  // Cada pantalla empieza arriba y con el foco en su título, también para lectores de pantalla.
  useEffect(() => { dialog.current?.scrollTo({ top: 0 }); top.current?.focus({ preventScroll: true }); }, [screen]);

  const answer = (values: Answers) => { setAnswers((now) => ({ ...now, ...values })); setChanging(null); setError(""); };

  async function send() {
    if (busy || !covered || !receipt) return;
    setBusy(true);
    setError("");
    try {
      await ask(db.rpc("portal_submit", {
        p_link: link, p_items: covered.ids.map((id) => ({ subscription_id: id, periods: covered.periods })),
        p_method_id: method!.id, p_paid_amount: answers.amount, p_paid_currency: currency, p_paid_on: answers.date,
        p_reference: answers.reference ?? null, p_receipt_type: receipt.type, p_receipt_base64: receipt.base64,
      }));
      await onSent();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const title = (text: string) => <h2 ref={top} tabIndex={-1}>{text}</h2>;
  const other = plan === "USD" ? "VES" : "USD";
  // Sin la tasa de ese día se propone con la de hoy: nadie que pagó en bolívares debe ver dólares.
  const dueOther = binance && plan === "USD" ? undefined : convert(due, plan, other, rate ?? rateOn(data.rates, data.today)?.rate);
  const suggested = dueOther ?? due;
  const suggestedCurrency = dueOther ? other : plan;

  let body: ReactNode;
  if (screen === "bad-photo") {
    body = <>{title("Esa foto no sirvió")}<p>{error}</p><button className="ag-button ag-button--primary" onClick={onClose}>Elegir otra</button></>;
  } else if (screen === "reading") {
    body = (
      <>
        {title("Leyendo tu captura…")}
        <p role="status">Espera un momentito. No tienes que escribir nada.</p>
        <span className="ag-spinner prt__spinner" aria-hidden="true" />
        {receipt && <button className="ag-button ag-button--plain" onClick={() => setReading(false)}>Prefiero escribirlo yo</button>}
      </>
    );
  } else if (screen === "old") {
    body = (
      <>
        {title(`Esta captura es del ${longDate(answers.date!)}`)}
        <p>Parece un pago viejo. ¿Es la captura correcta?</p>
        <Photo receipt={receipt} />
        <button className="ag-button ag-button--primary prt__big" onClick={onClose}>No, elegir otra</button>
        <button className="ag-button prt__option" onClick={() => setOldIsFine(true)}>Sí, es esta</button>
        <button className="ag-button ag-button--plain" onClick={() => setChanging("date")}>La fecha está mal</button>
      </>
    );
  } else if (screen === "amount") {
    body = (
      <>
        {title("¿Cuánto pagaste?")}
        {suggested > 0 && <button className="ag-button prt__option" onClick={() => answer({ amount: suggested, currency: suggestedCurrency })}>{paidText(suggested, suggestedCurrency)}</button>}
        <Write label={suggested > 0 ? "O escribe el monto" : "Escribe el monto"} mode="decimal" read={(text) => {
          const amount = parseAmount(text);
          if (!(amount > 0)) throw new Error("Escribe solo números, por ejemplo 5400,50.");
          // La moneda se deduce otra vez del monto nuevo.
          answer({ amount, currency: undefined });
        }} />
      </>
    );
  } else if (screen === "currency") {
    body = (
      <>
        {title(`¿${answers.amount!.toLocaleString("es-VE")} qué son?`)}
        <button className="ag-button prt__option" onClick={() => answer({ currency: "VES" })}>Bolívares</button>
        <button className="ag-button prt__option" onClick={() => answer({ currency: "USD" })}>Dólares</button>
      </>
    );
  } else if (screen === "date") {
    const yesterday = dayBefore(data.today);
    body = (
      <>
        {title("¿Qué día pagaste?")}
        <button className="ag-button prt__option" onClick={() => answer({ date: data.today })}>Hoy</button>
        <button className="ag-button prt__option" onClick={() => answer({ date: yesterday })}>Ayer</button>
        <Write label="Otro día" type="date" max={data.today} read={(date) => answer({ date })} />
      </>
    );
  } else if (screen === "reference") {
    body = (
      <>
        {title("¿Cuál es el número de referencia?")}
        <p>Está en tu captura. {binance ? "Dice “ID de la orden” u “Order ID”." : "A veces dice “operación”."}</p>
        <Photo receipt={receipt} />
        <Write label="Número de referencia" mode="numeric" read={(reference) => answer({ reference })} />
      </>
    );
  } else if (screen === "who") {
    body = (
      <>
        {title("¿Por quién es este pago?")}
        {subs.length > 1 && <button className="ag-button prt__option" onClick={() => answer({ who: subs.map((s) => s.id) })}>{subs.length === 2 ? "Por los dos" : "Por todos"}</button>}
        {subs.map((s) => <button key={s.id} className="ag-button prt__option" onClick={() => answer({ who: [s.id] })}>Solo {s.athlete_name}</button>)}
      </>
    );
  } else if (screen === "method") {
    body = (
      <>
        {title("¿Cómo pagaste?")}
        {methods.map((m) => <button key={m.id} className="ag-button prt__option" onClick={() => answer({ method: m.id })}>{m.name}</button>)}
      </>
    );
  } else {
    const group = subs.filter((s) => covered!.ids.includes(s.id));
    const months = covered!.periods * group[0].interval_months;
    const short = credited === undefined ? 0 : sum(group, covered!.periods) - credited;
    const rows: [Question, string, string][] = [
      ["amount", "Pagaste", paidText(answers.amount!, currency!)],
      ...(methods.length > 1 ? [["method", "Con", method!.name] as [Question, string, string]] : []),
      ["date", "El día", answers.date === data.today ? `Hoy, ${longDate(answers.date)}` : longDate(answers.date!)],
      ...(answers.reference ? [["reference", "Referencia", answers.reference] as [Question, string, string]] : []),
      ...(subs.length > 1 || months > 1 ? [["who", "Por", `${names(group.map((s) => s.athlete_name))}${months > 1 ? `, ${months} meses` : ""}`] as [Question, string, string]] : []),
    ];
    body = (
      <>
        {title("¿Está bien?")}
        <Photo receipt={receipt} />
        <dl className="prt__check">
          {rows.map(([key, label, value]) => (
            <div key={key}>
              <dt>{label}</dt><dd>{value}</dd>
              {(key !== "who" || subs.length > 1) && <button className="ag-button ag-button--plain" disabled={busy} aria-label={`Corregir: ${label}`} onClick={() => setChanging(key)}>Corregir</button>}
            </div>
          ))}
        </dl>
        {short > sum(group, covered!.periods) * 0.02 && (
          <Notice tone="warning">Es menos de lo que toca: {money(sum(group, covered!.periods), plan)}. Puedes enviarlo igual y el club te avisa.</Notice>
        )}
        <div role="alert">{error && <Notice tone="danger">{error}</Notice>}</div>
        <button className="ag-button ag-button--primary prt__big" disabled={busy} onClick={send}>{busy ? "Enviando…" : "Sí, enviar"}</button>
      </>
    );
  }

  return (
    <dialog ref={dialog} className="prt-flow" aria-label="Enviar el pago" onClose={onClose}>
      <button className="ag-button ag-button--plain prt-flow__back" disabled={busy} onClick={() => (changing ? setChanging(null) : onClose())}>
        <Icon name="back" />Volver
      </button>
      <div className="prt-flow__body" key={screen}>{body}</div>
    </dialog>
  );
}

/** El efectivo no tiene captura: lo registra el club. Si ningún método pide foto, valen todos. */
export function photoMethods(data: PortalData) {
  const withPhoto = data.methods.filter((m) => m.requires_receipt);
  return withPhoto.length > 0 ? withPhoto : data.methods;
}

const Photo = ({ receipt }: { receipt: { type: string; base64: string } | null }) =>
  receipt && receipt.type !== "application/pdf"
    ? <img className="prt__photo" src={`data:${receipt.type};base64,${receipt.base64}`} alt="Tu captura" />
    : null;

function Write({ label, type = "text", mode, max, read }: {
  label: string; type?: "text" | "date"; mode?: "decimal" | "numeric"; max?: string; read: (text: string) => void;
}) {
  const [problem, setProblem] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      read(String(new FormData(event.currentTarget).get("value")).trim());
    } catch (e) {
      setProblem((e as Error).message);
    }
  }
  return (
    <form className="prt__write" onSubmit={submit}>
      <label className="ag-field"><span className="ag-field__label">{label}</span>
        <input className="ag-field__input" name="value" type={type} inputMode={mode} max={max} required maxLength={60} autoComplete="off" />
      </label>
      <div role="alert">{problem && <Notice tone="danger">{problem}</Notice>}</div>
      <button className="ag-button ag-button--primary prt__big">Seguir</button>
    </form>
  );
}
