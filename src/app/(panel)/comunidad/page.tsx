import "../pagos/portal.css";
import type { Metadata } from "next";
import Community from "@/components/portal/Community";

export const metadata: Metadata = {
  title: "Comunidad | Club Aguidom",
  description: "Avisos y actividades para las familias del club.",
  robots: { index: false },
};

export default function CommunityPage() {
  return <Community />;
}
