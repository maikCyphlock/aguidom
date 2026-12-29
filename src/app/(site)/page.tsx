import type { Metadata } from "next";
import { Archivo } from "next/font/google";

import { Landing } from "@/components/landing/Landing";
import { ContactForm } from "@/components/ContactForm";
import { Sponsor } from "@/components/Sponsor";
import { Footer } from "@/components/Footer";

const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
});

// La portada anuncia la próxima práctica: el HTML se renueva cada cinco minutos.
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Club Aguidom | Atletismo en Acarigua, Portuguesa · 25 Años",
  description:
    "El club de atletismo más antiguo de Acarigua-Araure, Portuguesa. Entrenamiento de pista en velocidad y fondo para niños y jóvenes. 25 años formando campeones.",
  openGraph: {
    title: "Club Aguidom | Atletismo en Acarigua, Portuguesa · 25 Años",
    description:
      "El único club de atletismo de pista en Acarigua-Araure. 25 años formando atletas en velocidad y fondo. Estadio José Antonio Páez, Portuguesa.",
    url: "https://aguidom.me",
  },
};

export default function Home() {
  return (
    <div className={archivo.variable}>
      <main>
        <Landing />
        <ContactForm />
        <Sponsor />
      </main>
      <Footer />
    </div>
  );
}
