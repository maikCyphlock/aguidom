import { type Backend, type Kind, type Message, ask } from "./api";

/** Tope por archivo: lo que el servidor acepta en un solo envío. */
export const MAX_UPLOAD = 4 * 1024 * 1024;
const DAY = 864e5;

/** Meta conserva 7 días lo que llega y 30 lo que se envía. */
export const expired = (m: Message) => !m.kept && Date.now() - Date.parse(m.at) > (m.inbound ? 7 : 30) * DAY;

// Lo ya abierto no se vuelve a pedir mientras el panel siga abierto.
const files = new Map<string, Promise<Blob>>();
export const keepFile = (messageId: string, file: Blob) => { files.set(messageId, Promise.resolve(file)); };

export function openFile(db: Backend, m: Message): Promise<Blob> {
  let file = files.get(m.id);
  if (!file) {
    file = download(db, m);
    files.set(m.id, file);
    file.catch(() => files.delete(m.id));
  }
  return file;
}

async function download(db: Backend, m: Message): Promise<Blob> {
  if (m.kept) {
    const text = atob(await ask<string>(db.rpc("read_kept_media", { p_message_id: m.id })));
    return new Blob([Uint8Array.from(text, (c) => c.charCodeAt(0))], { type: safeType(m) });
  }
  const ticket = await ask<string>(db.rpc("open_media", { p_message_id: m.id }));
  const parts: ArrayBuffer[] = [];
  let have = 0;
  let total = 1;
  while (have < total) {
    const response = await fetch("/api/whatsapp/archivo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket, from: have }) });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "No pudimos abrir el archivo.");
    const part = await response.arrayBuffer();
    if (part.byteLength === 0) throw new Error("No pudimos abrir el archivo.");
    total = Number(response.headers.get("x-total"));
    have += part.byteLength;
    parts.push(part);
  }
  return new Blob(parts, { type: safeType(m) });
}

const MAX_KEPT = 1024 * 1024;

/** Conserva el archivo en la base, para que no venza, o deja de conservarlo. */
export async function toggleKept(db: Backend, m: Message) {
  if (m.kept) return ask(db.rpc("keep_media", { p_message_id: m.id }));
  let file = await openFile(db, m);
  if (m.kind === "image" && file.size > 300_000) file = await shrink(file);
  if (file.size > MAX_KEPT) throw new Error("Pesa más de 1 MB. Descárgalo a tu teléfono.");
  const url = await new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(new Error("No pudimos guardar el archivo."));
    reader.readAsDataURL(file);
  });
  return ask(db.rpc("keep_media", { p_message_id: m.id, p_base64: url.slice(url.indexOf(",") + 1) }));
}

/** Un documento ajeno se descarga, nunca se abre como página. */
function safeType({ kind, mime }: Message) {
  const type = (mime ?? "").split(";")[0].trim();
  return kind !== "document" && type.startsWith(kind === "sticker" ? "image/" : `${kind}/`) && !type.includes("svg") ? type : "application/octet-stream";
}

export type Attachment = { kind: Kind; mime: string; name: string; file: Blob };

const DOCUMENTS: Record<string, string> = {
  pdf: "application/pdf", txt: "text/plain", doc: "application/msword", xls: "application/vnd.ms-excel", ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
export const ACCEPT_DOCUMENTS = Object.keys(DOCUMENTS).map((e) => `.${e}`).join(",");

/** Prepara lo elegido como WhatsApp lo acepta. Las fotos se achican. */
export async function prepare(file: File): Promise<Attachment> {
  if (file.type.startsWith("image/")) return { kind: "image", mime: "image/jpeg", name: "foto.jpg", file: await shrink(file) };
  if (file.size > MAX_UPLOAD) throw new Error("Ese archivo pesa más de 4 MB. Envíalo desde tu teléfono.");
  if (file.type.startsWith("video/")) {
    if (!["video/mp4", "video/3gpp"].includes(file.type)) throw new Error("WhatsApp solo acepta videos MP4.");
    return { kind: "video", mime: file.type, name: file.name, file };
  }
  const mime = DOCUMENTS[file.name.split(".").pop()?.toLowerCase() ?? ""];
  if (!mime) throw new Error("WhatsApp no acepta ese tipo de archivo. Prueba con un PDF.");
  return { kind: "document", mime, name: file.name, file };
}

async function shrink(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("No pudimos leer esa foto. Prueba con otra."); });
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const pen = canvas.getContext("2d")!;
  // El JPEG no tiene transparencia: sin fondo, saldría negro.
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("No pudimos leer esa foto. Prueba con otra."))), "image/jpeg", 0.82));
}

export type Recorder = { stop: () => Promise<Attachment>; cancel: () => void };

/** Graba una nota de voz. A 16 kbps, cuatro minutos pesan menos de los 512 KB que WhatsApp reproduce directo. */
export async function record(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
    .catch(() => { throw new Error("Permite el micrófono en el navegador para grabar."); });
  const mimeType = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 16_000 });
  const parts: Blob[] = [];
  recorder.ondataavailable = (e) => { parts.push(e.data); };
  const release = () => stream.getTracks().forEach((t) => t.stop());
  recorder.start();
  return {
    cancel: () => { recorder.stop(); release(); },
    stop: () => new Promise((done, fail) => {
      recorder.onstop = async () => {
        release();
        try {
          const raw = new Blob(parts);
          if (mimeType === "audio/mp4") return done({ kind: "audio", mime: "audio/mp4", name: "audio.m4a", file: raw });
          const bytes = new Uint8Array(await raw.arrayBuffer());
          const ogg = mimeType?.startsWith("audio/webm") ? webmToOgg(bytes) : bytes;
          done({ kind: "audio", mime: "audio/ogg; codecs=opus", name: "voz.ogg", file: new Blob([ogg as BlobPart], { type: "audio/ogg" }) });
        } catch (error) { fail(error); }
      };
      recorder.stop();
    }),
  };
}

// Chrome graba Opus dentro de WebM y WhatsApp lo pide dentro de Ogg. El sonido no se
// toca: solo se cambia el envoltorio.

const PARENTS = new Set([0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0]);

function readWebm(bytes: Uint8Array) {
  let head: Uint8Array | null = null;
  const packets: Uint8Array[] = [];
  const walk = (at: number, end: number) => {
    while (at < end) {
      const idSize = Math.clz32(bytes[at]) - 23;
      let id = 0;
      for (let i = 0; i < idSize; i++) id = id * 256 + bytes[at + i];
      at += idSize;
      const width = Math.clz32(bytes[at]) - 23;
      if (width > 8 || at + width > end) return;
      let size = bytes[at] & (0xff >> width);
      let unknown = size === 0xff >> width;
      for (let i = 1; i < width; i++) { size = size * 256 + bytes[at + i]; unknown &&= bytes[at + i] === 0xff; }
      at += width;
      // Grabado en vivo, un grupo puede no decir cuánto mide: se sigue leyendo adentro.
      if (PARENTS.has(id)) { if (unknown) continue; walk(at, Math.min(end, at + size)); }
      else if (id === 0x63a2) head = bytes.slice(at, at + size);
      else if (id === 0xa3 || id === 0xa1) packets.push(bytes.subarray(at + 4, at + size)); // pista, tiempo y marcas: 4 bytes
      at += size;
    }
  };
  walk(0, bytes.length);
  return { head: head as Uint8Array | null, packets };
}

/** Muestras a 48 kHz de un paquete Opus, según su primer byte (RFC 6716). */
function samples(packet: Uint8Array) {
  const config = packet[0] >> 3;
  const frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
  const code = packet[0] & 3;
  return frame * (code === 0 ? 1 : code === 3 ? packet[1] & 63 : 2);
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i << 24;
  for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
  return c >>> 0;
});

export function webmToOgg(webm: Uint8Array): Uint8Array {
  const { head, packets } = readWebm(webm);
  if (!head || packets.length === 0) throw new Error("No se grabó nada. Intenta de nuevo.");
  head[9] = 1; // WhatsApp pide un solo canal.
  const serial = Math.floor(Math.random() * 2 ** 32);
  const pages: Uint8Array[] = [];
  const page = (chunk: Uint8Array[], position: number, flags: number) => {
    const lacing = chunk.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]);
    const out = new Uint8Array(27 + lacing.length + chunk.reduce((n, p) => n + p.length, 0));
    const view = new DataView(out.buffer);
    out.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
    view.setBigUint64(6, BigInt(position), true);
    view.setUint32(14, serial, true);
    view.setUint32(18, pages.length, true);
    out[26] = lacing.length;
    out.set(lacing, 27);
    let at = 27 + lacing.length;
    for (const p of chunk) { out.set(p, at); at += p.length; }
    let crc = 0;
    out.forEach((byte) => { crc = ((crc << 8) ^ CRC[(crc >>> 24) ^ byte]) >>> 0; });
    view.setUint32(22, crc, true);
    pages.push(out);
  };
  page([head], 0, 2);
  page([new TextEncoder().encode("OpusTags\u0007\0\0\0aguidom\0\0\0\0")], 0, 0);
  let position = 0;
  for (let i = 0; i < packets.length; i += 25) {
    const chunk = packets.slice(i, i + 25);
    for (const p of chunk) position += samples(p);
    page(chunk, position, i + 25 >= packets.length ? 4 : 0);
  }
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pages) { out.set(p, at); at += p.length; }
  return out;
}
