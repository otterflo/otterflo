import { api } from "@/lib/api";
import type { Effort } from "@/lib/effort";
import type { View } from "@/lib/theme/view";

/** A person's own settings (`GET`/`PATCH /v1/me/settings`). Older servers leave `defaultEffort` and `view` out. */
export interface MeSettings {
  suggestToColleagues: boolean;
  /** Their default effort for the built-in agent's runs (contracts/model-routing.md); null: the workspace's. */
  defaultEffort?: Effort | null;
  /** `detailed` while they have "More detail" on. Screens read it from `me` (lib/theme/view.ts). */
  view?: View;
}

export type MeSettingsInput = Partial<{ suggestToColleagues: boolean; defaultEffort: Effort | null; view: View }>;

export const meSettingsKey = ["me", "settings"] as const;

export const meSettingsQuery = () => ({
  queryKey: meSettingsKey,
  queryFn: () => api.request<MeSettings>("GET", "/v1/me/settings"),
});

export const saveMeSettings = (input: MeSettingsInput) => api.request<MeSettings>("PATCH", "/v1/me/settings", input);
