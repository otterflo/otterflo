import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";
import { loadLegalDoc } from "@/lib/legal";
import { legalMetadata } from "@/lib/legal-metadata";

export async function generateMetadata(): Promise<Metadata> {
  return legalMetadata(await loadLegalDoc("privacy"), "/privacy");
}

export default async function PrivacyPage() {
  const doc = await loadLegalDoc("privacy");
  return <LegalPage doc={doc} related={{ href: "/terms", label: "Terms of Service" }} />;
}
