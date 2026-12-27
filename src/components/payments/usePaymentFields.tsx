"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { money, parseAmount, shortDate } from "@/components/admin/format";
import { Icon, Input, Notice, Select } from "@/components/admin/ui";
import type { ReceiptData } from "./parseReceipt";
import { type Rate, convert, rateOn } from "./rates";
import { preloadReader, readReceipt } from "./readReceipt";
import { prepareReceipt } from "./receipt";

type Field = "amount" | "currency" | "reference" | "date";
type Receipt = { name: string; type: string; base64: string };
const NAMES: Record<Field, string> = { amount: "el monto", currency: "la moneda", reference: "la referencia", date: "la fecha" };

const list = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;

/**
 * Comprobante, moneda, monto, referencia y fecha: lo que comparten el portal y
 * el panel. Al elegir la foto se leen sus datos y se llenan los campos que la
 * persona no haya escrito.
 */
export function usePaymentFields({ today, rates, due, currency: planCurrency, method, receiptRequired }: {
  today: string; rates: Rate[]; due: number; currency: string;
  method?: { requires_reference: boolean }; receiptRequired: boolean;
}) {
  const [values, setValues] = useState<Record<Field, string>>({ amount: "", currency: "", reference: "", date: today });
  const typed = useRef(new Set<Field>());
  const job = useRef(0);
  // El envío espera a que termine de prepararse el archivo.
  const ready = useRef<Promise<Receipt | null>>(Promise.resolve(null));
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [step, setStep] = useState<"idle" | "preparing" | "reading">("idle");
  const [read, setRead] = useState<ReceiptData | "failed" | null>(null);
  const [problem, setProblem] = useState("");

  // Descarga el lector mientras la persona busca la foto.
  useEffect(() => { void preloadReader().catch(() => {}); }, []);

  const set = (field: Field, value: string) => {
    typed.current.add(field);
    setValues((now) => ({ ...now, [field]: value }));
  };

  async function pick(file: File | undefined) {
    if (!file) return;
    const id = ++job.current;
    setProblem("");
    setRead(null);
    setReceipt(null);
    setStep("preparing");
    try {
      ready.current = prepareReceipt(file).then((data) => ({ name: file.name, ...data }));
      const prepared = await ready.current;
      if (id !== job.current) return;
      setReceipt(prepared);
    } catch (e) {
      if (id === job.current) { setProblem((e as Error).message); setStep("idle"); }
      return;
    }
    if (!file.type.startsWith("image/")) return setStep("idle");
    setStep("reading");
    const found = await readReceipt(file, today);
    // Si mientras tanto eligió otra foto, esta lectura ya no vale.
    if (id !== job.current) return;
    setStep("idle");
    setRead(found ?? "failed");
    setValues((now) => {
      const next = { ...now };
      const put = (field: Field, value: string | undefined, empty: string) => {
        if (!typed.current.has(field)) next[field] = value ?? empty;
      };
      put("amount", found?.amount?.toFixed(2).replace(".", ","), "");
      put("currency", found?.currency, "");
      put("reference", found?.reference, "");
      put("date", found?.date, today);
      return next;
    });
  }

  const rate = values.date ? rateOn(rates, values.date) : undefined;
  const other = planCurrency === "USD" ? "VES" : "USD";
  const dueOther = convert(due, planCurrency, other, rate?.rate);
  // Mientras no lo escriba ni lo lea la foto, se propone lo que toca.
  const suggested = values.currency === planCurrency ? due : values.currency ? dueOther : undefined;
  const amount = values.amount || (suggested && !typed.current.has("amount") ? String(suggested).replace(".", ",") : "");
  const paid = parseAmount(amount);
  const credited = paid > 0 && values.currency ? convert(paid, values.currency, planCurrency, rate?.rate) : undefined;

  const missing = read && read !== "failed"
    ? (["amount", "reference", "date"] as const).filter((f) => !read[f] && !(f === "reference" && !method?.requires_reference))
    : [];
  const nothing = read === "failed" || (read && !read.amount && !read.reference && !read.date);

  const fields: ReactNode = (
    <>
      <div className="ag-widget adm-upload">
        <label className="ag-upload">
          <input type="file" accept="image/*,application/pdf" aria-label="Elegir foto o PDF del comprobante"
            onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          <span className="ag-upload__icon"><Icon name="clip" /></span>
          <strong>{receiptRequired ? "Agrega el comprobante" : "Comprobante (opcional)"}</strong>
          <small>Con una captura llenamos los datos por ti</small>
          <span className="ag-upload__pick">{receipt ? "Cambiar archivo" : "Elegir archivo"}</span>
        </label>
        {receipt && (
          <div className="ag-file">
            {receipt.type === "application/pdf"
              ? <Icon name="clip" />
              : <img className="ag-file__thumb" src={`data:${receipt.type};base64,${receipt.base64}`} alt="" />}
            <span className="ag-file__name">{receipt.name}</span>
            {step === "reading" ? <span className="ag-spinner" aria-hidden="true" /> : <span className="ag-file__ok" role="img" aria-label="Listo"><Icon name="check" /></span>}
          </div>
        )}
      </div>
      <div aria-live="polite" className="adm-live">
        {step === "preparing" && <p className="adm-muted">Preparando el archivo…</p>}
        {step === "reading" && <p className="adm-muted">Leyendo los datos. La primera vez tarda un poco más; si prefieres, escríbelos.</p>}
        {step === "idle" && nothing && <Notice tone="warning">No pudimos leer los datos de la foto. Escríbelos abajo.</Notice>}
        {step === "idle" && read && !nothing && (
          <Notice>{missing.length > 0
            ? `Leímos el comprobante, pero no encontramos ${list(missing.map((f) => NAMES[f]))}. Complétalo y revisa el resto.`
            : "Llenamos los datos con tu comprobante. Revísalos antes de enviar."}</Notice>
        )}
        {problem && <Notice tone="danger">{problem}</Notice>}
      </div>
      <div className="adm-two">
        {/* Sin moneda elegida de antemano: confundir dólares con bolívares es el error más fácil. */}
        <Select label="Moneda" required value={values.currency} onChange={(e) => set("currency", e.target.value)}>
          <option value="" disabled>Elige una</option><option value="VES">Bolívares</option><option value="USD">Dólares o USDT</option>
        </Select>
        <Input label="Monto pagado" inputMode="decimal" autoComplete="off" required value={amount} onChange={(e) => set("amount", e.target.value)} />
        <Input label={method?.requires_reference ? "Referencia" : "Referencia (opcional)"} inputMode="numeric" autoComplete="off" maxLength={60}
          required={method?.requires_reference} value={values.reference} onChange={(e) => set("reference", e.target.value)} />
        <Input label="Fecha del pago" type="date" required max={today} value={values.date} onChange={(e) => set("date", e.target.value)} />
      </div>
      <div className="adm-rate">
        <span>Toca pagar <strong>{money(due, planCurrency)}</strong>{dueOther !== undefined && <> o <strong>{money(dueOther, other)}</strong></>}</span>
        {credited !== undefined && values.currency !== planCurrency && <span>Este pago abona <strong>{money(credited, planCurrency)}</strong></span>}
        {rate
          ? <small>Tasa BCV del {shortDate(rate.day)}: {money(rate.rate, "VES")} por dólar</small>
          : <small>Todavía no tenemos la tasa de ese día. El club la confirma al revisar.</small>}
      </div>
    </>
  );

  /** Lo que se envía. Lanza un mensaje para la persona si falta algo. */
  async function payload() {
    const file = await ready.current;
    if (receiptRequired && !file) throw new Error("Agrega la foto o el PDF del comprobante.");
    if (!(paid > 0)) throw new Error("Escribe el monto con números, por ejemplo 15 o 5400,50.");
    return {
      p_paid_amount: paid, p_paid_currency: values.currency, p_paid_on: values.date,
      p_reference: values.reference.trim() || null, p_receipt_type: file?.type ?? null, p_receipt_base64: file?.base64 ?? null,
    };
  }
  return { fields, payload };
}
