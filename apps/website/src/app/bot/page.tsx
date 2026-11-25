import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";
import { loadLegalDoc } from "@/lib/legal";
import { legalMetadata } from "@/lib/legal-metadata";

// OtterfloBot, the company lookup's crawler: its User-Agent links here. Not linked from the footer.

export async function generateMetadata(): Promise<Metadata> {
  return legalMetadata(await loadLegalDoc("bot"), "/bot");
}

export default async function BotPage() {
  const doc = await loadLegalDoc("bot");
  return <LegalPage doc={doc} related={{ href: "/privacy", label: "Privacy Policy" }} />;
}
