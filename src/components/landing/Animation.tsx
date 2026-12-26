"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Animación de atletismo de la portada. El video se descarga solo al acercarse,
 * se detiene al salir de la pantalla y no arranca solo si la persona pidió
 * menos movimiento. Debajo queda el primer cuadro como imagen.
 */
export function Animation() {
  const video = useRef<HTMLVideoElement>(null);
  const pausedByUser = useRef(false);
  const [playing, setPlaying] = useState(false);

  const play = () => {
    const el = video.current;
    if (!el) return;
    if (!el.src) {
      el.src = window.matchMedia("(min-width: 768px)").matches
        ? "/landing/atletismo.mp4"
        : "/landing/atletismo-telefono.mp4";
    }
    // El navegador puede negarse (ahorro de batería): queda la imagen y el botón.
    el.play().catch(() => {});
  };

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    pausedByUser.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) el.pause();
        else if (!pausedByUser.current) play();
      },
      { threshold: 0.25 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const toggle = () => {
    pausedByUser.current = playing;
    if (playing) video.current?.pause();
    else play();
  };

  return (
    <div className="relative aspect-[4/5] overflow-hidden rounded-[30px] bg-lima md:aspect-video">
      <picture>
        <source media="(min-width: 768px)" srcSet="/landing/atletismo.webp" />
        <img
          src="/landing/atletismo-telefono.webp"
          alt="Animación de tres niños atletas: una sale corriendo, otra hace salto triple y otro lanza la bala"
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
        />
      </picture>
      <video
        ref={video}
        muted
        loop
        playsInline
        preload="none"
        aria-hidden
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        className="absolute inset-0 h-full w-full object-cover"
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pausar la animación" : "Reproducir la animación"}
        className="absolute bottom-4 right-4 grid h-12 w-12 place-items-center rounded-full bg-[#050604]/75 text-[#f4f6ef] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#050604]"
      >
        <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
          <path d={playing ? "M6 4h4v16H6zM14 4h4v16h-4z" : "M7 4l13 8-13 8z"} />
        </svg>
      </button>
    </div>
  );
}
