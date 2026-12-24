import "@fontsource-variable/archivo/wdth.css";
import "./kit.css";
import "./panel.css";
import type { Metadata } from "next";

// Layout raíz propio: aquí hay datos de menores y de pagos, así que no se
// cargan los anuncios ni los scripts de terceros del sitio público.
export const metadata: Metadata = {
  title: "Panel | Club Aguidom",
  robots: { index: false, follow: false },
};

export default function PanelLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" data-theme="light">
      <body>{children}</body>
    </html>
  );
}
