import { describe, expect, it, beforeEach, afterEach, mock } from "bun:test";
import { resetRateLimits } from "@/lib/rate-limit";
import { POST } from "./route";

describe("POST /api/contact", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.TURNSTILE_SECRET_KEY;
    globalThis.fetch = originalFetch;
    resetRateLimits();
  });

  afterEach(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    resetRateLimits();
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

  it("returns 400 when Turnstile is enabled and token is missing", async () => {
    process.env.TURNSTILE_SECRET_KEY = "test-secret";

    const req = new Request("http://localhost/api/contact", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "198.51.100.10",
      },
      body: JSON.stringify({
        name: "Carlos Gómez",
        email: "carlos@example.com",
        subject: "inscripcion",
        message: "Quiero información para entrenar velocidad en la tarde.",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.ok).toBe(false);
  });

  it("accepts valid Turnstile token and proceeds to SMTP check", async () => {
    process.env.TURNSTILE_SECRET_KEY = "test-secret";
    const fetchMock = mock(async () =>
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const req = new Request("http://localhost/api/contact", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": "198.51.100.20",
      },
      body: JSON.stringify({
        name: "Carlos Gómez",
        email: "carlos@example.com",
        subject: "inscripcion",
        message: "Quiero información para entrenar velocidad en la tarde.",
        turnstileToken: "valid-token-123",
      }),
    });

    const res = await POST(req);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(503);
  });

  it("returns 429 when rate limit is exceeded for the same IP", async () => {
    const makeReq = () =>
      new Request("http://localhost/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.5",
        },
        body: "{bad json",
      });

    for (let i = 0; i < 5; i++) {
      const res = await POST(makeReq());
      expect(res.status).toBe(400);
    }

    const blocked = await POST(makeReq());
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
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
