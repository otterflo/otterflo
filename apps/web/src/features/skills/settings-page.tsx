import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Segmented } from "@otterflo/ui/components/segmented";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { GithubIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError, ManagersNote, SettingsCard, SettingsPage, SettingsRow, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";
import { skillSettingsQuery, skillsClient, useSkillsSettle } from "./api";
import { skillsAt } from "./routes";
import type { SkillMode, SkillSettings, SkillSettingsPatch } from "./types";

/*
 * Settings › Skills: whether agents may make and improve skills and offer to save a chat as one,
 * whether their changes save at once or ask first (for the workspace and each team folder), and which
 * ways skills come in from outside. Owners and admins change them, members read them.
 */

const MODES: readonly { value: SkillMode; label: string }[] = [
  { value: "auto", label: "Save it" },
  { value: "ask", label: "Ask first" },
];

/** A team folder's mode: its own row, else the default (`auto`). */
export function teamMode(settings: Pick<SkillSettings, "teams">, teamId: string): SkillMode {
  return settings.teams.find((team) => team.teamId === teamId)?.mode ?? "auto";
}

export function SkillSettingsPage() {
  const { workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const settings = useQuery(skillSettingsQuery(workspace.id));
  const teams = useQuery(teamsQuery(workspace.id));
  const settle = useSkillsSettle(workspace.id);
  const change = useMutation({
    mutationFn: (patch: SkillSettingsPatch) => skillsClient().patchSettings(workspace.id, patch),
    onError: (error) => toast.error("Couldn't change it", { description: error.message }),
    onSettled: settle,
  });
  const data = settings.data;
  const busy = !manage || change.isPending;
  const modes = MODES.map((mode) => ({ ...mode, disabled: busy }));

  return (
    <SettingsPage title="Skills" description={
        <>
          Skills tell agents how to do one kind of job. People write them, and agents make and improve them too.{" "}
          <Link {...skillsAt.page()} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
            See the skills
          </Link>
        </>
      }>
      {settings.isPending ? (
        <SkeletonRows rows={5} />
      ) : !data ? (
        <LoadError error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <>
          {manage ? null : <ManagersNote />}
          <SettingsSection title="Agents">
            <SettingsCard>
              <SettingsRow label="Agents can make and improve skills" description="After using a skill, an agent may add a step or a check. Off: people's own skills work as always." controlWidth="auto" htmlFor="skills-agents-save">
                <Switch id="skills-agents-save" checked={data.agentsSave} disabled={busy} onCheckedChange={(agentsSave) => change.mutate({ agentsSave })} />
              </SettingsRow>
              <SettingsRow label="Offer to save chats as skills" description="When a kind of job comes up again, the agent offers to save how it was done. A person always says yes." controlWidth="auto" htmlFor="skills-offer">
                <Switch id="skills-offer" checked={data.offerToSave} disabled={busy} onCheckedChange={(offerToSave) => change.mutate({ offerToSave })} />
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title="When agents change skills" aside="Owners and admins choose, per team folder">
            <SettingsCard>
              <SettingsRow label={workspace.name} description="Skills for everyone, in How we work" controlWidth="auto">
                <Segmented label={`When agents change ${workspace.name}'s skills`} value={data.workspaceMode} items={modes} onChange={(workspaceMode) => change.mutate({ workspaceMode })} />
              </SettingsRow>
              {(teams.data ?? [])
                .slice()
                .sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral))
                .map((team) => (
                  <SettingsRow key={team.id} label={team.name} icon={<TeamFolderSquare team={team} size={20} />} description={team.isGeneral ? "Everyone, clients included" : undefined} controlWidth="auto">
                    <Segmented
                      label={`When agents change ${team.name}'s skills`}
                      value={teamMode(data, team.id)}
                      items={modes}
                      onChange={(mode) => change.mutate({ teams: [{ teamId: team.id, mode }] })}
                    />
                  </SettingsRow>
                ))}
            </SettingsCard>
            <p className="px-1 text-[13px] leading-[18px] text-muted-foreground">
              Save it: changes land at once, and can be undone. Ask first: they wait in the Guide and the Inbox for someone who can edit the folder. People's own changes never ask, and an agent that read a web page or mail always asks before changing a shared skill.
            </p>
          </SettingsSection>

          <SettingsSection title="Imports">
            <SettingsCard>
              <SettingsRow label="From GitHub" description="A repository's skill folders, copied in and checked before agents get them" icon={GithubIcon} controlWidth="auto" htmlFor="skills-github">
                <Switch id="skills-github" checked={data.imports.github} disabled={busy} onCheckedChange={(github) => change.mutate({ imports: { ...data.imports, github } })} />
              </SettingsRow>
              <SettingsRow label="Uploads" description="A folder with a SKILL.md, or a .zip, from someone's computer" icon={Upload04Icon} controlWidth="auto" htmlFor="skills-upload">
                <Switch id="skills-upload" checked={data.imports.upload} disabled={busy} onCheckedChange={(upload) => change.mutate({ imports: { ...data.imports, upload } })} />
              </SettingsRow>
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title="Rules">
            <p className="px-1 text-[13px] leading-[18px] text-muted-foreground">
              What agents may do with skills is in{" "}
              <Link {...at.settings("agent-rules")} className="rounded-sm text-link outline-none hover:underline focus-visible:underline">
                Agent rules
              </Link>
              : Use skills, Make and improve skills, and Delete skills (which asks by default).
            </p>
          </SettingsSection>
        </>
      )}
    </SettingsPage>
  );
}
