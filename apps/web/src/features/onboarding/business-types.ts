/**
 * Business types (contracts/onboarding.md): what the lookup says a company is, what the plain
 * form offers, and the teams each suggests on the next step, for W55's "5 teams, next step".
 */
import type { TeamColor } from "@/lib/api/types";
import type { BusinessType } from "./types";

export const BUSINESS_TYPES: ReadonlyArray<{ value: BusinessType; label: string }> = [
  { value: "software", label: "Software" },
  { value: "agency", label: "Agency" },
  { value: "ecommerce", label: "Online store" },
  { value: "healthcare", label: "Healthcare" },
  { value: "services", label: "Professional services" },
  { value: "nonprofit", label: "Nonprofit" },
  { value: "education", label: "Education" },
  { value: "other", label: "Other" },
];

export function businessTypeLabel(value: string): string {
  return BUSINESS_TYPES.find((type) => type.value === value)?.label ?? "Other";
}

/** The teams switched on for each type, in the contract's table. */
const TEAMS: Record<BusinessType, string[]> = {
  software: ["Development", "Product", "Marketing", "Sales", "Support"],
  agency: ["Client services", "Delivery", "Design", "Marketing", "Sales"],
  ecommerce: ["Operations", "Marketing", "Customer support", "Product", "Finance"],
  healthcare: ["Operations", "Patient support", "Marketing", "Finance", "Compliance"],
  services: ["Delivery", "Sales", "Marketing", "Operations", "Finance"],
  nonprofit: ["Programs", "Fundraising", "Communications", "Operations", "Finance"],
  education: ["Programs", "Admissions", "Marketing", "Operations", "Finance"],
  other: ["Operations", "Sales", "Marketing", "Support", "Finance"],
};

/** The order the API gives colours to teams without one. */
export const TEAM_COLOR_ORDER: readonly TeamColor[] = ["indigo", "violet", "magenta", "red", "orange"];

/** The teams a type will suggest, with the colours they'll most likely get. */
export function teamsFor(type: BusinessType): Array<{ name: string; color: TeamColor }> {
  return (TEAMS[type] ?? TEAMS.other).map((name, index) => ({ name, color: TEAM_COLOR_ORDER[index % TEAM_COLOR_ORDER.length]! }));
}
