import { useQuery } from "@tanstack/react-query";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { workspacePlanQuery } from "./api";
import { featureAllowed } from "./features";
import type { Feature } from "./types";

/**
 * Whether the workspace in the URL has a Business feature (`GET /v1/workspaces/:id/plan`):
 * `!gated || plan.features.includes(feature)`. False until the plan is known. Nothing uses it
 * yet: Ask cards and the history of agents' edits stay on every plan.
 */
export function useFeature(feature: Feature): boolean {
  const { workspace } = useActiveWorkspace();
  const plan = useQuery(workspacePlanQuery(workspace.id));
  return featureAllowed(plan.data, feature);
}
