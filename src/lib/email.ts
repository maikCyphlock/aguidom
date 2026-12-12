import nodemailer from "nodemailer";
import { ADDRESS, PHONE } from "@/consts/club";
import { getSubjectLabel, type ContactPayload } from "./contact-schema";

export class EmailConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailConfigError";
  }
}

export type SendEmailOptions = {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string | { name: string; address: string };
};

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getSmtpConfig() {
  const host = process.env.SMTP_HOST || "mail.privateemail.com";
  const port = Number(process.env.SMTP_PORT || "465");
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE === "true"
      : port === 465;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || (user ? `Club Aguidom <${user}>` : "");
  const to = process.env.CONTACT_TO_EMAIL || user || "";

  if (!user || !pass) {
    throw new EmailConfigError(
      "Faltan las credenciales SMTP (SMTP_USER y SMTP_PASS) en las variables de entorno.",
    );
  }

  if (!Number.isFinite(port) || port <= 0) {
    throw new EmailConfigError("SMTP_PORT debe ser un número válido.");
  }

  return { host, port, secure, user, pass, from, to };
}

function createTransporter(config: ReturnType<typeof getSmtpConfig>) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.pass,
    },
  });
}

/**
 * Envía un correo desde la cuenta SMTP configurada (team@aguidom.com) hacia cualquier destinatario.
 */
export async function sendEmail(options: SendEmailOptions) {
  const config = getSmtpConfig();
  const transporter = createTransporter(config);

  return transporter.sendMail({
    from: config.from,
    to: options.to,
    replyTo: options.replyTo ?? config.to,
    subject: sanitizeHeaderValue(options.subject),
    text: options.text,
    html: options.html,
  });
}

export async function sendContactEmail(payload: ContactPayload) {
  const config = getSmtpConfig();
  const subjectLabel = getSubjectLabel(payload.subject);
  const safeName = sanitizeHeaderValue(payload.name);
  const mailSubject = `[Web Aguidom] ${subjectLabel} — ${safeName}`;

  const text = [
    "Nuevo mensaje desde el sitio web de Club Aguidom",
    "",
    `Nombre: ${payload.name}`,
    `Correo: ${payload.email}`,
    `Teléfono / WhatsApp: ${payload.phone || "No indicado"}`,
    `Motivo: ${subjectLabel}`,
    "",
    "Mensaje:",
    payload.message,
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #09090b; color: #f4f4f5; border: 1px solid #27272a; border-radius: 12px; overflow: hidden;">
      <div style="height: 4px; background: #f97316;"></div>
      <div style="padding: 24px;">
        <p style="margin: 0 0 8px; font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #fb923c; font-weight: bold;">
          Club Aguidom · Contacto Web
        </p>
        <h1 style="margin: 0 0 20px; font-size: 20px; color: #ffffff;">
          ${escapeHtml(subjectLabel)}
        </h1>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 14px;">
          <tr>
            <td style="padding: 8px 0; color: #a1a1aa; width: 150px;">Nombre</td>
            <td style="padding: 8px 0; color: #ffffff; font-weight: 600;">${escapeHtml(payload.name)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #a1a1aa;">Correo</td>
            <td style="padding: 8px 0; color: #ffffff;">
              <a href="mailto:${escapeHtml(payload.email)}" style="color: #fb923c; text-decoration: none;">${escapeHtml(payload.email)}</a>
            </td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #a1a1aa;">Teléfono</td>
            <td style="padding: 8px 0; color: #ffffff;">${escapeHtml(payload.phone || "No indicado")}</td>
          </tr>
        </table>
        <div style="padding: 16px; background: #18181b; border-radius: 8px; border: 1px solid #27272a;">
          <p style="margin: 0 0 8px; font-size: 11px; letter-spacing: 0.15em; text-transform: uppercase; color: #a1a1aa;">
            Mensaje
          </p>
          <p style="margin: 0; white-space: pre-wrap; line-height: 1.6; color: #e4e4e7;">${escapeHtml(payload.message)}</p>
        </div>
      </div>
    </div>
  `.trim();

  return sendEmail({
    to: config.to,
    replyTo: { name: safeName, address: payload.email },
    subject: mailSubject,
    text,
    html,
  });
}

/**
 * Envía una confirmación automática al usuario que completó el formulario de contacto.
 */
export async function sendContactConfirmationEmail(payload: ContactPayload) {
  const config = getSmtpConfig();
  const subjectLabel = getSubjectLabel(payload.subject);

  const text = [
    `Hola ${payload.name},`,
    "",
    "Recibimos tu mensaje en Club Aguidom. Nuestro equipo te responderá pronto.",
    "",
    `Motivo: ${subjectLabel}`,
    `Tu mensaje: ${payload.message}`,
    "",
    `Pista: ${ADDRESS}`,
    `WhatsApp: ${PHONE}`,
    "",
    "Club Aguidom · Acarigua, Portuguesa",
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #09090b; color: #f4f4f5; border: 1px solid #27272a; border-radius: 12px; overflow: hidden;">
      <div style="height: 4px; background: #f97316;"></div>
      <div style="padding: 24px;">
        <p style="margin: 0 0 8px; font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #fb923c; font-weight: bold;">
          Club Aguidom
        </p>
        <h1 style="margin: 0 0 16px; font-size: 20px; color: #ffffff;">
          ¡Recibimos tu mensaje, ${escapeHtml(payload.name)}!
        </h1>
        <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #d4d4d8;">
          Gracias por escribirnos sobre <strong>${escapeHtml(subjectLabel)}</strong>. Nuestro equipo revisará tu consulta y te responderá a la brevedad posible.
        </p>
        <div style="padding: 16px; background: #18181b; border-radius: 8px; border: 1px solid #27272a; margin-bottom: 20px;">
          <p style="margin: 0 0 6px; font-size: 11px; letter-spacing: 0.15em; text-transform: uppercase; color: #a1a1aa;">
            Tu mensaje
          </p>
          <p style="margin: 0; white-space: pre-wrap; line-height: 1.6; font-size: 14px; color: #e4e4e7;">${escapeHtml(payload.message)}</p>
        </div>
        <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #a1a1aa;">
          ${escapeHtml(ADDRESS)}<br />
          WhatsApp: ${escapeHtml(PHONE)}
        </p>
      </div>
    </div>
  `.trim();

  return sendEmail({
    to: payload.email,
    replyTo: config.to,
    subject: "Recibimos tu mensaje · Club Aguidom",
    text,
    html,
  });
}
