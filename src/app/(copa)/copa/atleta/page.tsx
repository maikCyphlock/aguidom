import type { Metadata } from "next";
import AthletePage from "@/components/copa/AthletePage";

export const metadata: Metadata = { title: "Ficha del atleta", robots: { index: false } };

export default function Page() {
  return <AthletePage />;
}
