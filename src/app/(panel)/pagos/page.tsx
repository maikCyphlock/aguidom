import "./portal.css";
import type { Metadata } from "next";
import Portal from "@/components/portal/Portal";

export const metadata: Metadata = {
  title: "Tus pagos | Club Aguidom",
  description: "Sube el comprobante y mira hasta cuándo está al día tu atleta.",
};

export default function PortalPage() {
  return <Portal />;
}
