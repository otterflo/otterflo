import { useMemo } from "react";
import type { WorkspaceRole } from "@/lib/api/types";
import { useRunners } from "./api";
import type { Runner } from "./types";
import { whereOptions, type WhereContext, type WhereOption } from "./where";

/**
 * The places a run can go for this person, with why each can't take this run: the runners for
 * owners and admins, Otterflo cloud alone for members (they don't see runners).
 */
export function useWhereOptions(
  workspaceId: string,
  role: WorkspaceRole,
  context: WhereContext,
  options: { enabled?: boolean } = {},
): { options: WhereOption[]; runners: Runner[]; loaded: boolean } {
  const { runners, loaded } = useRunners(workspaceId, role, { enabled: options.enabled });
  const { agent, model, providers } = context;
  const list = useMemo(() => whereOptions(runners, { agent, model, providers }), [runners, agent, model, providers]);
  return { options: list, runners, loaded };
}
