import { describe, expect, it, beforeEach, afterEach } from "bun:test";
import { POST } from "./route";

describe("POST /api/contact", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("returns 400 on invalid JSON", async () => {
    const req = new Request("http://localhost/api/contact", {
      method: "POST",
      body: "{bad json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 400 with fieldErrors on invalid payload", async () => {
    const req = new Request("http://localhost/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "A",
        email: "bad",
        subject: "inscripcion",
        message: "short",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.ok).toBe(false);
    expect(data.fieldErrors).toBeDefined();
  });

  it("returns 200 silently when honeypot is filled", async () => {
    const req = new Request("http://localhost/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Bot",
        email: "bot@example.com",
        subject: "inscripcion",
        message: "Mensaje de prueba suficientemente largo.",
        website: "https://spam.example.com",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
  });

  it("returns 503 when SMTP credentials are not configured", async () => {
    const req = new Request("http://localhost/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Carlos Gómez",
        email: "carlos@example.com",
        phone: "+58 412 0000000",
        subject: "inscripcion",
        message: "Quiero información para entrenar velocidad en la tarde.",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.ok).toBe(false);
  });
});
