import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";
import { loadLegalDoc } from "@/lib/legal";
import { legalMetadata } from "@/lib/legal-metadata";

export async function generateMetadata(): Promise<Metadata> {
  return legalMetadata(await loadLegalDoc("terms"), "/terms");
}

export default async function TermsPage() {
  const doc = await loadLegalDoc("terms");
  return <LegalPage doc={doc} related={{ href: "/privacy", label: "Privacy Policy" }} />;
}
