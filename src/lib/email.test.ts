import { describe, expect, it, mock, beforeEach, afterEach } from "bun:test";
import nodemailer from "nodemailer";
import { contactSchema } from "./contact-schema";
import {
  EmailConfigError,
  escapeHtml,
  getSmtpConfig,
  sanitizeHeaderValue,
  sendContactConfirmationEmail,
  sendContactEmail,
  sendEmail,
} from "./email";

describe("contactSchema", () => {
  it("validates a complete contact payload", () => {
    const result = contactSchema.safeParse({
      name: "María Pérez",
      email: "maria@ejemplo.com",
      phone: "+58 412 1234567",
      subject: "inscripcion",
      message: "Quiero inscribir a mi hijo de 12 años en velocidad.",
    });

    expect(result.success).toBe(true);
  });

  it("rejects invalid email and short message", () => {
    const result = contactSchema.safeParse({
      name: "A",
      email: "no-valido",
      subject: "inscripcion",
      message: "Hola",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = result.error.flatten().fieldErrors;
      expect(errors.name).toBeDefined();
      expect(errors.email).toBeDefined();
      expect(errors.message).toBeDefined();
    }
  });
});

describe("getSmtpConfig", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_SECURE;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("throws EmailConfigError when credentials are missing", () => {
    expect(() => getSmtpConfig()).toThrow(EmailConfigError);
  });

  it("defaults to Private Email SMTP settings on port 465", () => {
    process.env.SMTP_USER = "team@aguidom.com";
    process.env.SMTP_PASS = "secret";

    const config = getSmtpConfig();
    expect(config.host).toBe("mail.privateemail.com");
    expect(config.port).toBe(465);
    expect(config.secure).toBe(true);
    expect(config.to).toBe("team@aguidom.com");
  });
});

describe("sendEmail and sendContactConfirmationEmail", () => {
  const originalEnv = { ...process.env };
  const originalCreateTransport = nodemailer.createTransport;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      SMTP_USER: "team@aguidom.com",
      SMTP_PASS: "secret",
      SMTP_FROM: "Club Aguidom <team@aguidom.com>",
      CONTACT_TO_EMAIL: "team@aguidom.com",
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    nodemailer.createTransport = originalCreateTransport;
  });

  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<script>alert("x")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    );
  });

  it("strips CR/LF characters from email header values", async () => {
    expect(sanitizeHeaderValue("Ana\r\nBcc: evil@attacker.com")).toBe(
      "Ana Bcc: evil@attacker.com",
    );

    const sendMail = mock(async (opts: Record<string, unknown>) => ({
      accepted: [opts.to],
      messageId: "<contact@aguidom.com>",
    }));
    nodemailer.createTransport = mock(() => ({ sendMail })) as unknown as typeof nodemailer.createTransport;

    await sendContactEmail({
      name: "Ana\r\nInjected",
      email: "ana@ejemplo.com",
      phone: "",
      subject: "inscripcion",
      message: "Quiero probar entrenamiento de fondo.",
      website: "",
      turnstileToken: "",
    });

    const callArg = sendMail.mock.calls[0][0] as Record<string, unknown>;
    expect(String(callArg.subject)).not.toContain("\r");
    expect(String(callArg.subject)).not.toContain("\n");
    expect(callArg.replyTo).toEqual({
      name: "Ana Injected",
      address: "ana@ejemplo.com",
    });
  });

  it("sends generic email to arbitrary recipient with default replyTo", async () => {
    const sendMail = mock(async (opts: Record<string, unknown>) => ({
      accepted: [opts.to],
      messageId: "<test@aguidom.com>",
    }));
    nodemailer.createTransport = mock(() => ({ sendMail })) as unknown as typeof nodemailer.createTransport;

    await sendEmail({
      to: "atleta@ejemplo.com",
      subject: "Aviso de práctica",
      text: "Nos vemos a las 4 PM en la pista.",
    });

    expect(sendMail).toHaveBeenCalledTimes(1);
    const callArg = sendMail.mock.calls[0][0] as Record<string, unknown>;
    expect(callArg.from).toBe("Club Aguidom <team@aguidom.com>");
    expect(callArg.to).toBe("atleta@ejemplo.com");
    expect(callArg.replyTo).toBe("team@aguidom.com");
  });

  it("sends confirmation email to the user who submitted the form", async () => {
    const sendMail = mock(async (opts: Record<string, unknown>) => ({
      accepted: [opts.to],
      messageId: "<confirm@aguidom.com>",
    }));
    nodemailer.createTransport = mock(() => ({ sendMail })) as unknown as typeof nodemailer.createTransport;

    await sendContactConfirmationEmail({
      name: "Ana <atleta>",
      email: "ana@ejemplo.com",
      phone: "",
      subject: "inscripcion",
      message: "Quiero probar entrenamiento de fondo.",
      website: "",
      turnstileToken: "",
    });

    expect(sendMail).toHaveBeenCalledTimes(1);
    const callArg = sendMail.mock.calls[0][0] as Record<string, unknown>;
    expect(callArg.to).toBe("ana@ejemplo.com");
    expect(callArg.replyTo).toBe("team@aguidom.com");
    expect(String(callArg.html)).toContain("Ana &lt;atleta&gt;");
  });
});
