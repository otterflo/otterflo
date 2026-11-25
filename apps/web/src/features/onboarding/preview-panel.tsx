import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Spinner } from "@otterflo/ui/components/spinner";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { ArrowDown01Icon, Folder01Icon, HugeiconsIcon, MagicWand01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { openWorkspace } from "@/features/workspaces/open-workspace";
import { initials } from "@/lib/api/use-workspace";
import { teamIconFor } from "@/lib/teams/team-icons";
import { BrandAvatar } from "./brand";
import { DashedArrow } from "./frame";
import type { PreviewModel } from "./preview";

/*
 * "Your workspace, fills in as you go" (W55 to W60, W63): the workspace as it will be, with the
 * steps still to come as dashed placeholders. What the person is changing on the current step
 * shows here as they change it.
 */
export function PreviewPanel({ model }: { model: PreviewModel }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return (
    <>
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold">Your workspace</h2>
        <span className="text-xs text-muted-foreground">Fills in as you go</span>
      </div>

      <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-background">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
          <BrandAvatar name={model.name || "?"} accent={model.accent} logoUrl={model.logoUrl} size={20} />
          <span className="truncate text-sm font-semibold">{model.name || "Your company"}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{model.role}</span>
        </div>

        <Section label="Files" first>
          <div className="flex h-6.5 shrink-0 items-center gap-2 px-1.5">
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
            <TeamSquare color="saffron" icon={teamIconFor({ isGeneral: true })} size={16} />
            <span className="text-sm">General</span>
          </div>
          <div className="flex h-6.5 shrink-0 items-center gap-2 pr-1.5 pl-11.5">
            <FolderGlyph dashed={model.company.state === "pending" || model.company.state === "brand_only"} />
            <span className={cn("text-sm", model.company.state === "pending" ? "text-muted-foreground" : "text-foreground")}>Company</span>
            <span className="flex-1" />
            <span className={cn("text-2xs", model.company.state === "writing" ? "text-agent-foreground" : "text-muted-foreground")}>
              {model.company.note}
            </span>
          </div>
          {model.company.files.length > 0 ? (
            <ul className="flex flex-col gap-[5px] pt-1 pr-1.5 pb-1.5 pl-17">
              {model.company.files.map((file) => (
                <li key={file.name} className="flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={cn(
                      "h-3 w-2.5 shrink-0 rounded-[2px] border",
                      file.state === "pending" || file.state === "needs_model"
                        ? "border-dashed border-border-focus"
                        : file.state === "writing"
                          ? "border-agent"
                          : "border-muted-foreground",
                    )}
                  />
                  <span
                    className={cn(
                      "text-xs",
                      file.state === "writing" ? "text-agent-foreground" : file.state === "written" ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {file.name}
                    {file.state === "needs_model" ? " · needs a model" : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {model.teams ? (
            <ul className={cn("flex flex-col gap-px rounded-md", model.highlight === "teams" && "bg-tint pt-1")}>
              {model.teams.map((team) => (
                <li key={team.key} className="flex h-6 shrink-0 items-center gap-2 pr-1.5 pl-6.5">
                  <TeamSquare color={team.color} icon={teamIconFor({ icon: team.icon })} size={16} />
                  <span className="truncate text-sm">{team.name}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Placeholder className="mt-0.5" glyph={<Blocks count={3} round={false} />}>
              Team folders · step 3
            </Placeholder>
          )}
        </Section>

        <Section label="People">
          <div className="flex h-6.5 shrink-0 items-center gap-2 px-1.5">
            <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-[8px] leading-2.5 font-semibold">
              {initials(model.personName)}
            </span>
            <span className="truncate text-sm">{model.personName}</span>
            <span className="shrink-0 text-xs text-muted-foreground">you · Owner</span>
          </div>
          {model.people ? (
            <div className={cn("flex flex-col rounded-md", model.highlight === "people" && "bg-tint")}>
              {model.people.invited > 0 ? (
                <div className="flex h-7 items-center gap-2 px-1.5">
                  <span className="flex">
                    {model.people.initials.slice(0, 5).map((letters, index) => (
                      <span
                        key={index}
                        className={cn(
                          "flex size-4 items-center justify-center rounded-full border border-border bg-background text-[7px] leading-2 font-semibold",
                          index > 0 && "-ml-1",
                        )}
                      >
                        {letters}
                      </span>
                    ))}
                  </span>
                  <span className="text-sm">{model.people.invited} invited</span>
                </div>
              ) : null}
              {model.people.domainJoin ? (
                <div className="flex h-6.5 items-center gap-2 px-1.5 text-xs text-muted-foreground">
                  <span aria-hidden className="w-4 text-center">@</span>
                  {model.people.domainJoin} can join
                </div>
              ) : null}
              {model.people.invited === 0 && !model.people.domainJoin ? (
                <div className="flex h-6.5 items-center px-1.5 text-xs text-muted-foreground">Nobody invited yet</div>
              ) : null}
            </div>
          ) : (
            <Placeholder className="mt-0.5" glyph={<Blocks count={2} round />}>
              Teammates · step 4
            </Placeholder>
          )}
        </Section>

        <Section label="Connections">
          {model.connections && model.connections.length > 0 ? (
            <ul className={cn("flex flex-col gap-px rounded-md", model.highlight === "connections" && "bg-tint")}>
              {model.connections.map((connection) => (
                <li key={connection.name} className="flex h-6.5 items-center gap-2 px-1.5">
                  <span aria-hidden className="size-3.5 shrink-0 rounded-[4px]" style={{ backgroundColor: connection.color }} />
                  <span className="min-w-0 flex-1 truncate text-sm">{connection.name}</span>
                  <span className={cn("shrink-0 text-2xs", connection.tone === "agent" ? "text-agent-foreground" : connection.tone === "success" ? "text-success" : "text-muted-foreground")}>
                    {connection.status}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Placeholder glyph={<Blocks count={2} round={false} large />}>{model.connectionsPlaceholder}</Placeholder>
          )}
        </Section>
      </div>

      {model.firstAnswer ? (
        <button
          type="button"
          onClick={() => void openWorkspace(queryClient, navigate, model.firstAnswer!.workspaceId, { chat: model.firstAnswer!.chatId })}
          className={cn(
            "text-left",
            "flex items-center gap-2 rounded-lg border px-3 py-2.5 outline-none transition-colors",
            model.firstAnswer.ready ? "border-border bg-background hover:bg-accent focus-visible:bg-accent" : "border-agent/30 bg-agent-tint",
          )}
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-[7px] bg-agent-tint text-agent">
            {model.firstAnswer.ready ? <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={1.75} aria-hidden className="size-4" /> : <Spinner className="size-3.5" />}
          </span>
          <span className="flex min-w-0 flex-1 flex-col text-xs">
            <span className={cn("font-medium", model.firstAnswer.ready ? "" : "text-agent-foreground")}>
              {model.firstAnswer.ready ? "Your first answer is in" : "Otterflo agent is answering"}
            </span>
            <span className="text-muted-foreground">What I learned about {model.name || "you"}</span>
          </span>
          <span className="shrink-0 text-xs font-medium text-link">Open</span>
        </button>
      ) : null}

      <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2.5">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-[7px] bg-agent-tint text-agent">
          <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={1.75} aria-hidden className="size-4" />
        </span>
        <DashedArrow agent className="w-7 shrink-0" />
        <HugeiconsIcon icon={Folder01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
        <div className="flex flex-col text-xs">
          <span className="font-medium">Agents read this first</span>
          <span className="text-muted-foreground">General / Company</span>
        </div>
      </div>
    </>
  );
}

function Section({ label, first = false, children }: { label: string; first?: boolean; children: ReactNode }) {
  return (
    <section aria-label={label} className={cn("flex flex-col gap-px px-2 pt-2 pb-2.5", !first && "border-t border-border")}>
      <h3 className="px-1.5 pt-0.5 pb-1 text-xs font-normal text-muted-foreground">{label}</h3>
      {children}
    </section>
  );
}

/** A step still to come: dashed, with a hint of what it adds. */
function Placeholder({ glyph, className, children }: { glyph: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex h-6.5 shrink-0 items-center gap-2 rounded-md border border-dashed border-border-focus px-2", className)}>
      {glyph}
      <span className="text-xs text-muted-foreground">{children}</span>
    </div>
  );
}

function Blocks({ count, round, large = false }: { count: number; round: boolean; large?: boolean }) {
  return (
    <span aria-hidden className={cn("flex", round ? "" : "gap-0.5")}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          className={cn(
            "shrink-0 bg-border",
            round ? "size-3 rounded-full" : large ? "size-2.5 rounded-[3px]" : "size-2 rounded-[2px]",
            round && index > 0 && "-ml-px border border-background bg-muted",
          )}
        />
      ))}
    </span>
  );
}

function FolderGlyph({ dashed }: { dashed: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-3.5 shrink-0">
      <path
        d="M3 7C3 5.9 3.9 5 5 5H9.5L11.5 7.5H19C20.1 7.5 21 8.4 21 9.5V17C21 18.1 20.1 19 19 19H5C3.9 19 3 18.1 3 17V7Z"
        fill="none"
        className={dashed ? "stroke-border-focus" : "stroke-foreground"}
        strokeWidth="1.75"
        strokeLinejoin="round"
        strokeDasharray={dashed ? "3 2.5" : undefined}
      />
    </svg>
  );
}
