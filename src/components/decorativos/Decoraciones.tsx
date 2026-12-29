import * as React from "react";
import "./decorativos.css";

/** Decoraciones animadas del Club Aguidom. Todas son adorno: aria-hidden y sin capturar clics. */

export type DecoProps = {
  className?: string;
  style?: React.CSSProperties;
  /** 1 = normal, 2 = el doble de rápido */
  velocidad?: number;
};

const LIMA = "var(--aguidom-lima,#7fa824)";
const CLARO = "var(--aguidom-lima-claro,#9ecc30)";
const TINTA = "var(--aguidom-tinta,#12160d)";
const ALERTA = "var(--aguidom-alerta,#d94e18)";
const TINTE = "var(--aguidom-suave,#f4f6ef)";
const PALETA = [LIMA, CLARO, TINTA, ALERTA];

const dur = (s: number, v = 1) => `${s / v}s`;
const uid = (id: string) => id.replace(/:/g, "");

function Lienzo({ className = "", style, children, ...svg }: React.SVGProps<SVGSVGElement>) {
  return (
    <svg className={`agd ${className}`} style={style} aria-hidden="true" focusable="false" {...svg}>
      {children}
    </svg>
  );
}

/** Franja que se repite a lo ancho sin deformarse. */
function Franja({ alto, paso, segundos, velocidad, className, style, children }:
  DecoProps & { alto: number; paso: number; segundos: number; children: React.ReactNode }) {
  return (
    <Lienzo className={className} style={{ width: "100%", height: alto, ...style }}>
      <g className="agd-flujo" style={{ "--paso": `-${paso}px`, animationDuration: dur(segundos, velocidad) } as React.CSSProperties}>
        {/* 40 copias cubren pantallas de hasta 4600px */}
        {Array.from({ length: Math.ceil(4600 / paso) }, (_, i) => (
          <g key={i} transform={`translate(${i * paso} 0)`}>{children}</g>
        ))}
      </g>
    </Lienzo>
  );
}

/** Separador de secciones: carriles de pista en movimiento. */
export function CarrilesPista(p: DecoProps) {
  return (
    <Franja {...p} alto={48} paso={120} segundos={2.4}>
      <rect width="121" height="48" fill={LIMA} />
      {[12, 24, 36].map((y, i) => (
        <path key={y} d={`M${i * 18} ${y}h60`} stroke="#fff" strokeWidth="2.5" strokeLinecap="round" opacity=".8" />
      ))}
    </Franja>
  );
}

/** Separador de secciones: dos olas. Cambia `color` al fondo de la sección que sigue. */
export function Olas({ color = LIMA, ...p }: DecoProps & { color?: string }) {
  const ola = (y: number) => `M0 ${y}q40-18 80 0t80 0V60H0Z`;
  return (
    <div className={p.className} style={{ position: "relative", height: 60, ...p.style }}>
      <Franja velocidad={p.velocidad} alto={60} paso={160} segundos={7} style={{ position: "absolute", inset: 0 }}>
        <path d={ola(24)} fill={color} opacity=".35" />
      </Franja>
      <Franja velocidad={p.velocidad} alto={60} paso={160} segundos={4} style={{ position: "absolute", inset: 0 }}>
        <path d={ola(36)} fill={color} />
      </Franja>
    </div>
  );
}

/** Banderines de competencia para la parte de arriba de una sección o tarjeta. */
export function Banderines({ velocidad, className, style }: DecoProps) {
  return (
    <Lienzo className={className} style={{ width: "100%", height: 46, ...style }}>
      {Array.from({ length: 58 }, (_, i) => (
        <svg key={i} x={i * 80} width="80" height="46" viewBox="0 0 80 46" overflow="visible">
          <path d="M0 4Q40 16 80 4" fill="none" stroke={TINTA} strokeWidth="2" />
          {[14, 40, 66].map((x, j) => (
            <path key={x} className="agd-mece" d={`M${x - 9} ${j === 1 ? 10 : 8}h18l-9 24Z`} fill={PALETA[(i * 3 + j) % 4]}
              style={{ animationDuration: dur(1.4, velocidad), animationDelay: `-${(i * 3 + j) * 0.23}s` }} />
          ))}
        </svg>
      ))}
    </Lienzo>
  );
}

/** Lluvia de confeti para celebrar (pago verificado, medalla). Ponlo en absoluto sobre el contenido. */
export function Confeti({ cantidad = 28, velocidad, className, style }: DecoProps & { cantidad?: number }) {
  return (
    <Lienzo className={className} style={{ width: "100%", height: "100%", ...style }} viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice">
      {Array.from({ length: cantidad }, (_, i) => {
        const x = (i * 73) % 200, t = 2.2 + ((i * 7) % 10) / 6;
        return (
          <g key={i} className="agd-cae" style={{ animationDuration: dur(t, velocidad), animationDelay: `-${(i * 0.61) % t}s` }}>
            <rect className="agd-gira" x={x} y="0" width={i % 3 ? 4 : 7} height={i % 3 ? 9 : 7} rx={i % 3 ? 1 : 3.5}
              fill={PALETA[i % 4]} style={{ animationDuration: dur(1 + (i % 4) * 0.4, velocidad) }} />
          </g>
        );
      })}
    </Lienzo>
  );
}

/** Destellos para resaltar un precio, un título o un logro. */
export function Destellos({ color = CLARO, velocidad, className, style }: DecoProps & { color?: string }) {
  const puntos = [[18, 24, 1], [78, 12, 0.6], [86, 66, 0.9], [30, 80, 0.55], [56, 46, 0.4]];
  return (
    <Lienzo className={className} style={{ width: 100, height: 100, ...style }} viewBox="0 0 100 100">
      {puntos.map(([x, y, k], i) => (
        <g key={i} transform={`translate(${x} ${y}) scale(${k})`}>
          <path className="agd-brilla" d="M0-14Q2-2 14 0Q2 2 0 14Q-2 2-14 0Q-2-2 0-14Z" fill={color}
            style={{ animationDuration: dur(2.4, velocidad), animationDelay: `-${i * 0.53}s` }} />
        </g>
      ))}
    </Lienzo>
  );
}

/** Rayas de velocidad para poner detrás de un atleta, foto o botón. */
export function Velocidad({ color = CLARO, velocidad, className, style }: DecoProps & { color?: string }) {
  return (
    <Lienzo className={className} style={{ width: 160, height: 90, ...style }} viewBox="0 0 160 90">
      {[[60, 12, 40], [30, 28, 70], [70, 44, 55], [40, 62, 80], [66, 78, 36]].map(([x, y, w], i) => (
        <path key={y} className="agd-raya" d={`M${x} ${y}h${w}`} stroke={color} strokeWidth={i % 2 ? 5 : 3} strokeLinecap="round"
          style={{ animationDuration: dur(0.9 + (i % 3) * 0.25, velocidad), animationDelay: `-${i * 0.31}s` }} />
      ))}
    </Lienzo>
  );
}

/** Curva de pista para una esquina, con corredores de luz. Gírala con `esquina`. */
export function CurvaPista({ esquina = "abajo-izquierda", velocidad, className, style }:
  DecoProps & { esquina?: "abajo-izquierda" | "abajo-derecha" | "arriba-izquierda" | "arriba-derecha" }) {
  const sx = esquina.endsWith("derecha") ? -1 : 1, sy = esquina.startsWith("arriba") ? -1 : 1;
  return (
    <Lienzo className={className} style={{ width: 220, height: 220, transform: `scale(${sx},${sy})`, ...style }} viewBox="0 0 200 200">
      {[180, 150, 120, 90].map((r, i) => {
        const d = `M0 ${200 - r}A${r} ${r} 0 0 1 ${r} 200`;
        return (
          <g key={r} fill="none" strokeLinecap="round">
            <path d={d} stroke={i % 2 ? CLARO : LIMA} strokeWidth="22" opacity={0.9 - i * 0.12} />
            <path className="agd-orbita" d={d} pathLength={100} stroke="#fff" strokeWidth="6" strokeDasharray="12 88"
              style={{ animationDuration: dur(2.2 + i * 0.5, velocidad), animationDelay: `-${i * 0.7}s` }} />
          </g>
        );
      })}
    </Lienzo>
  );
}

/** Cinta de meta con texto que corre. */
export function CintaMeta({ texto = "CLUB AGUIDOM", fondo = TINTA, color = TINTE, velocidad, className, style }:
  DecoProps & { texto?: string; fondo?: string; color?: string }) {
  const id = uid(React.useId());
  const paso = Math.max(160, texto.length * 17 + 80);
  return (
    <Franja alto={44} paso={paso} segundos={paso / 55} velocidad={velocidad} className={className} style={style}>
      <pattern id={`${id}c`} width="16" height="16" patternUnits="userSpaceOnUse">
        <path d="M0 0h8v8H0zM8 8h8v8H8z" fill={color} />
      </pattern>
      <rect width={paso + 1} height="44" fill={fondo} />
      <rect x="0" y="6" width="32" height="32" fill={`url(#${id}c)`} />
      <text x="56" y="29" fill={color} fontSize="19" fontWeight="800" letterSpacing="2"
        style={{ fontFamily: "var(--font-archivo), sans-serif", fontStretch: "112%" }}
        textLength={paso - 80} lengthAdjust="spacingAndGlyphs">{texto}</text>
    </Franja>
  );
}
