import "@fontsource/anton/400.css";
import "@fontsource-variable/onest";
import "./copa.css";
import type { Metadata, Viewport } from "next";

// Layout raíz propio: aquí hay nombres de menores, así que no se cargan los
// anuncios ni los scripts de terceros del sitio público.
export const metadata: Metadata = {
  metadataBase: new URL("https://aguidom.me"),
  title: { default: "Copa Trueno · Atletismo en Portuguesa", template: "%s · Copa Trueno" },
  description: "Liga de atletismo en Portuguesa: tres fechas, ranking, récords y gran final. Organiza Club Aguidom.",
  icons: { icon: "/copa/logo.svg" },
};
export const viewport: Viewport = { themeColor: "#0b0e08" };

export default function CopaLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
