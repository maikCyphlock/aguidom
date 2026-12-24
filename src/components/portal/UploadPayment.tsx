"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Backend, ask } from "@/components/admin/api";
import { money } from "@/components/admin/format";
import { Dialog, DialogActions, Notice, Select } from "@/components/admin/ui";
import { usePaymentFields } from "@/components/payments/usePaymentFields";
import type { PortalData, PortalSubscription } from "./Portal";

export default function UploadPayment({ db, link, data, payable, onClose, onSent }: {
  db: Backend; link: string; data: PortalData; payable: PortalSubscription[]; onClose: () => void; onSent: () => Promise<void>;
}) {
  // Un pago no puede mezclar monedas: se ofrecen los atletas de la moneda del primero.
  const [first] = payable;
  const options = payable.filter((s) => s.currency === first.currency);
  const [chosen, setChosen] = useState(options.map((s) => s.id));
  const [periods, setPeriods] = useState(1);
  const [methodId, setMethodId] = useState((data.methods.find((m) => m.requires_receipt) ?? data.methods[0]).id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alert = useRef<HTMLDivElement>(null);

  const method = data.methods.find((m) => m.id === methodId)!;
  const selected = options.filter((s) => chosen.includes(s.id));
  const due = (n: number) => selected.reduce((sum, s) => sum + Number(s.quotes[n - 1].amount_due), 0);
  // Con planes de distinta duración no se puede hablar de meses.
  const months = options.every((s) => s.interval_months === first.interval_months) ? first.interval_months : null;
  const periodLabel = (n: number) => {
    const count = n * (months ?? 1);
    return `${count} ${months ? (count === 1 ? "mes" : "meses") : count === 1 ? "cuota" : "cuotas"}`;
  };

  useEffect(() => { if (error) alert.current?.scrollIntoView({ block: "nearest" }); }, [error]);

  const { fields, payload } = usePaymentFields({
    today: data.today, rates: data.rates, due: due(periods), currency: first.currency, method, receiptRequired: method.requires_receipt,
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (selected.length === 0) return setError("Elige a qué atleta corresponde el pago.");
    setError("");
    setBusy(true);
    try {
      await ask(db.rpc("portal_submit", {
        p_link: link, p_items: selected.map((s) => ({ subscription_id: s.id, periods })), p_method_id: method.id, ...(await payload()),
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

        {fields}
        <div ref={alert} role="alert">{error && <Notice tone="danger">{error}</Notice>}</div>
        <DialogActions onCancel={onClose} busy={busy}>{busy ? "Enviando…" : "Enviar"}</DialogActions>
      </form>
    </Dialog>
  );
}
