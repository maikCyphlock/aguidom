"use client";

import { type ClipboardEvent, useEffect, useRef, useState } from "react";
import { useAdmin } from "./AdminApp";
import { ask } from "./api";
import { ACCEPT_DOCUMENTS, type Attachment, type Recorder, prepare, record } from "./media";
import { Icon } from "./ui";
import { type Suggestion, manualLink } from "./whatsapp";

export type Outgoing = { body: string; template: Suggestion | null; file?: Attachment };

const DAY = 24 * 60 * 60 * 1000;
const MAX_SECONDS = 240;

/** Con WhatsApp conectado envía desde aquí; si no, lo abre con el texto y pregunta si se envió. */
export default function Composer({ phone, suggestion, onSend, onNote }: { phone: string; suggestion: Suggestion | null; onSend: (out: Outgoing) => Promise<void>; onNote: () => void }) {
  const { db, data, busy, act } = useAdmin();
  const [draft, setDraft] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [file, setFile] = useState<(Attachment & { url: string }) | null>(null);
  const [recorder, setRecorder] = useState<Recorder | null>(null);
  const [problem, setProblem] = useState("");
  const menu = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const inboundAt = data.conversations.find((c) => c.phone === phone)?.last_inbound_at;
  const recent = Boolean(inboundAt && Date.now() - Date.parse(inboundAt) < DAY);
  // Mientras no se escriba nada, sigue a la sugerencia. Si te acaban de escribir, se contesta desde cero.
  const suggested = recent ? "" : suggestion?.body ?? "";
  const body = draft ?? suggested;
  const template = suggestion && body === suggestion.body && data.templates.find((t) => t.key === suggestion.key && t.meta_name) ? suggestion : null;
  const direct = data.connected && (recent || template !== null);
  const files = data.connected && recent;

  // La caja crece con el texto, sin barra hasta llegar al tope.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.blockSize = "auto";
    el.style.blockSize = `${el.scrollHeight}px`;
  }, [body, asking, recorder]);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  useEffect(() => () => recorder?.cancel(), [recorder]);

  const attempt = async (work: () => Promise<void>) => {
    setProblem("");
    try { await work(); } catch (error) { setProblem((error as Error).message); }
  };
  const choose = (picked?: File) => picked && attempt(async () => {
    const ready = await prepare(picked);
    setFile({ ...ready, url: URL.createObjectURL(ready.file) });
    box.current?.focus();
  });
  const send = () => {
    if (!body.trim() && !file) return;
    const out = { body: body.trim(), template: file ? null : template, file: file ?? undefined };
    setDraft("");
    setFile(null);
    void attempt(() => onSend(out));
  };
  const paste = (event: ClipboardEvent) => {
    const image = Array.from(event.clipboardData.files).find((f) => f.type.startsWith("image/"));
    if (files && image) { event.preventDefault(); void choose(image); }
  };

  if (asking) {
    return (
      <div className="adm-ask chat__ask" role="group" aria-label="¿Enviaste el mensaje?">
        <strong>¿Enviaste el mensaje?</strong>
        <div className="adm-actions adm-actions--fill">
          <button className="ag-button" onClick={() => setAsking(false)}>No</button>
          <button className="ag-button ag-button--primary" disabled={busy} onClick={async () => {
            if (await act(() => ask(db.rpc("log_manual_message", { p_phone: phone, p_body: body })), "Anotado en su historia")) { setAsking(false); setDraft(""); }
          }}>Sí</button>
        </div>
      </div>
    );
  }

  return (
    <div className="chat__composer">
      {problem && <p className="chat__problem" role="alert"><Icon name="alert" />{problem}</p>}
      {data.connected && !direct && body.trim() && <p className="chat__hint">Hace más de 24 horas que no te escribe, así que este va desde tu teléfono.</p>}
      {recorder
        ? <Recording recorder={recorder} onCancel={() => setRecorder(null)}
            onDone={() => attempt(async () => { const voice = await recorder.stop(); setRecorder(null); await onSend({ body: "", template: null, file: voice }); })} />
        : (
          <div className="chat__bar">
            <button className="ag-button ag-button--icon" aria-label="Agregar" popoverTarget={`add-${phone}`}><Icon name="plus" /></button>
            <div id={`add-${phone}`} popover="auto" className="chat__menu" ref={menu} onClick={() => menu.current?.hidePopover()}>
              {files && (
                <>
                  <label className="ag-row"><Icon name="image" />Foto o video<input className="adm-sr" type="file" accept="image/*,video/mp4,video/3gpp" onClick={(e) => e.stopPropagation()} onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; menu.current?.hidePopover(); }} /></label>
                  <label className="ag-row"><Icon name="clip" />Documento<input className="adm-sr" type="file" accept={ACCEPT_DOCUMENTS} onClick={(e) => e.stopPropagation()} onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; menu.current?.hidePopover(); }} /></label>
                </>
              )}
              <button className="ag-row" onClick={onNote}><Icon name="edit" />Nota privada</button>
            </div>
            <div className="chat__field">
              {file && (
                <div className="chat__attached">
                  {file.kind === "image" ? <img src={file.url} alt="Foto elegida" /> : <span><Icon name={file.kind === "video" ? "play" : "clip"} />{file.name}</span>}
                  <button aria-label="Quitar archivo" onClick={() => setFile(null)}><Icon name="x" /></button>
                </div>
              )}
              <textarea ref={box} rows={1} aria-label="Mensaje" placeholder={file ? "Agrega un texto" : "Mensaje"} maxLength={file ? 1000 : 4000} value={body} onChange={(e) => setDraft(e.target.value)} onPaste={paste}
                onKeyDown={(e) => {
                  // En computadora, Enter envía. En el teléfono, baja de línea.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && direct && matchMedia("(pointer: fine)").matches) { e.preventDefault(); send(); }
                }} />
            </div>
            {!body.trim() && !file && files
              ? <button className="ag-button ag-button--icon ag-button--primary" aria-label="Grabar nota de voz" onClick={() => attempt(async () => setRecorder(await record()))}><Icon name="mic" /></button>
              : direct || !body.trim()
                ? <button className="ag-button ag-button--icon ag-button--primary" aria-label="Enviar" disabled={!body.trim() && !file} onClick={send}><Icon name="send" /></button>
                : <a className="ag-button ag-button--primary" href={manualLink(phone, body)} target="_blank" rel="noopener" onClick={() => setAsking(true)}>Abrir WhatsApp</a>}
          </div>
        )}
    </div>
  );
}

function Recording({ recorder, onCancel, onDone }: { recorder: Recorder; onCancel: () => void; onDone: () => void }) {
  const [seconds, setSeconds] = useState(0);
  const [sending, setSending] = useState(false);
  const done = () => { if (!sending) { setSending(true); onDone(); } };
  useEffect(() => {
    const from = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 250);
    return () => clearInterval(timer);
  }, [recorder]);
  // Al llegar al tope se detiene sola y se envía lo grabado.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (seconds >= MAX_SECONDS) done(); }, [seconds]);
  return (
    <div className="chat__bar chat__bar--recording">
      <button className="ag-button ag-button--icon" aria-label="Descartar" onClick={onCancel}><Icon name="x" /></button>
      <span className="chat__live" role="timer"><i />Grabando {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
      <button className="ag-button ag-button--icon ag-button--primary" aria-label="Enviar nota de voz" disabled={sending} onClick={done}><Icon name="send" /></button>
    </div>
  );
}
