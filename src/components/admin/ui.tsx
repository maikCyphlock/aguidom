"use client";

import { type ReactNode, useEffect, useId, useRef } from "react";
import type { BillingState, Payment } from "./api";

const PATHS = {
  check: "m5 12.5 4.5 4.5L19 7.5",
  x: "M6 6l12 12M18 6 6 18",
  clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  alert: "M12 7.5v5.5M12 16.5v.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  back: "m14.5 5-7 7 7 7",
  plus: "M12 5v14M5 12h14",
  next: "m9.5 5 7 7-7 7",
  up: "M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
  dots: "M5 12h.01M12 12h.01M19 12h.01",
  cash: "M3 6.5h18v11H3zM14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M6 9.5v.01M18 14.5v.01",
  bell: "M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4",
  chat: "M20.5 11.5a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.6-4.4a8.5 8.5 0 1 1 15.4-4.6",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  percent: "M18 6 6 18M9 7.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0M19 16.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  edit: "m4 20 .8-4L16 4.8a2.1 2.1 0 0 1 3 3L7.9 19.200zM14 7l3 3",
  pause: "M8.5 5.500v13M15.5 5.500v13",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.700l1-1",
  bank: "M4 9.5 12 4.500l8 5zM6 10v7M10 10v7M14 10v7M18 10v7M4 19.500h16",
  hash: "M9.5 4 7.5 20M16.5 4l-2 16M4.5 9h16M3.5 15h16",
  day: "M4 6.500h16V20H4zM4 11h16M8.5 4v4M15.5 4v4",
  image: "M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 9v.01",
  mic: "M12 3.500a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3",
  keep: "M7 4h10v16l-5-4-5 4z",
  send: "M12 19.500V5M5.500 11.500 12 5l6.500 6.500",
  play: "M8 5.500v13l10.500-6.500z",
  down: "M12 4v11M7.500 10.500 12 15l4.500-4.500M4.500 19.500h15",
  info: "M12 11v5.500M12 7.500v.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  clip: "m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8",
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg className="ag-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export type Tone = "success" | "warning" | "danger" | "info" | "";
const BILLING: Record<BillingState, [Tone, IconName, string]> = {
  up_to_date: ["success", "check", "Al día"],
  due_soon: ["warning", "clock", "Por vencer"],
  grace: ["warning", "alert", "En días de gracia"],
  overdue: ["danger", "alert", "Vencida"],
  paused: ["", "clock", "En pausa"],
  cancelled: ["", "x", "Cancelada"],
};
const REVIEW: Record<Payment["status"], [Tone, IconName, string]> = {
  pending: ["info", "clock", "En revisión"],
  approved: ["success", "check", "Aprobado"],
  rejected: ["danger", "x", "Rechazado"],
};

export const Badge = ({ value: [tone, icon, text] }: { value: [Tone, IconName, string] }) => (
  <span className={`ag-badge${tone ? ` ag-badge--${tone}` : ""}`}><Icon name={icon} />{text}</span>
);
export const BillingBadge = ({ state }: { state: BillingState }) => <Badge value={BILLING[state]} />;
export const PaymentBadge = ({ status }: { status: Payment["status"] }) => <Badge value={REVIEW[status]} />;

export const Notice = ({ tone, children }: { tone?: "danger" | "warning"; children: ReactNode }) => (
  <div className={`ag-notice${tone ? ` ag-notice--${tone}` : ""}`}><Icon name="alert" /><span>{children}</span></div>
);

export const Avatar = ({ name }: { name: string }) => (
  <span className="ag-avatar" aria-hidden="true">{name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</span>
);

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="ag-empty"><Icon name="check" /><strong>{title}</strong>{children}</div>
);

export function Field({ label, hint, children }: { label: string; hint?: string; children: (props: { id: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  return (
    <div className="ag-field">
      <label className="ag-field__label" htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": hint ? `${id}-h` : undefined })}
      {hint && <span className="ag-field__hint" id={`${id}-h`}>{hint}</span>}
    </div>
  );
}

type InputProps = React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string };
export const Input = ({ label, hint, ...props }: InputProps) => (
  <Field label={label} hint={hint}>{(a) => <input className="ag-field__input" {...a} {...props} />}</Field>
);

type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: string };
export const Select = ({ label, hint, children, ...props }: SelectProps) => (
  <Field label={label} hint={hint}>{(a) => <select className="ag-field__input" {...a} {...props}>{children}</select>}</Field>
);

export const Switch = ({ label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) => (
  <label className="adm-switch"><span>{label}</span><input type="checkbox" role="switch" {...props} /></label>
);

/** Se monta abierto y avisa al cerrarse, también con Escape. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="ag-dialog adm-dialog" aria-labelledby={id} onClose={(e) => e.target === ref.current && onClose()}>
      <h2 className="ag-dialog__title" id={id}>{title}</h2>
      {children}
    </dialog>
  );
}

export const DialogActions = ({ onCancel, busy, danger, children }: { onCancel: () => void; busy: boolean; danger?: boolean; children: ReactNode }) => (
  <div className="ag-dialog__actions">
    <button type="button" className="ag-button" onClick={onCancel}>Cancelar</button>
    <button className={`ag-button ag-button--${danger ? "danger" : "primary"}`} disabled={busy}>{children}</button>
  </div>
);

export function Tabs<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [key: T, text: string, count?: number][]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <div className="ag-segmented adm-tabs" role="radiogroup" aria-label={label}>
      {options.map(([key, text, count]) => (
        <label key={key} className="ag-segmented__item">
          <input type="radio" name={name} checked={key === value} onChange={() => onChange(key)} /><span>{text}</span>{!!count && <span className="adm-count"><span className="adm-sr">, pendientes: </span>{count}</span>}
        </label>
      ))}
    </div>
  );
}
