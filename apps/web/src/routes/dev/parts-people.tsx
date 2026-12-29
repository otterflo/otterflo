import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Face } from "@otterflo/ui/components/face";
import { UserMultipleIcon } from "@otterflo/ui/lib/icons";
import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { Nobody, PersonMenu, type PersonMenuProps } from "@/features/people/person-menu";
import { queryKeys } from "@/lib/api/queries";
import type { Member } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { Specimen } from "./gallery-kit";

const person = (userId: string, name: string, role: Member["role"] = "member"): Member => ({ userId, name, role, email: `${userId}@acme.example`, image: null });
const YOU = person("blake", "Blake Parker", "owner");
const PEOPLE = [YOU, person("sam", "Sam Taylor"), person("avery", "Avery Cole"), person("casey", "Casey Reed"), person("sam.t", "Sam Taylor"), person("quinn", "Quinn Foster")];
const AGENTS = [
  { id: "otterflo", name: "Otterflo" },
  { id: "claude-code", name: "Claude Code" },
  { id: "codex", name: "Codex" },
];

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: YOU.userId, name: YOU.name, email: YOU.email, image: null }, workspaces: [], activeWorkspaceId: "acme" },
  workspace: { id: "acme", name: "Acme", slug: "acme", role: "owner" },
};

/** The board's tasks by who does them. */
function Filter() {
  const [who, setWho] = React.useState<TaskAssignee | "any" | "me" | "agents" | "none">("any");
  const choices = [
    { value: "any", label: "Everyone", icon: UserMultipleIcon },
    { value: "me", label: "Me", icon: <Face name={YOU.name} size={20} aria-hidden /> },
    { value: "agents", label: "Agents", icon: <Face agent={{ name: "Agents" }} size={20} aria-hidden /> },
    { value: "none", label: "No one", icon: <Nobody /> },
  ] as const;
  const name = typeof who === "string" ? choices.find(({ value }) => value === who)!.label : who.name;
  return (
    <PersonMenu
      value={who}
      onPick={(next) => next && setWho(next)}
      first={choices}
      noOne={false}
      exclude={YOU.userId}
      trigger={
        <ChoiceButton icon={UserMultipleIcon} aria-label={`Whose tasks: ${name}`}>
          {name}
        </ChoiceButton>
      }
    />
  );
}

function Picker({ what, start, nobody, ...menu }: { what: string; start: TaskAssignee | null; nobody: string } & Pick<PersonMenuProps<never>, "agents" | "noOne" | "label" | "disabled">) {
  const [who, setWho] = React.useState(start);
  return (
    <PersonMenu
      value={who}
      onPick={setWho}
      {...menu}
      trigger={
        <ChoiceButton size="lg" icon={who?.type === "agent" ? <Face agent={{ harness: who.id, name: who.name }} size={20} aria-hidden /> : who ? <Face name={who.name} size={20} aria-hidden /> : <Nobody />} aria-label={`${what}: ${who?.name ?? nobody}`}>
          {who?.name ?? nobody}
        </ChoiceButton>
      }
    />
  );
}

/** The same menu for a filter, for who does a task, and for who checks it. Its people are made up: nothing here asks the API. */
export function PersonMenus() {
  const [client] = React.useState(() => {
    const made = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    made.setQueryData(queryKeys.members("acme"), PEOPLE);
    return made;
  });
  return (
    <QueryClientProvider client={client}>
      <ActiveWorkspaceContext value={ACTIVE}>
        <div className="flex flex-wrap items-start gap-6">
          <Specimen label="A filter">
            <Filter />
          </Specimen>
          <Specimen label="Who does it">
            <Picker what="Who does it" start={{ type: "user", id: "avery", name: "Avery Cole" }} nobody="Nobody yet" label="Assign to" agents={AGENTS} />
          </Specimen>
          <Specimen label="Who checks it">
            <Picker what="Who checks it" start={null} nobody="Nobody" noOne="Nobody" />
          </Specimen>
          <Specimen label="Someone who left">
            <Picker what="Lead" start={{ type: "user", id: "drew", name: "Drew Ellis" }} nobody="No lead" noOne="No lead" />
          </Specimen>
          <Specimen label="Off">
            <Picker what="Lead" start={{ type: "agent", id: "otterflo", name: "Otterflo" }} nobody="No lead" noOne="No lead" disabled />
          </Specimen>
        </div>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}
