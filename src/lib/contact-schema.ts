import { z } from "zod";

export const CONTACT_SUBJECTS = [
  { value: "inscripcion", label: "Inscripción / Prueba en pista" },
  { value: "informacion", label: "Información general y horarios" },
  { value: "eventos", label: "Eventos y competencias" },
  { value: "alianzas", label: "Alianzas y patrocinio" },
] as const;

export type ContactSubject = (typeof CONTACT_SUBJECTS)[number]["value"];

const subjectValues = CONTACT_SUBJECTS.map((item) => item.value) as [
  ContactSubject,
  ...ContactSubject[],
];

export const contactSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Ingresa tu nombre (mínimo 2 caracteres).")
    .max(100, "El nombre es demasiado largo."),
  email: z
    .string()
    .trim()
    .email("Ingresa un correo electrónico válido.")
    .max(150, "El correo es demasiado largo."),
  phone: z
    .string()
    .trim()
    .max(30, "El teléfono es demasiado largo.")
    .optional()
    .default(""),
  subject: z.enum(subjectValues, {
    errorMap: () => ({ message: "Selecciona un motivo de contacto." }),
  }),
  message: z
    .string()
    .trim()
    .min(10, "Cuéntanos un poco más (mínimo 10 caracteres).")
    .max(2000, "El mensaje no puede superar los 2000 caracteres."),
  website: z.string().max(200).optional().default(""),
  turnstileToken: z.string().max(2048).optional().default(""),
});

export type ContactPayload = z.infer<typeof contactSchema>;

export function getSubjectLabel(value: ContactSubject): string {
  return (
    CONTACT_SUBJECTS.find((item) => item.value === value)?.label ?? value
  );
}
