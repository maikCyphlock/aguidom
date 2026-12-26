import type { Metadata } from "next";
import { EMAIL, PHONE, WHATSAPP_URL } from "@/consts/club";

export const metadata: Metadata = {
  title: "Privacidad",
  description: "Qué datos guarda el Club Aguidom, para qué los usa y cómo pedir que los borremos.",
};

const sections = [
  {
    title: "Qué guardamos",
    items: [
      "Del representante: nombre, teléfono y, si escribe por el formulario, su correo y su mensaje.",
      "Del atleta: nombre, fecha de nacimiento si nos la das, y su plan.",
      "De los pagos: monto, fecha, referencia y la foto del comprobante.",
      "De WhatsApp: los mensajes entre tú y el club, y el nombre de tu perfil. Las fotos, audios y documentos se quedan en WhatsApp y dejan de verse aquí a los pocos días, salvo los que el club guarde porque hacen falta.",
    ],
  },
  {
    title: "Para qué los usamos",
    items: [
      "Responderte y coordinar la inscripción y las clases de prueba.",
      "Llevar las mensualidades y confirmar los pagos.",
      "Avisarte sobre tu mensualidad o sobre el club.",
      "No vendemos tus datos.",
    ],
  },
  {
    title: "Quién los ve",
    items: [
      "Los administradores del club.",
      "Los servicios que usamos para funcionar: Meta (WhatsApp), Amazon Web Services y Vercel (sistema y web), Cloudflare (protección del formulario) y nuestro proveedor de correo.",
      "Esta web usa medición de visitas de Vercel y anuncios de Google, que puede usar cookies.",
    ],
  },
  {
    title: "Menores de edad",
    items: [
      "Muchos atletas son menores. Sus datos los entrega su representante, que puede pedir verlos, corregirlos o borrarlos.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="container mx-auto max-w-3xl px-6 py-20 text-white lg:py-28">
      <h1 className="font-spartan text-5xl font-black uppercase leading-none tracking-tighter md:text-6xl">
        Privacidad
      </h1>
      <p className="mt-6 text-lg leading-relaxed text-white/70">
        Qué datos guarda el Club Aguidom y qué puedes pedirnos.
      </p>

      {sections.map(({ title, items }) => (
        <section key={title} className="mt-12">
          <h2 className="font-spartan text-2xl font-bold">{title}</h2>
          <ul className="mt-4 list-disc space-y-3 pl-5 leading-relaxed text-white/70 marker:text-orange-400">
            {items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}

      <section id="borrar" className="mt-12 scroll-mt-24 rounded-2xl border border-orange-500/30 p-6">
        <h2 className="font-spartan text-2xl font-bold">Borrar tus datos</h2>
        <p className="mt-4 leading-relaxed text-white/70">
          Escríbenos a{" "}
          <a href={`mailto:${EMAIL}?subject=Borrar%20mis%20datos`} className="text-orange-400 underline">
            {EMAIL}
          </a>{" "}
          o por{" "}
          <a href={WHATSAPP_URL.split("?")[0]} target="_blank" rel="noopener noreferrer" className="text-orange-400 underline">
            WhatsApp al {PHONE}
          </a>{" "}
          con tu nombre y tu teléfono. Confirmaremos que eres tú antes de borrar. Podemos conservar el registro de los
          pagos ya hechos si hace falta para las cuentas del club.
        </p>
      </section>

      <p className="mt-12 text-sm text-white/50">Última actualización: 25 de diciembre de 2026</p>
    </main>
  );
}
