/**
 * Between what was found about a company and its workspace: the findings one by one, what
 * `POST /v1/onboarding/company` gets when the person continues, and what `PATCH …/onboarding/company`
 * gets when they come back and change it (contracts/onboarding.md, "Company").
 */
import { env } from "@/env";
import { ACCENT_CHOICES, normalizeHex } from "./brand";
import { emptyFindingsDraft, keptFindings, setValue, valueOf, type FindingsDraft } from "./findings";
import type { BusinessType, CompanyChange, CompanyInput, Finding, FindingValue, Lookup, LookupFindings, OnboardingState } from "./types";

/** An API path such as `/v1/onboarding/lookups/…/logo` as a URL the page can load. */
export function apiUrl(path: string): string {
  return /^https?:\/\//.test(path) ? path : `${env.apiUrl.replace(/\/+$/, "")}${path}`;
}

/** "51–200 people · Portland, OR". */
export function enrichmentText(enrichment: NonNullable<LookupFindings["enrichment"]>): string {
  return [enrichment.size ? `${enrichment.size} people` : null, enrichment.location, enrichment.industry].filter(Boolean).join(" · ");
}

/** What a lookup found, one by one. What it didn't find isn't there. */
export function findingsFromLookup(findings: LookupFindings | null): Finding[] {
  if (!findings) return [];
  const found: Finding[] = [];
  if (findings.name) {
    found.push({ kind: "name", value: { kind: "name", name: findings.name.value, shortName: findings.name.short }, source: findings.name.source });
  }
  if (findings.logo) {
    found.push({ kind: "logo", value: { kind: "logo", choice: { from: "lookup" }, previewUrl: apiUrl(findings.logo.preview) }, source: findings.logo.source });
  }
  const colors = findings.colors.map((color) => normalizeHex(color.hex)).filter((hex): hex is string => Boolean(hex));
  if (colors.length > 0) {
    const accent = normalizeHex(findings.colors.find((color) => color.role === "accent")?.hex ?? "") ?? colors[0]!;
    found.push({ kind: "colors", value: { kind: "colors", colors, accent }, source: findings.colors[0]!.source });
  }
  if (findings.businessType) {
    found.push({
      kind: "business_type",
      value: { kind: "business_type", value: findings.businessType.value, label: findings.businessType.label },
      source: findings.businessType.source,
    });
  }
  if (findings.description) {
    found.push({ kind: "description", value: { kind: "description", value: findings.description.value }, source: findings.description.source });
  }
  if (findings.enrichment) {
    const text = enrichmentText(findings.enrichment);
    if (text) found.push({ kind: "enrichment", value: { kind: "enrichment", text }, source: findings.enrichment.source });
  }
  return found;
}

/** A company that is confirmed already, in the same shape: coming back to it shows it as it is. */
export function findingsFromCompany(company: OnboardingState["company"]): Finding[] {
  const known: Finding[] = [{ kind: "name", value: { kind: "name", name: company.name, shortName: company.shortName }, source: null }];
  // Its picture has an address of its own, so there is nothing to send unless another is picked.
  if (company.logo) known.push({ kind: "logo", value: { kind: "logo", choice: { url: company.logo.url }, previewUrl: apiUrl(company.logo.url) }, source: null });
  if (company.colors.length > 0) known.push({ kind: "colors", value: { kind: "colors", colors: company.colors, accent: company.colors[0]! }, source: null });
  if (company.description) known.push({ kind: "description", value: { kind: "description", value: company.description }, source: null });
  return known;
}

/**
 * The confirm body: what the person kept, with their edits. A removed name falls back to the
 * domain (the workspace needs one); a removed description is sent as null, a removed "Size and
 * place" as `enrichment: false`; the accent goes first in `colors`. Where no color was found, the
 * first of the ones to choose from counts, as the page shows it.
 */
export function companyInput(lookup: Lookup, findings: readonly Finding[], draft: FindingsDraft): CompanyInput {
  const kept = keptFindings(findings, draft);
  const name = valueOf(kept, "name");
  const logo = valueOf(kept, "logo");
  const colors = valueOf(kept, "colors");
  const business = valueOf(kept, "business_type");
  const removed = findings.some((finding) => finding.kind === "colors");
  const fallback = lookup.domain ?? "Workspace";
  const fullName = name?.name.trim() || fallback;
  const input: CompanyInput = {
    lookupId: lookup.id,
    name: fullName.slice(0, 100),
    shortName: (name?.shortName.trim() || fullName).slice(0, 64),
    description: valueOf(kept, "description")?.value.trim() || null,
    colors: colors ? accentFirst(colors.colors, colors.accent) : removed ? [] : [ACCENT_CHOICES[0]],
    logo: logo ? logo.choice : null,
    tools: (lookup.findings?.tools ?? []).map((tool) => tool.id),
    enrichment: kept.some((finding) => finding.kind === "enrichment"),
  };
  if (business) input.businessType = business.value;
  return input;
}

/** The colors with the accent first, at most six (the API's limit). */
export function accentFirst(colors: readonly string[], accent: string): string[] {
  const hex = normalizeHex(accent);
  const rest = colors.map((color) => normalizeHex(color)).filter((color): color is string => Boolean(color) && color !== hex);
  return (hex ? [hex, ...rest] : rest).slice(0, 6);
}

/** The body for a company without a website: no lookup, and only what was filled in. */
export function plainCompanyInput(form: {
  name: string;
  accent: string;
  colors?: readonly string[];
  businessType: BusinessType;
  logo: { data: string; mediaType: string } | null;
  shortName?: string;
  description?: string;
}): CompanyInput {
  const input: CompanyInput = { name: form.name.trim().slice(0, 100), businessType: form.businessType, logo: form.logo };
  const colors = accentFirst(form.colors ?? [], form.accent);
  if (colors.length) input.colors = colors;
  const shortName = form.shortName?.trim();
  if (shortName) input.shortName = shortName.slice(0, 64);
  const description = form.description?.trim();
  if (description) input.description = description;
  return input;
}

/** The same from the page's draft: what somebody typed for a company that has no website. */
export function blankCompanyInput(draft: FindingsDraft): CompanyInput {
  const typed = keptFindings([], draft);
  const name = valueOf(typed, "name");
  const colors = valueOf(typed, "colors");
  const logo = valueOf(typed, "logo")?.choice;
  return plainCompanyInput({
    name: name?.name ?? "",
    shortName: name?.shortName,
    description: valueOf(typed, "description")?.value,
    accent: colors?.accent ?? ACCENT_CHOICES[0],
    colors: colors?.colors,
    businessType: valueOf(typed, "business_type")?.value ?? "other",
    logo: logo && "data" in logo ? { data: logo.data, mediaType: logo.mediaType } : null,
  });
}

/** What somebody typed for a new company, as changes of one that turns out to be there already. */
export function changesOver(company: OnboardingState["company"], kept: readonly Finding[]): FindingsDraft {
  const there = findingsFromCompany(company);
  // A logo from the lookup is the company's own by now, and its kind isn't asked for on this page.
  const typed = kept.filter(({ value }) => ["name", "description", "colors"].includes(value.kind) || (value.kind === "logo" && "data" in value.choice));
  return typed.reduce((draft, { value }) => setValue(draft, there, value), emptyFindingsDraft);
}

/**
 * What changed of a company that is confirmed already, or null when nothing did. Only that is sent:
 * the API leaves the rest as it is, and refuses an empty change.
 */
export function companyChange(company: OnboardingState["company"], draft: FindingsDraft, slug?: string): CompanyChange | null {
  const kept = keptFindings(findingsFromCompany(company), draft);
  const change: CompanyChange = {};
  const name = valueOf(kept, "name");
  const fullName = name?.name.trim().slice(0, 100);
  if (fullName && fullName !== company.name) change.name = fullName;
  const shortName = name?.shortName.trim().slice(0, 64);
  if (shortName && shortName !== company.shortName) change.shortName = shortName;
  const description = valueOf(kept, "description")?.value.trim() || null;
  if (description !== company.description) change.description = description;
  const colors = valueOf(kept, "colors");
  const hexes = colors ? accentFirst(colors.colors, colors.accent) : [];
  if (hexes.join() !== company.colors.map((color) => normalizeHex(color)).join()) change.colors = hexes;
  const logo = valueOf(kept, "logo");
  if (!logo && company.logo) change.logo = null;
  else if (logo && "data" in logo.choice) change.logo = { data: logo.choice.data, mediaType: logo.choice.mediaType };
  if (slug && slug !== company.slug) change.slug = slug;
  return Object.keys(change).length ? change : null;
}

/** Why a company can't have this name, or null. */
export function plainNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Name your company.";
  if (trimmed.length > 100) return "Use at most 100 characters.";
  return null;
}

type LogoValue = Extract<FindingValue, { kind: "logo" }>;

/** Logos the API takes from a file (contracts/onboarding.md: at most 1 MB). */
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"] as const;

export function logoFileProblem(file: { type: string; size: number }): string | null {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) return "Use a PNG, JPEG, WebP, GIF or SVG.";
  if (file.size > 1024 * 1024) return "Use a logo under 1 MB.";
  return null;
}

/** A logo from a file, in base64 as the API takes it. */
export async function logoFromFile(file: File): Promise<LogoValue> {
  const buffer = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < buffer.length; index += 0x8000) binary += String.fromCharCode(...buffer.subarray(index, index + 0x8000));
  return { kind: "logo", choice: { data: btoa(binary), mediaType: file.type }, previewUrl: null };
}

/** The address the page shows a logo from: the one it was found at, or the file itself. */
export function logoPicture({ choice, previewUrl }: LogoValue): string | null {
  return "data" in choice ? `data:${choice.mediaType};base64,${choice.data}` : previewUrl;
}
