"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useAdmin } from "./AdminApp";
import type { Message } from "./api";
import { expired, openFile } from "./media";
import { Icon, type IconName } from "./ui";

export type Entry = { id: string; at: string; icon?: IconName; body: string; message?: Message };

const STATUS: Record<Message["status"], string> = {
  received: "", queued: "Enviando", sending: "Enviando", sent: "Enviado", delivered: "Entregado", read: "Leído", failed: "No se envió",
};

type Props = { m: Message; joined: boolean; last: boolean; fresh: boolean; onGrow: () => void; onKeep: (m: Message) => void };

export default function Bubble({ m, joined, last, fresh, onGrow, onKeep }: Props) {
  const time = new Date(m.at).toLocaleTimeString("es-VE", { hour: "numeric", minute: "2-digit" });
  const keepable = m.kind !== "text" && m.kind !== "sticker" && !m.id.startsWith("out-") && m.status !== "failed" && !expired(m);
  return (
    <li className="chat__item" data-out={!m.inbound} data-joined={joined} data-last={last} data-fresh={fresh} data-kind={m.kind}>
      <div className="chat__bubble">
        <span className="adm-sr">{m.inbound ? "Te escribió:" : "Escribiste:"}</span>
        {m.kind !== "text" && <Attached m={m} onGrow={onGrow} />}
        {m.body && <p className="chat__text">{linked(m.body)}</p>}
        <span className="chat__meta" data-status={m.status}>
          <time dateTime={m.at}>{time}</time>
          {!m.inbound && (m.status === "failed" ? <strong>{STATUS.failed}</strong> : <Ticks status={m.status} />)}
        </span>
      </div>
      {keepable && (
        <button className="chat__keep" aria-pressed={m.kept} aria-label={m.kept ? "Guardado. Dejar de conservar" : "Guardar para que no se borre"} title={m.kept ? "Guardado" : "Guardar"} onClick={() => onKeep(m)}><Icon name="keep" /></button>
      )}
      {m.reaction && <span className="chat__reaction"><span className="adm-sr">Reaccionó: </span>{m.reaction}</span>}
    </li>
  );
}

const Ticks = ({ status }: { status: Message["status"] }) => (
  <svg className="chat__ticks" viewBox="0 0 20 12" role="img" aria-label={STATUS[status]}>
    {status === "queued" || status === "sending"
      ? <path d="M10 1.5a4.500 4.500 0 1 1-.01 0M10 3.800V6l1.500 1" />
      : <><path d="m2 6.500 3 3L11.500 3" />{status !== "sent" && <path d="m8.500 9 .5.500L15.500 3" />}</>}
  </svg>
);

const linked = (body: string): ReactNode[] =>
  body.split(/(https?:\/\/[^\s]+)/).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part));

const NAMES = { image: "Foto", video: "Video", audio: "Audio", document: "Documento", sticker: "Sticker", text: "" };

/** Trae el archivo cuando `want` es verdadero y da una dirección local para mostrarlo. */
function useFile(m: Message, want: boolean) {
  const { db } = useAdmin();
  const [file, setFile] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!want) return;
    let url = "";
    let current = true;
    setError("");
    openFile(db, m).then(
      (blob) => { if (current) { url = URL.createObjectURL(blob); setFile({ blob, url }); } },
      (e: Error) => { if (current) setError(e.message); },
    );
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
    // Solo cambia de archivo si cambia el mensaje, no cada vez que se recarga la lista.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, m.id, want]);
  return { file, error };
}

function Attached({ m, onGrow }: { m: Message; onGrow: () => void }) {
  if (m.status === "failed" || expired(m)) {
    return <span className="chat__gone"><Icon name={m.kind === "audio" ? "mic" : m.kind === "document" ? "clip" : "image"} />{NAMES[m.kind]}{m.status === "failed" ? "" : ", ya no está disponible"}</span>;
  }
  if (m.kind === "audio") return <Voice m={m} />;
  if (m.kind === "document") return <Document m={m} />;
  return <Picture m={m} onGrow={onGrow} />;
}

const Problem = ({ text, onRetry }: { text: string; onRetry: () => void }) => (
  <button className="chat__gone" onClick={onRetry}><Icon name="alert" /><span>{text} <u>Reintentar</u></span></button>
);

/** Fotos y stickers se cargan al verse; los videos, al tocarlos, porque pesan. */
function Picture({ m, onGrow }: { m: Message; onGrow: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const [want, setWant] = useState(false);
  const { file, error } = useFile(m, want);
  const video = m.kind === "video";

  useEffect(() => {
    if (video || !box.current) return;
    const seen = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { setWant(true); seen.disconnect(); } }, { rootMargin: "200px" });
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [video]);

  if (error) return <Problem text={error} onRetry={() => { setWant(false); setTimeout(() => setWant(true)); }} />;
  return (
    <div className="chat__picture" data-ready={Boolean(file)} ref={box}>
      {!file && (video && !want
        ? <button className="chat__play" aria-label="Ver video" onClick={() => setWant(true)}><Icon name="play" /></button>
        : <span className="ag-spinner" role="status" aria-label="Cargando" />)}
      {file && video && <video src={file.url} controls autoPlay playsInline onLoadedMetadata={onGrow} />}
      {file && m.kind === "sticker" && <img src={file.url} alt="Sticker" onLoad={onGrow} />}
      {file && m.kind === "image" && (
        <>
          <button className="chat__zoom" aria-label="Ver foto en grande" onClick={() => viewer.current?.showModal()}><img src={file.url} alt={m.body || "Foto"} onLoad={onGrow} /></button>
          <dialog ref={viewer} className="chat__viewer" aria-label="Foto" onClick={(e) => { if (e.target === e.currentTarget) viewer.current?.close(); }}>
            <img src={file.url} alt={m.body || "Foto"} />
            <div>
              <a className="ag-button" href={file.url} download="foto.jpg"><Icon name="down" />Descargar</a>
              <button className="ag-button" onClick={() => viewer.current?.close()}>Cerrar</button>
            </div>
          </dialog>
        </>
      )}
    </div>
  );
}

function Document({ m }: { m: Message }) {
  const { db } = useAdmin();
  const [state, setState] = useState<"idle" | "busy" | string>("idle");
  const save = async () => {
    setState("busy");
    try {
      const url = URL.createObjectURL(await openFile(db, m));
      Object.assign(document.createElement("a"), { href: url, download: m.file_name ?? "documento" }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState("idle");
    } catch (error) { setState((error as Error).message); }
  };
  if (state !== "idle" && state !== "busy") return <Problem text={state} onRetry={save} />;
  return (
    <button className="chat__file" onClick={save} disabled={state === "busy"}>
      <span className="chat__file-type">{(m.file_name?.split(".").pop() ?? "").slice(0, 4).toUpperCase() || "DOC"}</span>
      <span className="chat__file-name">{m.file_name ?? "Documento"}</span>
      {state === "busy" ? <span className="ag-spinner" /> : <Icon name="down" />}
    </button>
  );
}

const BARS = 32;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Altura de cada barra según el volumen. Si el navegador no puede leerlo, quedan parejas. */
async function waveform(blob: Blob): Promise<{ bars: number[]; seconds: number } | null> {
  const context = new OfflineAudioContext(1, 1, 16_000);
  const sound = await context.decodeAudioData(await blob.arrayBuffer()).catch(() => null);
  if (!sound) return null;
  const wave = sound.getChannelData(0);
  const step = Math.max(1, Math.floor(wave.length / BARS));
  const bars = Array.from({ length: BARS }, (_, i) => {
    let sum = 0;
    for (let k = i * step; k < (i + 1) * step && k < wave.length; k++) sum += wave[k] ** 2;
    return Math.sqrt(sum / step);
  });
  const top = Math.max(...bars, 0.001);
  return { bars: bars.map((b) => b / top), seconds: sound.duration };
}

const RATES = [1, 1.5, 2];

function Voice({ m }: { m: Message }) {
  const [want, setWant] = useState(m.id.startsWith("out-"));
  const { file, error } = useFile(m, want);
  const [wave, setWave] = useState<Awaited<ReturnType<typeof waveform>>>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [rate, setRate] = useState(0);
  const audio = useRef<HTMLAudioElement>(null);
  const start = useRef(false);

  useEffect(() => { if (file) void waveform(file.blob).then(setWave); }, [file]);
  useEffect(() => { if (file && start.current) { start.current = false; void audio.current?.play(); } }, [file]);
  useEffect(() => { if (audio.current) audio.current.playbackRate = RATES[rate]; }, [rate, file]);

  if (error) return <Problem text={error} onRetry={() => { setWant(false); setTimeout(() => { start.current = true; setWant(true); }); }} />;
  const seconds = wave?.seconds ?? 0;
  const toggle = () => {
    if (!file) { start.current = true; setWant(true); return; }
    if (playing) audio.current?.pause(); else void audio.current?.play();
  };
  return (
    <div className="chat__voice">
      <button className="chat__play" aria-label={playing ? "Pausar" : "Escuchar"} onClick={toggle}>
        {want && !file ? <span className="ag-spinner" /> : <Icon name={playing ? "pause" : "play"} />}
      </button>
      <div className="chat__wave">
        <span aria-hidden="true">{Array.from({ length: BARS }, (_, i) => <i key={i} data-on={seconds > 0 && i / BARS < at / seconds} style={{ blockSize: `${Math.max(14, (wave?.bars[i] ?? 0.3) * 100)}%` }} />)}</span>
        {seconds > 0 && <input type="range" aria-label="Avanzar" min={0} max={seconds} step={0.1} value={Math.min(at, seconds)} onChange={(e) => { if (audio.current) audio.current.currentTime = Number(e.target.value); setAt(Number(e.target.value)); }} />}
      </div>
      {playing || at > 0
        ? <button className="chat__rate" aria-label={`Velocidad ${RATES[rate]}`} onClick={() => setRate((r) => (r + 1) % RATES.length)}>{String(RATES[rate]).replace(".", ",")}×</button>
        : <small>{seconds > 0 ? clock(seconds) : <Icon name="mic" />}</small>}
      {file && <audio ref={audio} src={file.url} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setAt(0)} onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)} />}
    </div>
  );
}
