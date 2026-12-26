import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createHmac } from "node:crypto";

const calls: [string, Record<string, unknown>][] = [];
let claimed: unknown[] = [];
let failRpc = false;
let ticket: string | null = null;
mock.module("@/lib/backend", () => ({
  serverBackend: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args]);
      return failRpc ? { data: null, error: { message: "caída" } } : { data: name === "claim_message" ? claimed : name === "read_media_ticket" ? ticket : null, error: null };
    },
  }),
}));

const { GET, POST } = await import("@/app/api/whatsapp/route");
const archive = (await import("@/app/api/whatsapp/archivo/route")).POST;
const send = (await import("@/app/api/whatsapp/enviar/route")).POST;
const realFetch = globalThis.fetch;
const ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  calls.length = 0; claimed = []; failRpc = false; ticket = null;
  Object.assign(process.env, { WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "55", WHATSAPP_APP_SECRET: "s", WHATSAPP_VERIFY_TOKEN: "v" });
});
afterEach(() => { globalThis.fetch = realFetch; });

const payload = (value: object, phoneId = "55") => ({ entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneId }, ...value } }] }] });
const hook = (body: object, secret = "s") => {
  const text = JSON.stringify(body);
  return POST(new Request("http://x/api/whatsapp", { method: "POST", body: text, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(text).digest("hex")}` } }));
};
const deliver = () => send(new Request("http://x", { method: "POST", body: JSON.stringify({ id: ID }) }));
const text = { id: "wa1", from: "584125550101", timestamp: "1798236000", type: "text", text: { body: "Hola" } };

test("Meta verifica la dirección solo con la palabra correcta", async () => {
  const ask = (token: string) => GET(new Request(`http://x/?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=77`));
  expect(await ask("v").text()).toBe("77");
  expect(ask("otra").status).toBe(403);
});

test("sin firma válida no guarda nada", async () => {
  expect((await hook(payload({ messages: [text] }), "otra")).status).toBe(401);
  expect(calls).toEqual([]);
});

test("guarda el mensaje con el nombre de quien escribe", async () => {
  const contacts = [{ wa_id: "584125550101", profile: { name: "Nora" } }];
  expect((await hook(payload({ contacts, messages: [text] }))).status).toBe(200);
  expect(calls).toEqual([["receive_message", { p_external_id: "wa1", p_phone: "584125550101", p_name: "Nora", p_body: "Hola", p_at: "2026-12-25T22:00:00.000Z", p_kind: "text", p_media_id: null, p_mime: null, p_file_name: null }]]);
});

test("ignora otro número y pega las reacciones a su mensaje", async () => {
  await hook(payload({ messages: [text] }, "99"));
  await hook(payload({ messages: [{ ...text, type: "reaction", reaction: { message_id: "out1", emoji: "👍" } }] }));
  expect(calls).toEqual([["react_message", { p_external_id: "out1", p_emoji: "👍" }]]);
});

test("una foto se anota con su texto", async () => {
  await hook(payload({ messages: [{ ...text, type: "image", text: undefined, image: { id: "m1", mime_type: "image/jpeg", caption: "Mi pago" } }] }));
  expect(calls[0][1]).toMatchObject({ p_body: "Mi pago", p_kind: "image", p_media_id: "m1", p_mime: "image/jpeg" });
});

test("si la base falla, Meta tiene que repetir el aviso", async () => {
  failRpc = true;
  expect((await hook(payload({ messages: [text] }))).status).toBe(500);
});

test("envía lo que estaba en cola y guarda su id", async () => {
  claimed = [{ phone: "584125550101", body: "Hola", template: null, params: [] }];
  let sent: unknown;
  globalThis.fetch = (async (_url: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return Response.json({ messages: [{ id: "out1" }] }); }) as unknown as typeof fetch;
  expect((await deliver()).status).toBe(200);
  expect(sent).toMatchObject({ to: "584125550101", type: "text", text: { body: "Hola" } });
  expect(calls[1]).toEqual(["finish_message", { p_id: ID, p_external_id: "out1", p_error: null, p_media_id: null }]);
});

test("una plantilla lleva sus datos en orden", async () => {
  claimed = [{ phone: "1234567", body: "x", template: "recordatorio", params: ["María", "Ana"] }];
  let sent: { template?: unknown } = {};
  globalThis.fetch = (async (_url: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return Response.json({ messages: [{ id: "o" }] }); }) as unknown as typeof fetch;
  await deliver();
  expect(sent.template).toEqual({ name: "recordatorio", language: { code: "es" }, components: [{ type: "body", parameters: [{ type: "text", text: "María" }, { type: "text", text: "Ana" }] }] });
});

test("si ya se envió, no llama a WhatsApp", async () => {
  globalThis.fetch = (() => { throw new Error("no debía llamar"); }) as unknown as typeof fetch;
  expect((await deliver()).status).toBe(409);
});

test("un rechazo de Meta queda anotado", async () => {
  claimed = [{ phone: "1234567", body: "x", template: null, params: [] }];
  globalThis.fetch = (async () => Response.json({ error: { message: "bloqueado" } }, { status: 400 })) as unknown as typeof fetch;
  expect((await deliver()).status).toBe(502);
  expect(calls[1][1].p_error).toBe("bloqueado");
});

test("una nota de voz sube a Meta y sale como nota de voz", async () => {
  claimed = [{ phone: "1234567", body: "", template: null, params: [], kind: "audio", mime: "audio/ogg; codecs=opus", file_name: "voz.ogg" }];
  let sent: { audio?: unknown } = {};
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (url.endsWith("/media")) return Response.json({ id: "m9" });
    sent = JSON.parse(String(init.body));
    return Response.json({ messages: [{ id: "o" }] });
  }) as unknown as typeof fetch;
  const form = new FormData();
  form.set("id", ID);
  form.set("file", new Blob(["x"]), "voz.ogg");
  expect((await send(new Request("http://x", { method: "POST", body: form }))).status).toBe(200);
  expect(sent.audio).toEqual({ id: "m9", voice: true });
  expect(calls[1][1].p_media_id).toBe("m9");
});

const openFile = (from = 0) => archive(new Request("http://x", { method: "POST", body: JSON.stringify({ ticket: ID, from }) }));

test("un archivo solo se abre con permiso vigente", async () => {
  globalThis.fetch = (() => { throw new Error("no debía llamar"); }) as unknown as typeof fetch;
  expect((await openFile()).status).toBe(403);
});

test("abre el archivo de Meta sin guardarlo", async () => {
  ticket = "m1";
  globalThis.fetch = (async (url: string) => (url.includes("graph") ? Response.json({ url: "https://meta/x", file_size: 4 }) : new Response("hola"))) as unknown as typeof fetch;
  const response = await openFile();
  expect(response.headers.get("x-total")).toBe("4");
  expect(await response.text()).toBe("hola");
});

test("un archivo que Meta ya borró se dice", async () => {
  ticket = "m1";
  globalThis.fetch = (async () => Response.json({ error: {} }, { status: 400 })) as unknown as typeof fetch;
  expect((await openFile()).status).toBe(410);
});
