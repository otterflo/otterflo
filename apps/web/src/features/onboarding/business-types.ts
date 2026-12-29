/** The kinds of company the API knows (contracts/onboarding.md): each suggests its own team folders. */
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

/** The order the API gives colors to teams without one. */
export const TEAM_COLOR_ORDER: readonly TeamColor[] = ["indigo", "violet", "magenta", "red", "orange"];
