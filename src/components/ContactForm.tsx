"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Send,
} from "lucide-react";
import { SectionHeader } from "@/components/SectionHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ADDRESS, EMAIL, PHONE, WHATSAPP_URL } from "@/consts/club";
import {
  CONTACT_SUBJECTS,
  contactSchema,
  type ContactSubject,
} from "@/lib/contact-schema";

type FormValues = {
  name: string;
  email: string;
  phone: string;
  subject: ContactSubject;
  message: string;
  website: string;
};

type FieldErrors = Partial<Record<keyof FormValues, string[]>>;

const INITIAL_VALUES: FormValues = {
  name: "",
  email: "",
  phone: "",
  subject: "inscripcion",
  message: "",
  website: "",
};

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const TURNSTILE_SCRIPT_ID = "cf-turnstile-script";

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark" | "auto";
      language?: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export function ContactForm() {
  const [values, setValues] = useState<FormValues>(INITIAL_VALUES);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [serverMessage, setServerMessage] = useState<string>("");
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;

    let cancelled = false;

    const renderWidget = () => {
      if (
        cancelled ||
        !turnstileContainerRef.current ||
        !window.turnstile ||
        turnstileWidgetIdRef.current
      ) {
        return;
      }

      turnstileWidgetIdRef.current = window.turnstile.render(
        turnstileContainerRef.current,
        {
          sitekey: TURNSTILE_SITE_KEY,
          theme: "dark",
          language: "es",
          callback: (token: string) => {
            setTurnstileToken(token);
          },
          "expired-callback": () => {
            setTurnstileToken("");
          },
          "error-callback": () => {
            setTurnstileToken("");
          },
        },
      );
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      let script = document.getElementById(
        TURNSTILE_SCRIPT_ID,
      ) as HTMLScriptElement | null;

      if (!script) {
        script = document.createElement("script");
        script.id = TURNSTILE_SCRIPT_ID;
        script.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }

      script.addEventListener("load", renderWidget);
      return () => {
        cancelled = true;
        script?.removeEventListener("load", renderWidget);
        if (turnstileWidgetIdRef.current && window.turnstile) {
          window.turnstile.remove(turnstileWidgetIdRef.current);
          turnstileWidgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;
      if (turnstileWidgetIdRef.current && window.turnstile) {
        window.turnstile.remove(turnstileWidgetIdRef.current);
        turnstileWidgetIdRef.current = null;
      }
    };
  }, []);

  function resetTurnstile() {
    setTurnstileToken("");
    if (turnstileWidgetIdRef.current && window.turnstile) {
      window.turnstile.reset(turnstileWidgetIdRef.current);
    }
  }

  function updateField<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
    if (status === "error" || status === "success") {
      setStatus("idle");
      setServerMessage("");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerMessage("");

    const parsed = contactSchema.safeParse({
      ...values,
      turnstileToken,
    });
    if (!parsed.success) {
      setFieldErrors(parsed.error.flatten().fieldErrors);
      setStatus("error");
      setServerMessage("Revisa los campos marcados antes de enviar.");
      return;
    }

    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setStatus("error");
      setServerMessage(
        "Completa la verificación de seguridad de Cloudflare antes de enviar.",
      );
      return;
    }

    setFieldErrors({});
    setStatus("submitting");

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data.ok) {
        if (data.fieldErrors) {
          setFieldErrors(data.fieldErrors);
        }
        setStatus("error");
        setServerMessage(
          data.error || "No pudimos enviar tu mensaje. Intenta nuevamente.",
        );
        resetTurnstile();
        return;
      }

      setStatus("success");
      setServerMessage(
        data.message || "Mensaje enviado correctamente. Te responderemos pronto.",
      );
      setValues(INITIAL_VALUES);
      resetTurnstile();
    } catch {
      setStatus("error");
      setServerMessage(
        "Error de conexión al enviar el mensaje. Intenta de nuevo o escríbenos por WhatsApp.",
      );
      resetTurnstile();
    }
  }

  return (
    <section
      id="contacto"
      className="relative overflow-hidden border-t border-white/5 py-24 md:py-32"
    >
      <div className="container relative z-10 mx-auto px-6 lg:px-16">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16">
          {/* Información directa */}
          <div className="lg:col-span-5">
            <SectionHeader
              lane="05"
              eyebrow="Contacto"
              title={
                <>
                  Escríbenos <span className="text-orange-400">hoy</span>
                </>
              }
              lead="¿Quieres inscribirte, agendar una práctica de prueba o hacer una consulta? Envíanos un correo directo."
            />

            <div className="mt-10 space-y-5 border-t border-white/10 pt-8 text-sm text-zinc-400">
              <a
                href={`mailto:${EMAIL}`}
                className="flex items-center gap-3 transition-colors hover:text-orange-400"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-900">
                  <Mail className="h-4 w-4 text-orange-400" />
                </span>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-zinc-500">
                    Correo
                  </p>
                  <p className="text-zinc-200">{EMAIL}</p>
                </div>
              </a>

              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-3 transition-colors hover:text-orange-400"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-900">
                  <Phone className="h-4 w-4 text-orange-400" />
                </span>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-zinc-500">
                    WhatsApp
                  </p>
                  <p className="text-zinc-200">{PHONE}</p>
                </div>
              </a>

              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-900">
                  <MapPin className="h-4 w-4 text-orange-400" />
                </span>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.25em] text-zinc-500">
                    Pista
                  </p>
                  <p className="text-zinc-300">{ADDRESS}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Formulario */}
          <div className="lg:col-span-7">
            <div className="overflow-hidden rounded-2xl border border-white/10 bg-zinc-950">
              <div className="h-1 bg-orange-500" />
              <form onSubmit={handleSubmit} noValidate className="space-y-6 p-6 sm:p-8 md:p-10">
                {/* Honeypot anti-spam oculto */}
                <div className="hidden" aria-hidden="true">
                  <label htmlFor="contact-website">Sitio web</label>
                  <input
                    id="contact-website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={values.website}
                    onChange={(e) => updateField("website", e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label
                      htmlFor="contact-name"
                      className="text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-400"
                    >
                      Nombre completo
                    </Label>
                    <Input
                      id="contact-name"
                      name="name"
                      type="text"
                      required
                      placeholder="Tu nombre o el del representante"
                      value={values.name}
                      onChange={(e) => updateField("name", e.target.value)}
                      className="h-11 border-white/10 bg-zinc-900/80 text-white placeholder:text-zinc-600 focus-visible:ring-orange-500"
                    />
                    {fieldErrors.name?.[0] && (
                      <p className="text-xs text-red-400">{fieldErrors.name[0]}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label
                      htmlFor="contact-email"
                      className="text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-400"
                    >
                      Correo electrónico
                    </Label>
                    <Input
                      id="contact-email"
                      name="email"
                      type="email"
                      required
                      placeholder="tu@correo.com"
                      value={values.email}
                      onChange={(e) => updateField("email", e.target.value)}
                      className="h-11 border-white/10 bg-zinc-900/80 text-white placeholder:text-zinc-600 focus-visible:ring-orange-500"
                    />
                    {fieldErrors.email?.[0] && (
                      <p className="text-xs text-red-400">{fieldErrors.email[0]}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label
                      htmlFor="contact-phone"
                      className="text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-400"
                    >
                      Teléfono / WhatsApp (opcional)
                    </Label>
                    <Input
                      id="contact-phone"
                      name="phone"
                      type="tel"
                      placeholder="+58 412 000 0000"
                      value={values.phone}
                      onChange={(e) => updateField("phone", e.target.value)}
                      className="h-11 border-white/10 bg-zinc-900/80 text-white placeholder:text-zinc-600 focus-visible:ring-orange-500"
                    />
                    {fieldErrors.phone?.[0] && (
                      <p className="text-xs text-red-400">{fieldErrors.phone[0]}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label
                      htmlFor="contact-subject"
                      className="text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-400"
                    >
                      Motivo
                    </Label>
                    <select
                      id="contact-subject"
                      name="subject"
                      value={values.subject}
                      onChange={(e) =>
                        updateField("subject", e.target.value as ContactSubject)
                      }
                      className="flex h-11 w-full rounded-md border border-white/10 bg-zinc-900/80 px-3 py-1 text-sm text-white shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-500"
                    >
                      {CONTACT_SUBJECTS.map((item) => (
                        <option key={item.value} value={item.value} className="bg-zinc-950">
                          {item.label}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.subject?.[0] && (
                      <p className="text-xs text-red-400">{fieldErrors.subject[0]}</p>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label
                    htmlFor="contact-message"
                    className="text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-400"
                  >
                    Mensaje
                  </Label>
                  <Textarea
                    id="contact-message"
                    name="message"
                    required
                    rows={4}
                    placeholder="Cuéntanos la edad del atleta, experiencia previa o en qué podemos ayudarte..."
                    value={values.message}
                    onChange={(e) => updateField("message", e.target.value)}
                    className="min-h-[120px] border-white/10 bg-zinc-900/80 text-white placeholder:text-zinc-600 focus-visible:ring-orange-500"
                  />
                  {fieldErrors.message?.[0] && (
                    <p className="text-xs text-red-400">{fieldErrors.message[0]}</p>
                  )}
                </div>

                {TURNSTILE_SITE_KEY && (
                  <div className="pt-1">
                    <div ref={turnstileContainerRef} className="min-h-[65px]" />
                  </div>
                )}

                {status === "success" && serverMessage && (
                  <div
                    role="status"
                    className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <p>{serverMessage}</p>
                  </div>
                )}

                {status === "error" && serverMessage && (
                  <div
                    role="alert"
                    className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                    <p>{serverMessage}</p>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={status === "submitting"}
                  className="h-12 w-full rounded-full bg-orange-500 text-xs font-bold uppercase tracking-[0.2em] text-white transition-colors hover:bg-orange-400 disabled:opacity-60"
                >
                  {status === "submitting" ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Enviando mensaje...
                    </>
                  ) : (
                    <>
                      Enviar mensaje
                      <Send className="ml-2 h-4 w-4" />
                    </>
                  )}
                </Button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
