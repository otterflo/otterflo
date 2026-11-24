/**
 * Between the lookup and the workspace (W55, W63): the lookup's findings as cards, and what
 * `POST /v1/onboarding/company` gets once the person confirms (contracts/onboarding.md, "Company").
 */
import { env } from "@/env";
import { normalizeHex } from "./brand";
import { keptFindings, type FindingsDraft } from "./findings";
import type { BusinessType, CompanyInput, Finding, FindingValue, Lookup, LookupFindings } from "./types";

/** An API path such as `/v1/onboarding/lookups/…/logo` as a URL the page can load. */
export function apiUrl(path: string): string {
  return /^https?:\/\//.test(path) ? path : `${env.apiUrl.replace(/\/+$/, "")}${path}`;
}

/** "51–200 people · Portland, OR". */
export function enrichmentText(enrichment: NonNullable<LookupFindings["enrichment"]>): string {
  return [enrichment.size ? `${enrichment.size} people` : null, enrichment.location, enrichment.industry].filter(Boolean).join(" · ");
}

/** The cards W55 shows, in the boards' order. A finding the lookup didn't make has no card. */
export function findingsFromLookup(findings: LookupFindings | null): Finding[] {
  if (!findings) return [];
  const cards: Finding[] = [];
  if (findings.name) {
    cards.push({ kind: "name", value: { kind: "name", name: findings.name.value, shortName: findings.name.short }, source: findings.name.source });
  }
  if (findings.logo) {
    cards.push({ kind: "logo", value: { kind: "logo", choice: { from: "lookup" }, previewUrl: apiUrl(findings.logo.preview) }, source: findings.logo.source });
  }
  const colours = findings.colors.map((color) => normalizeHex(color.hex)).filter((hex): hex is string => Boolean(hex));
  if (colours.length > 0) {
    const accent = normalizeHex(findings.colors.find((color) => color.role === "accent")?.hex ?? "") ?? colours[0]!;
    cards.push({ kind: "colours", value: { kind: "colours", colours, accent }, source: findings.colors[0]!.source });
  }
  if (findings.businessType) {
    cards.push({
      kind: "business_type",
      value: { kind: "business_type", value: findings.businessType.value, label: findings.businessType.label },
      source: findings.businessType.source,
    });
  }
  if (findings.description) {
    cards.push({ kind: "description", value: { kind: "description", value: findings.description.value }, source: findings.description.source });
  }
  if (findings.enrichment) {
    const text = enrichmentText(findings.enrichment);
    if (text) cards.push({ kind: "enrichment", value: { kind: "enrichment", text }, source: findings.enrichment.source });
  }
  return cards;
}

function valueOf<K extends FindingValue["kind"]>(kept: readonly Finding[], kind: K): Extract<FindingValue, { kind: K }> | null {
  const finding = kept.find((item) => item.value.kind === kind);
  return finding ? (finding.value as Extract<FindingValue, { kind: K }>) : null;
}

/**
 * The confirm body: what the person kept, with their edits. A removed name falls back to the
 * domain (the workspace needs one); a removed description is sent as null, a removed "Size and
 * place" as `enrichment: false`; the accent goes first in `colors`.
 */
export function companyInput(lookup: Lookup, findings: readonly Finding[], draft: FindingsDraft): CompanyInput {
  const kept = keptFindings(findings, draft);
  const name = valueOf(kept, "name");
  const logo = valueOf(kept, "logo");
  const colours = valueOf(kept, "colours");
  const business = valueOf(kept, "business_type");
  const description = valueOf(kept, "description");
  const fallback = lookup.domain ?? "Workspace";
  const fullName = name?.name.trim() || fallback;
  const input: CompanyInput = {
    lookupId: lookup.id,
    name: fullName.slice(0, 100),
    shortName: (name?.shortName.trim() || fullName).slice(0, 64),
    description: description ? description.value.trim() || null : null,
    colors: colours ? accentFirst(colours.colours, colours.accent) : [],
    logo: logo ? logo.choice : null,
    tools: (lookup.findings?.tools ?? []).map((tool) => tool.id),
    enrichment: kept.some((finding) => finding.kind === "enrichment"),
  };
  if (business) input.businessType = business.value;
  return input;
}

/** The colours with the accent first, at most six (the API's limit). */
export function accentFirst(colours: readonly string[], accent: string): string[] {
  const hex = normalizeHex(accent);
  const rest = colours.map((colour) => normalizeHex(colour)).filter((colour): colour is string => Boolean(colour) && colour !== hex);
  return (hex ? [hex, ...rest] : rest).slice(0, 6);
}

/** The plain form's body (W63, Start blank): no lookup. */
export function plainCompanyInput(form: { name: string; accent: string; businessType: BusinessType; logo: { data: string; mediaType: string } | null }): CompanyInput {
  const name = form.name.trim();
  const input: CompanyInput = { name: name.slice(0, 100), businessType: form.businessType, logo: form.logo };
  const accent = normalizeHex(form.accent);
  if (accent) input.colors = [accent];
  return input;
}

/** Why the plain form can't be sent yet, or null. */
export function plainNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name your company.";
  if (trimmed.length > 100) return "Use at most 100 characters.";
  return null;
}

/** Logos the API takes from a dropped file (contracts/onboarding.md: at most 1 MB). */
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"] as const;

export function logoFileProblem(file: { type: string; size: number }): string | null {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) return "Use a PNG, JPEG, WebP, GIF or SVG.";
  if (file.size > 1024 * 1024) return "Use a logo under 1 MB.";
  return null;
}

/** A dropped logo as the API takes it: base64 without the data URL's prefix. */
export async function logoFromFile(file: File): Promise<{ data: string; mediaType: string; previewUrl: string }> {
  const buffer = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < buffer.length; index += 0x8000) binary += String.fromCharCode(...buffer.subarray(index, index + 0x8000));
  return { data: btoa(binary), mediaType: file.type, previewUrl: URL.createObjectURL(file) };
}
