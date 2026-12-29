import * as React from "react";
import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Switch } from "@otterflo/ui/components/switch";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import {
  Add01Icon,
  AlarmClockIcon,
  ArrowTurnBackwardIcon,
  FilterHorizontalIcon,
  HistoryIcon,
  HugeiconsIcon,
  Search01Icon,
  SquareLock02Icon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import { FileIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { teamLook, teamVars, type IconTeam } from "@/features/icons/team-look";
import { BoardBody, Caption, Group, useCssVar } from "./gallery-kit";

const TEAMS: ReadonlyArray<{ name: string; team: IconTeam }> = [
  { name: "General", team: { icon: "home", color: "saffron", isGeneral: true } },
  { name: "Marketing", team: { icon: "megaphone", color: "magenta" } },
  { name: "Development", team: { icon: "code", color: "indigo" } },
  { name: "Customer data", team: { icon: "data", color: "red" } },
  { name: "Studio", team: { icon: "people", color: "violet" } },
];

function Swatch({
  token,
  name,
  use,
  text,
  bordered = false,
}: {
  token: string;
  name: string;
  use: string;
  /** A text color to show "Aa" in. */
  text?: string;
  bordered?: boolean;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const value = useCssVar(ref, token);
  return (
    <div className="flex w-[104px] flex-col gap-1.5">
      <div
        ref={ref}
        className="flex h-14 items-end rounded-lg p-2 text-sm font-semibold"
        style={{
          background: `var(${token})`,
          color: text ? `var(${text})` : undefined,
          border: bordered ? "1px solid var(--border)" : undefined,
        }}
      >
        {text ? "Aa" : null}
      </div>
      <div className="flex flex-col">
        <span className="text-xs font-medium text-foreground">{name}</span>
        <span className="text-2xs text-muted-foreground">{value || token}</span>
        <span className="text-2xs text-muted-foreground">{use}</span>
      </div>
    </div>
  );
}

function TypeRow({ name, spec, children }: { name: string; spec: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-b border-border py-2.5 last:border-b-0">
      <div className="flex w-44 shrink-0 flex-col">
        <span className="text-xs font-medium">{name}</span>
        <span className="text-2xs text-muted-foreground">{spec}</span>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function FoundationsBoard() {
  return (
    <BoardBody>
      <Group title="Color" note="One main color, navy in light and apricot in dark. Blue is a link or information, gray is what is selected, amber waits for you. Agents have a picture of their own; their names stay in the text color.">
        <Caption>The main color and blue</Caption>
        <div className="flex flex-wrap gap-3">
          <Swatch token="--primary" text="--primary-foreground" name="Primary" use="The one main button, switches, counts, agents" />
          <Swatch token="--link" name="Link" use="Links, words that inform" />
          <Swatch token="--action" name="Action" use="+ New" />
          <Swatch token="--tint" text="--tint-foreground" name="Tint" use="Information, where a drop lands" />
          <Swatch token="--design-mark" name="Design mark" use="Comments and agents on a design" />
          <Swatch token="--important" name="Important" use="The Important callout" />
        </div>
        <Caption>Selected</Caption>
        <div className="flex flex-wrap gap-3">
          <Swatch token="--selected" text="--foreground" name="Selected" use="A menu item, a tab, a row" />
          <Swatch token="--selected-hover" text="--foreground" name="With the keyboard" use="The same, one shade more" />
          <Swatch token="--selected-row" text="--foreground" name="Selected row" use="On the side panel" />
          <Swatch token="--segment" text="--foreground" name="Segment" use="Picked in a segmented control" bordered />
          <Swatch token="--accent" text="--foreground" name="Hover" use="Always weaker than selected" bordered />
        </div>
        <Caption>Neutrals</Caption>
        <div className="flex flex-wrap gap-3">
          <Swatch token="--foreground" name="Ink" use="Headings and body" />
          <Swatch token="--muted-foreground" name="Muted text" use="Secondary text" />
          <Swatch token="--background" name="Background" use="Every page" bordered />
          <Swatch token="--sidebar" name="Sidebar" use="The left menu, the side panel" bordered />
          <Swatch token="--card" name="Card" use="Raised: cards, the chat box" bordered />
          <Swatch token="--popover" name="Popover" use="Raised: menus, dialogs" bordered />
          <Swatch token="--muted" name="Quiet fill" use="Always bordered" bordered />
          <Swatch token="--subtle" name="Subtle" use="A person's message" bordered />
          <Swatch token="--chip" text="--chip-foreground" name="Chip" use="A small gray label" bordered />
          <Swatch token="--border" name="Border" use="Hairlines" bordered />
          <Swatch token="--line-raised" name="Raised line" use="The edge of what is raised" bordered />
          <Swatch token="--input" name="Field line" use="Fields, outline buttons" bordered />
        </div>
        <Caption>Status and focus</Caption>
        <div className="flex flex-wrap gap-3">
          <Swatch token="--tag-green" text="--tag-green-foreground" name="Green tag" use="Added, done" />
          <Swatch token="--tag-red" text="--tag-red-foreground" name="Red tag" use="Removed, failed" />
          <Swatch token="--tag-blue" text="--tag-blue-foreground" name="Blue tag" use="Information" />
          <Swatch token="--tag-amber" text="--tag-amber-foreground" name="Amber tag" use="It waits for you" />
          <Swatch token="--destructive" name="Destructive" use="Deny, delete, errors" />
          <Swatch token="--success" name="Success" use="Synced, online" />
          <Swatch token="--warning" name="Warning" use="With a triangle, always" />
          <Swatch token="--border-focus" name="Field focus" use="Field and outline focus" />
          <Swatch token="--primary-hover" name="Hover and focus" use="Filled controls, no ring" />
        </div>
      </Group>

      <Group title="Type" note="Inter for all UI text, dense like a code editor: 13 is the body size. The system's own monospace only where characters line up: code blocks, editors, the terminal. The word Otterflo is never typed beside the logo: it is drawn with it.">
        <div className="flex flex-col">
          <TypeRow name="Lockup" spec="Drawn · 36 high">
            <OtterLockup height={36} />
          </TypeRow>
          <TypeRow name="Sign-in heading" spec="22/28 · 600">
            <span className="text-[22px]/7 font-semibold tracking-[-0.01em]">Welcome to Acme</span>
          </TypeRow>
          <TypeRow name="Settings title" spec="18/24 · 600 · text-lg">
            <span className="text-lg font-semibold">Workspace settings</span>
          </TypeRow>
          <TypeRow name="Dialog title" spec="15/20 · 600 · text-md">
            <span className="text-md font-semibold tracking-[-0.01em]">Share this chat</span>
          </TypeRow>
          <TypeRow name="Panel title" spec="13/18 · 600">
            <span className="text-sm font-semibold">Accounts likely to churn</span>
          </TypeRow>
          <TypeRow name="Body" spec="13/18 · 400 · 500 · text-sm">
            <span className="text-sm">
              Three accounts are at risk. <span className="font-medium">Allow once</span>
            </span>
          </TypeRow>
          <TypeRow name="Secondary" spec="12/16 · text-xs">
            <span className="text-xs text-muted-foreground">Claude Code for Alex · 2 min ago</span>
          </TypeRow>
          <TypeRow name="Tiny" spec="11/14 · 500 · text-2xs">
            <span className="text-2xs font-medium text-muted-foreground">Read-only · ⌘↵ · 3 new</span>
          </TypeRow>
          <TypeRow name="Code" spec="System monospace 13/20">
            <span className="font-mono text-sm/5">=IF(C5&lt;30%, "At risk", "Healthy")</span>
          </TypeRow>
        </div>
      </Group>

      <Group title="Radius" note="Set by the control's height: 16–24 → 6, 26–30 → 8, 32–48 → 10, 52 and up → 12.">
        <div className="flex flex-wrap items-end gap-6">
          {[
            { h: "h-6", r: "rounded-sm", label: "24 → 6" },
            { h: "h-7", r: "rounded-md", label: "28 → 8" },
            { h: "h-8", r: "rounded-lg", label: "32 → 10" },
            { h: "h-14", r: "rounded-xl", label: "52+ → 12" },
          ].map((item) => (
            <div key={item.label} className="flex flex-col gap-2">
              <div className={`${item.h} ${item.r} w-24 border border-border bg-muted`} />
              <span className="text-xs">{item.label}</span>
            </div>
          ))}
        </div>
      </Group>

      <Group title="Focus" note="No rings or glows. Keyboard focus looks like hover: filled controls go one shade darker, outlines and fields darken their border.">
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-3">
            <Button data-preview="focus">Share</Button>
            <Switch defaultChecked data-preview="focus" aria-label="Focused switch" />
          </div>
          <div className="flex items-center gap-3">
            <Button variant="outline" data-preview="focus">
              Cancel
            </Button>
            <Input defaultValue="Acme" data-preview="focus" className="w-40" aria-label="Focused field" />
          </div>
        </div>
      </Group>

      <Group title="Icons" note="Actions and states: Hugeicons stroke rounded, 1.5 on a 24 grid, 16 in controls. Things have colorful icons (/dev/icons). Otterflo's agent is the otter's face, and any other agent the plain one.">
        <div className="flex flex-wrap items-center gap-5 text-foreground">
          {[Add01Icon, Search01Icon, FilterHorizontalIcon, ArrowTurnBackwardIcon, HistoryIcon, UserAdd01Icon, SquareLock02Icon, AlarmClockIcon].map(
            (icon, index) => (
              <HugeiconsIcon key={index} icon={icon} strokeWidth={1.5} className="size-4" />
            ),
          )}
        </div>
        <div className="flex items-center gap-3">
          {[28, 24, 20, 16].map((size) => (
            <AgentAvatar key={size} agent={{ id: "otterflo" }} size={size} />
          ))}
          <AgentAvatar agent={{ id: "otterflo" }} muted />
          <AgentAvatar />
          <AgentAvatar muted />
        </div>
      </Group>

      <Group title="Team folders" note="By what the team is, then by its color. Its rows sit in a box of that faint color, and a selected row is a step stronger.">
        <div className="flex flex-wrap gap-3">
          {TEAMS.map(({ name, team }) => (
            <div key={name} style={teamVars(teamLook(team))} className="flex w-[180px] flex-col gap-0.5 rounded-lg bg-(--team-box) p-1.5 text-sm">
              <span className="flex h-7 items-center gap-2 rounded-md px-2 font-medium">
                <TeamFolderSquare team={team} />
                {name}
              </span>
              <span className="flex h-7 items-center gap-2 rounded-md bg-(--team-selected) px-2">
                <FileIcon name="notes.md" />
                notes.md
              </span>
            </div>
          ))}
        </div>
      </Group>
    </BoardBody>
  );
}
