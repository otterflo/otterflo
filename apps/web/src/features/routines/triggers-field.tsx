import { Button } from "@otterflo/ui/components/button";
import { HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { TRIGGER_ICONS } from "./bits";
import { localTimeZone } from "./cron";
import { Problem } from "./editor-parts";
import { PluginPicker, PluginTriggerCard } from "./plugin-editor";
import { FILE_ICON, TRIGGER_TITLES, TriggerEditor } from "./trigger-editors";
import { MAX_TRIGGERS, newTrigger, type TriggerDraft } from "./triggers";

const ADDS: readonly { kind: "schedule" | "event" | "webhook" | "github"; icon: IconSvgElement }[] = [
  { kind: "schedule", icon: TRIGGER_ICONS.schedule },
  { kind: "event", icon: FILE_ICON },
  { kind: "webhook", icon: TRIGGER_ICONS.webhook },
  { kind: "github", icon: TRIGGER_ICONS.github },
];
/** There is at most one of these. */
const ONCE: readonly TriggerDraft["kind"][] = ["webhook", "github"];

/** What starts a routine, each with its editor, and how to add another: on its page and in its settings. */
export function TriggersField({
  triggers,
  folder,
  action,
  tried,
  problem,
  onChange,
}: {
  triggers: readonly TriggerDraft[];
  /** Its folder. Null while none is picked: some of them need one. */
  folder: { teamId: string; projectId: string | null; name: string } | null;
  action: "chat" | "task";
  /** The person tried to save: say what's wrong with each. */
  tried: boolean;
  /** What's wrong with all of them together. */
  problem?: string;
  onChange: (triggers: TriggerDraft[]) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const isFull = triggers.length >= MAX_TRIGGERS;
  const change = (next: TriggerDraft) => onChange(triggers.map((trigger) => (trigger.key === next.key ? next : trigger)));
  const remove = (key: string) => onChange(triggers.filter((trigger) => trigger.key !== key));
  const add = (kind: (typeof ADDS)[number]["kind"]) => {
    const planned = triggers.find((trigger) => trigger.kind === "schedule");
    onChange([...triggers, newTrigger(kind, planned?.kind === "schedule" ? planned.schedule.timeZone : localTimeZone())]);
  };

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {triggers.map((trigger) => {
        // Each of them can go but the last: something has to start it.
        const onRemove = triggers.length > 1 ? () => remove(trigger.key) : undefined;
        return trigger.kind === "plugin" ? (
          <PluginTriggerCard key={trigger.key} workspaceId={workspace.id} draft={trigger} folder={folder} action={action} showProblem={tried} onChange={change} onRemove={onRemove} />
        ) : (
          <TriggerEditor key={trigger.key} draft={trigger} folderName={folder?.name ?? "this folder"} showProblem={tried} onChange={change} onRemove={onRemove} />
        );
      })}
      <Problem>{problem}</Problem>
      <div role="group" aria-label="Another way to start it" className="flex flex-wrap items-center gap-1.5 pt-1">
        <span className="mr-1 text-sm text-muted-foreground">{isFull ? `A routine starts in ${MAX_TRIGGERS} ways at most` : "Add"}</span>
        {isFull ? null : (
          <>
            {ADDS.map(({ kind, icon }) => (
              <Button key={kind} variant="secondary" disabled={ONCE.includes(kind) && triggers.some((trigger) => trigger.kind === kind)} onClick={() => add(kind)}>
                <HugeiconsIcon icon={icon} strokeWidth={1.75} data-icon="inline-start" />
                {TRIGGER_TITLES[kind]}
              </Button>
            ))}
            <PluginPicker workspaceId={workspace.id} folder={folder} action={action} disabled={!folder} onPick={(picked) => onChange([...triggers, picked])} />
          </>
        )}
      </div>
    </div>
  );
}
