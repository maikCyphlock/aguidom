type Answer = { data: unknown; error: { message: string; code?: string } | null };
export type Backend = { rpc: (name: string, args?: Record<string, unknown>) => Promise<Answer> };

/** Pide cosas al servidor: "panel" exige haber entrado y "portal", el enlace de la familia. */
export const connect = (who: "panel" | "portal"): Backend => ({
  rpc: async (name, args = {}) => {
    try {
      const response = await fetch(`/api/${who}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, args }) });
      return await response.json();
    } catch (error) {
      return { data: null, error: { message: (error as Error).message } };
    }
  },
});

/** Crea una fila de Ajustes, un descuento o un interesado, o edita la que tenga ese id. */
export const save = (db: Backend, table: string, row: Record<string, unknown>, id?: string | number) =>
  ask(db.rpc("save", { p_table: table, p_row: row, p_id: id ?? null }));
export const remove = (db: Backend, table: string, id: string) => ask(db.rpc("remove", { p_table: table, p_id: id }));

export type BillingState = "up_to_date" | "due_soon" | "grace" | "overdue" | "paused" | "cancelled";

export type Subscription = {
  id: string;
  athlete_id: string;
  athlete_name: string;
  representative_id: string;
  representative_name: string;
  phone: string;
  plan_id: string;
  plan_name: string;
  status: "active" | "paused" | "cancelled";
  next_due_on: string;
  /** Solo en pausa: fecha que mantiene el saldo de antes de pausar. */
  resume_due_on: string | null;
  list_amount: number;
  discount_amount: number;
  amount_due: number;
  currency: string;
  billing_state: BillingState;
  has_pending_payment: boolean;
};

export type Payment = {
  id: string;
  representative_id: string;
  status: "pending" | "approved" | "rejected";
  source: "portal" | "admin" | "binance";
  method_id: string;
  method_name: string;
  reference: string | null;
  amount_due: number;
  currency: string;
  paid_amount: number;
  paid_currency: string;
  paid_on: string;
  submitted_at: string;
  reviewed_at: string | null;
  /** Null en un pago aprobado: lo concilió el sistema. */
  reviewed_by: string | null;
  rejection_reason: string | null;
  /** Bolívares por dólar en la fecha del pago. Null si pagó en la moneda del plan o si falta la tasa. */
  exchange_rate: number | null;
  rate_day: string | null;
  /** Lo pagado, en la moneda del plan. Null: falta la tasa. */
  credited_amount: number | null;
  payment_items: {
    subscription_id: string;
    periods: number;
    amount_due: number;
    discount_amount: number;
    period_end: string | null;
  }[];
};

export type Discount = {
  id: string;
  subscription_id: string;
  kind: "percent" | "fixed";
  value: number;
  reason: string;
  starts_on: string;
  ends_on: string | null;
};

export type Plan = {
  id: string;
  name: string;
  price: number;
  currency: string;
  interval_months: number;
  active: boolean;
};

export type Method = {
  id: string;
  name: string;
  details: string;
  requires_reference: boolean;
  requires_receipt: boolean;
  active: boolean;
};

export type Settings = {
  timezone: string;
  cutoff_day: number | null;
  grace_days: number;
  due_soon_days: number;
  /** Diferencia, en porcentaje, que no se marca como pago incompleto. */
  underpaid_tolerance: number;
  /** Días hasta volver a escribirle a un interesado. */
  follow_up_days: number;
  /** Quien escriba al número del club entra solo como interesado. */
  auto_prospects: boolean;
};

/** Quien preguntó por el club y aún no está inscrito. */
export type Prospect = {
  id: string;
  full_name: string;
  phone: string;
  athlete_name: string | null;
  source_id: string | null;
  notes: string | null;
  status: "open" | "enrolled" | "lost";
  trial_on: string | null;
  contacted_on: string | null;
  follow_up_on: string;
  lost_reason: string | null;
  created_at: string;
  closed_at: string | null;
};

export type Conversation = {
  /** Con código de país y sin signos, como lo da whatsappNumber(). */
  phone: string;
  name: string | null;
  unread: number;
  last_body: string | null;
  last_message_at: string;
  last_inbound_at: string | null;
};

export type Kind = "text" | "image" | "video" | "audio" | "document" | "sticker";

export type Message = {
  id: string;
  inbound: boolean;
  /** En un archivo, el texto que lo acompaña. */
  body: string;
  kind: Kind;
  mime: string | null;
  file_name: string | null;
  /** El archivo quedó guardado en la base y no vence. */
  kept: boolean;
  /** Emoji con el que reaccionó la persona. */
  reaction: string | null;
  status: "received" | "queued" | "sending" | "sent" | "delivered" | "read" | "failed";
  at: string;
};

export type Note = { id: string; body: string; at: string };

/** Opción editable de una lista corta. */
export type Label = { id: string; label: string; active: boolean };

/** Enlace vigente del portal de un representante. */
export type AccessLink = { id: string; representative_id: string; last_used_at: string | null };

export type Data = {
  today: string;
  subscriptions: Subscription[];
  pending: Payment[];
  repeated: Set<string>;
  history: Payment[];
  discounts: Discount[];
  plans: Plan[];
  methods: Method[];
  reasons: Label[];
  prospects: Prospect[];
  sources: Label[];
  lostReasons: Label[];
  /** De la más reciente a la más vieja. */
  conversations: Conversation[];
  /** El servidor puede enviar por WhatsApp. Si no, se envía a mano. */
  connected: boolean;
  templates: { key: string; body: string; meta_name: string | null }[];
  settings: Settings;
  links: AccessLink[];
  /** De la más nueva a la más vieja. Si un día tiene dos, primero va la escrita a mano, que es la que vale. */
  rates: { day: string; rate: number; source: "bcv" | "manual" }[];
};

/** Los errores que lanzan las reglas ya vienen en español; el resto se traduce. */
export async function ask<T>(request: Promise<Answer>): Promise<T> {
  const { data, error } = await request;
  if (!error) return data as T;
  if (error.code === "P0001" || error.code === "42501") throw new Error(error.message);
  if (error.code === "23505") throw new Error("Ya existe un registro igual.");
  if (error.code === "23503") throw new Error("No se puede borrar porque ya se está usando. Desactívalo.");
  if (error.code === "23514" || error.code === "22P02") throw new Error("Revisa los datos: hay un valor que no es válido.");
  console.error(error);
  throw new Error("No pudimos completar la acción. Revisa tu conexión e intenta de nuevo.");
}

const whatsappConnected = () =>
  fetch("/api/whatsapp/enviar").then((r) => r.json()).then((r) => Boolean(r.connected), () => false);

export async function loadAll(db: Backend): Promise<Data> {
  const [data, connected] = await Promise.all([
    ask<Omit<Data, "connected" | "repeated"> & { repeated: string[] }>(db.rpc("panel")), whatsappConnected(),
  ]);
  return { ...data, connected, repeated: new Set(data.repeated) };
}

export async function loadReceipt(db: Backend, paymentId: string): Promise<Blob | null> {
  const row = await ask<{ content_type: string; data: string } | null>(db.rpc("read_receipt", { p_payment_id: paymentId }));
  return row && new Blob([Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0))], { type: row.content_type });
}
