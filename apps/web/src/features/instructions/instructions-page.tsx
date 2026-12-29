import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError, SettingsPage, SettingsSection } from "@/features/settings/settings-page";
import { instructionLayersQuery } from "./api";
import { LayerCard } from "./layer-card";
import { SuggestDialog, type SuggestTarget } from "./suggest-dialog";
import { TeamInstructionsSection } from "./team-instructions";

/**
 * Settings › Agent instructions (contracts/agents-anywhere.md, "Instructions", "Screens"): what
 * every agent reads before it works in the workspace, in three layers. The workspace's, which
 * owners and admins change and members suggest changes to; each team's, its folder's AGENTS.md;
 * and the person's own. Agents read them in Otterflo's runs, in people's own terminals and on
 * their Macs (the generated AGENTS.md).
 */
export function InstructionsPage() {
  const { workspace } = useActiveWorkspace();
  const layers = useQuery(instructionLayersQuery(workspace.id));
  const manage = canManageWorkspace(workspace.role);
  const [suggesting, setSuggesting] = useState<SuggestTarget | null>(null);
  const shared = layers.data?.workspace;

  return (
    <SettingsPage
      title="Agent instructions"
      description={
        <>
          What every agent reads before it works here: in Otterflo's runs, in your own terminal and on your computer. People read and edit it on the{" "}
          <Link {...at.guide()} className="text-link hover:underline">
            Guide
          </Link>
          .
        </>
      }
    >
      {layers.isError ? (
        <LoadError error={layers.error} onRetry={() => void layers.refetch()} />
      ) : (
        <SettingsSection title="Instructions for every agent" aside={manage ? "Owners and admins change them" : "Owners and admins change them; suggest a change for their approval"}>
          <LayerCard
            workspaceId={workspace.id}
            scope="workspace"
            layer={shared}
            canEdit={manage}
            onSuggest={shared ? () => setSuggesting({ scope: "workspace", team: null, content: shared.content, version: shared.version }) : undefined}
          />
        </SettingsSection>
      )}
      <SettingsSection title="Your team folders' notes" aside="Each team folder's AGENTS.md, changed in Files">
        <TeamInstructionsSection workspaceId={workspace.id} />
      </SettingsSection>
      {layers.isError ? null : (
        <SettingsSection title="Only for you" aside="Your own agents read these; nobody else's do">
          <LayerCard workspaceId={workspace.id} scope="personal" layer={layers.data?.personal} canEdit />
        </SettingsSection>
      )}
      <SuggestDialog workspaceId={workspace.id} target={suggesting} onClose={() => setSuggesting(null)} />
    </SettingsPage>
  );
}
