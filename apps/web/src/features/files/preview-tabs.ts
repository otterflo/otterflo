import { isBoolean, useStoredState } from "@/lib/local-storage";

/**
 * "Open in preview tabs" (Settings › Account), on this device: a single click in the
 * side panel opens a file in the preview tab (./tabs.ts). Off, everything opened sticks.
 */
export const PREVIEW_TABS_KEY = "otterflo.files.preview-tabs";

export function usePreviewTabs(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useStoredState(PREVIEW_TABS_KEY, true, isBoolean);
  return [on, (next: boolean) => setOn(next)];
}
