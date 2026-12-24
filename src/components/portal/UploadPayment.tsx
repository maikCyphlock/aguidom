"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Backend, ask } from "@/components/admin/api";
import { money, parseAmount } from "@/components/admin/format";
import { prepareReceipt } from "@/components/admin/receipt";
import { Dialog, DialogActions, Icon, Input, Notice, Select } from "@/components/admin/ui";
import type { PortalData, PortalSubscription } from "./Portal";

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

type Receipt = { name: string; type: string; base64: string };

export default function UploadPayment({ db, link, data, payable, onClose, onSent }: {
  db: Backend; link: string; data: PortalData; payable: PortalSubscription[]; onClose: () => void; onSent: () => Promise<void>;
}) {
  // Un pago no puede mezclar monedas: se ofrecen los atletas de la moneda del primero.
  const [first] = payable;
  const options = payable.filter((s) => s.currency === first.currency);
  const [chosen, setChosen] = useState(options.map((s) => s.id));
  const [periods, setPeriods] = useState(1);
  const [methodId, setMethodId] = useState(data.methods[0].id);
  const [currency, setCurrency] = useState("");
  // null mientras no lo escriba: en la moneda del plan se propone lo que toca.
  const [typed, setTyped] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alert = useRef<HTMLDivElement>(null);

  const method = data.methods.find((m) => m.id === methodId)!;
  const selected = options.filter((s) => chosen.includes(s.id));
  const due = (n: number) => selected.reduce((sum, s) => sum + Number(s.quotes[n - 1].amount_due), 0);
  const amount = typed ?? (currency === first.currency ? String(due(periods)) : "");
  // Con planes de distinta duración no se puede hablar de meses.
  const months = options.every((s) => s.interval_months === first.interval_months) ? first.interval_months : null;
  const periodLabel = (n: number) => {
    const count = n * (months ?? 1);
    return `${count} ${months ? (count === 1 ? "mes" : "meses") : count === 1 ? "cuota" : "cuotas"}`;
  };

  useEffect(() => { if (error) alert.current?.scrollIntoView({ block: "nearest" }); }, [error]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    setReading(true);
    try {
      setReceipt({ name: file.name, ...(await prepareReceipt(file)) });
    } catch (e) {
      setReceipt(null);
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || reading) return;
    const form = new FormData(event.currentTarget);
    const paid = parseAmount(amount);
    if (selected.length === 0) return setError("Elige a qué atleta corresponde el pago.");
    if (method.requires_receipt && !receipt) return setError("Agrega la foto o el PDF del comprobante.");
    if (!(paid > 0)) return setError("Escribe el monto con números, por ejemplo 15 o 5400,50.");
    setError("");
    setBusy(true);
    try {
      await ask(db.rpc("portal_submit", {
        p_link: link,
        p_items: selected.map((s) => ({ subscription_id: s.id, periods })),
        p_method_id: method.id, p_paid_amount: paid, p_paid_currency: currency, p_paid_on: text(form, "date"),
        p_reference: text(form, "reference") || null, p_receipt_type: receipt?.type ?? null, p_receipt_base64: receipt?.base64 ?? null,
      }));
      await onSent();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog title="Sube el pago" onClose={onClose}>
      <form className="adm-form" onSubmit={submit}>
        {options.length > 1 && (
          <fieldset>
            <legend>¿De quién es?</legend>
            {options.map((s) => (
              <label key={s.id} className="ag-choice">
                <input type="checkbox" checked={chosen.includes(s.id)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((id) => id !== s.id))} />
                {s.athlete_name}
              </label>
            ))}
          </fieldset>
        )}
        <Select label="¿Cuánto estás pagando?" value={periods} onChange={(e) => setPeriods(Number(e.target.value))}>
          {first.quotes.map((_, i) => <option key={i} value={i + 1}>{periodLabel(i + 1)}, {money(due(i + 1), first.currency)}</option>)}
        </Select>
        <Select label="¿Cómo pagaste?" value={methodId} onChange={(e) => setMethodId(e.target.value)}>
          {data.methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>

        <div className="ag-widget prt__file">
          <label className="ag-upload">
            <input type="file" accept="image/*,application/pdf" aria-label="Elegir foto o PDF del comprobante"
              onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
            <span className="ag-upload__icon"><Icon name="clip" /></span>
            <strong>{method.requires_receipt ? "Agrega el comprobante" : "Comprobante (opcional)"}</strong>
            <small>Foto, captura o PDF</small>
            <span className="ag-upload__pick">{receipt ? "Cambiar archivo" : "Elegir archivo"}</span>
          </label>
          <div aria-live="polite">
            {reading && <p className="adm-muted">Preparando el archivo…</p>}
            {receipt && !reading && (
              <div className="ag-file">
                {receipt.type === "application/pdf"
                  ? <Icon name="clip" />
                  : <img className="ag-file__thumb" src={`data:${receipt.type};base64,${receipt.base64}`} alt="" />}
                <span className="ag-file__name">{receipt.name}</span>
                <span className="ag-file__ok" role="img" aria-label="Listo"><Icon name="check" /></span>
              </div>
            )}
          </div>
        </div>

        <div className="adm-two">
          {/* Sin moneda elegida de antemano: confundir dólares con bolívares es el error más fácil. */}
          <Select label="Moneda en que pagaste" required value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="" disabled>Elige una</option><option value="VES">Bolívares</option><option value="USD">Dólares</option>
          </Select>
          <Input label="Monto que pagaste" inputMode="decimal" autoComplete="off" required value={amount} onChange={(e) => setTyped(e.target.value)} />
          <Input label={method.requires_reference ? "Referencia" : "Referencia (opcional)"} name="reference" inputMode="numeric" autoComplete="off"
            required={method.requires_reference} maxLength={60} />
          <Input label="Fecha del pago" name="date" type="date" required defaultValue={data.today} max={data.today} />
        </div>
        <div ref={alert} role="alert">{error && <Notice tone="danger">{error}</Notice>}</div>
        <DialogActions onCancel={onClose} busy={busy || reading}>{busy ? "Enviando…" : "Enviar"}</DialogActions>
      </form>
    </Dialog>
  );
}
