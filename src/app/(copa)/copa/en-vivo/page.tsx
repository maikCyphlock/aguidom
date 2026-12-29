import type { Metadata } from "next";
import Live from "@/components/copa/Live";

export const metadata: Metadata = { title: "En vivo", robots: { index: false } };

export default function Page() {
  return <Live />;
}
