import { NextResponse } from "next/server";
import { type ContactPayload, contactSchema } from "@/lib/contact-schema";
import {
  EmailConfigError,
  sendContactConfirmationEmail,
  sendContactEmail,
} from "@/lib/email";
import { serverBackend } from "@/lib/backend";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isTurnstileEnabled, verifyTurnstileToken } from "@/lib/turnstile";

export const runtime = "nodejs";

const CONTACT_RATE_LIMIT = 5;
const CONTACT_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutos

/** Quien pregunta por el club entra solo en el CRM. Si falla, el correo sale igual. */
async function saveProspect({ name, phone, subject, message }: ContactPayload) {
  if (!phone || (subject !== "inscripcion" && subject !== "informacion")) return;
  try {
    const { error } = (await serverBackend()?.rpc("add_web_prospect", { p_name: name, p_phone: phone, p_message: message })) ?? {};
    if (error) throw new Error(error.message);
  } catch (error) {
    console.error("[api/contact] No se pudo guardar en el CRM:", error);
  }
}

export async function POST(request: Request) {
  const clientIp = getClientIp(request);
  const rateLimit = checkRateLimit(`contact:${clientIp}`, {
    limit: CONTACT_RATE_LIMIT,
    windowMs: CONTACT_RATE_WINDOW_MS,
  });

  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Has enviado demasiados mensajes en poco tiempo. Espera unos minutos e intenta nuevamente.",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      },
    );
  }

  let rawBody: unknown;

  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Solicitud inválida." },
      { status: 400 },
    );
  }

  const parsed = contactSchema.safeParse(rawBody);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    return NextResponse.json(
      {
        ok: false,
        error: "Por favor revisa los campos del formulario.",
        fieldErrors,
      },
      { status: 400 },
    );
  }

  // Honeypot anti-spam: responder éxito sin enviar correo si fue rellenado.
  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return NextResponse.json({
      ok: true,
      message: "Mensaje enviado correctamente.",
    });
  }

  if (isTurnstileEnabled()) {
    const verification = await verifyTurnstileToken(
      parsed.data.turnstileToken,
      clientIp,
    );

    if (!verification.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "No pudimos verificar que eres humano. Completa la verificación de seguridad e intenta nuevamente.",
        },
        { status: 400 },
      );
    }
  }

  await saveProspect(parsed.data);

  try {
    await sendContactEmail(parsed.data);

    try {
      await sendContactConfirmationEmail(parsed.data);
    } catch (confirmError) {
      // No fallar la solicitud principal si falla el acuse de recibo al usuario.
      console.warn(
        "[api/contact] No se pudo enviar la confirmación al usuario:",
        confirmError,
      );
    }

    return NextResponse.json({
      ok: true,
      message: "Mensaje enviado correctamente. Te responderemos pronto.",
    });
  } catch (error) {
    if (error instanceof EmailConfigError) {
      console.error("[api/contact] SMTP no configurado:", error.message);
      return NextResponse.json(
        {
          ok: false,
          error:
            "El servicio de correo aún no está configurado en el servidor.",
        },
        { status: 503 },
      );
    }

    console.error("[api/contact] Error enviando correo:", error);
    return NextResponse.json(
      {
        ok: false,
        error:
          "No pudimos enviar tu mensaje en este momento. Intenta de nuevo o escríbenos por WhatsApp.",
      },
      { status: 500 },
    );
  }
}
