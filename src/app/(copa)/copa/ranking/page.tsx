import type { Metadata } from "next";
import Ranking from "@/components/copa/Ranking";

export const metadata: Metadata = { title: "Ranking y récords" };

export default function Page() {
  return <Ranking />;
}
