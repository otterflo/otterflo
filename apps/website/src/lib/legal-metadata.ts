import type { Metadata } from "next";
import type { LegalDoc } from "@/lib/legal";
import { ogImage, site } from "@/lib/site";

export function legalMetadata(doc: LegalDoc, pathname: string): Metadata {
  const title = `${doc.title} | ${site.name}`;
  const description = doc.leadText ?? site.description;
  return {
    title,
    description,
    alternates: { canonical: pathname },
    openGraph: { type: "article", siteName: site.name, title, description, url: pathname, images: [ogImage] },
    twitter: { card: "summary_large_image", title, description, images: [ogImage] },
  };
}
