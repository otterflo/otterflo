import * as React from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Switch } from "@otterflo/ui/components/switch";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import {
  AlarmClockIcon,
  ArrowTurnBackwardIcon,
  BubbleChatIcon,
  ChartIncreaseIcon,
  CustomerSupportIcon,
  Database01Icon,
  Files01Icon,
  Folder01Icon,
  HistoryIcon,
  Home01Icon,
  HugeiconsIcon,
  InboxIcon,
  MagicWand01Icon,
  Megaphone01Icon,
  Plug01Icon,
  Search01Icon,
  SourceCodeIcon,
  SquareLock02Icon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import { teamGradients, TEAM_COLORS } from "@otterflo/ui/lib/team-colors";
import { BoardBody, Caption, Group, useCssVar } from "./gallery-kit";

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
  /** A text colour to show "Aa" in. */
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
        <span className="font-mono text-2xs text-muted-foreground">{value || token}</span>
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

const TEAM_ICONS = {
  indigo: Megaphone01Icon,
  violet: ChartIncreaseIcon,
  magenta: SourceCodeIcon,
  red: Database01Icon,
  orange: CustomerSupportIcon,
  saffron: Home01Icon,
} as const;

export function FoundationsBoard() {
  return (
    <BoardBody>
      <Group title="Color" note="Indigo is the only brand color in the UI. Orange marks agent activity and nothing else.">
        <Caption>Brand and agent</Caption>
        <div className="flex flex-wrap gap-3">
          <Swatch token="--primary" text="--primary-foreground" name="Primary" use="Actions, selection" />
          <Swatch token="--tint" text="--tint-foreground" name="Tint" use="Selected rows" />
          <Swatch token="--agent" name="Agent" use="Dots, spinners, wand" />
          <Swatch token="--agent-tint" text="--agent-foreground" name="Agent tint" use="What an agent changed" />
          <Swatch token="--agent-foreground" name="Agent text" use="Text about agents" />
          <Swatch token="--link" name="Link" use="Links, indigo text" />
        </div>
        <Caption>Neutrals</Caption>
        <div className="flex flex-wrap gap-3">
          <Swatch token="--foreground" name="Ink" use="Headings and body" />
          <Swatch token="--muted-foreground" name="Muted text" use="Secondary text" />
          <Swatch token="--background" name="Background" use="Editor, chat" bordered />
          <Swatch token="--sidebar" name="Sidebar" use="Explorer, panels" bordered />
          <Swatch token="--card" name="Card" use="Cards" bordered />
          <Swatch token="--popover" name="Popover" use="Menus, dialogs" bordered />
          <Swatch token="--muted" name="Grey surface" use="Always bordered" bordered />
          <Swatch token="--accent" name="Hover" use="Menu and row hover" bordered />
          <Swatch token="--border" name="Border" use="Hairlines" bordered />
          <Swatch token="--input" name="Field line" use="Fields, outline buttons" bordered />
        </div>
        <Caption>Status and focus</Caption>
        <div className="flex flex-wrap gap-3">
          <Swatch token="--destructive" name="Destructive" use="Deny, delete, errors" />
          <Swatch token="--success" name="Success" use="Synced, online" />
          <Swatch token="--warning" name="Warning" use="With a triangle, always" />
          <Swatch token="--border-focus" name="Field focus" use="Field and outline focus" />
          <Swatch token="--primary-hover" name="Hover and focus" use="Filled controls, no ring" />
        </div>
      </Group>

      <Group title="Type" note="Inter for all UI text, dense like a code editor: 13 is the body size. Geist Mono only for code. The word Otterflo is never typed: it is the outlined lockup.">
        <div className="flex flex-col">
          <TypeRow name="Lockup" spec="Outlined, L-IO-10 · cap height 24">
            <OtterLockup capHeight={24} />
          </TypeRow>
          <TypeRow name="Sign-in heading" spec="22/28 · 600">
            <span className="text-[22px]/7 font-semibold tracking-[-0.01em]">Welcome to Northwind</span>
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
            <span className="text-xs text-muted-foreground">Claude Code for Priya · 2 min ago</span>
          </TypeRow>
          <TypeRow name="Tiny" spec="11/14 · 500 · text-2xs">
            <span className="text-2xs font-medium text-muted-foreground">Read-only · ⌘↵ · 3 new</span>
          </TypeRow>
          <TypeRow name="Code" spec="Geist Mono 13/20">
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
            <Input defaultValue="Northwind" data-preview="focus" className="w-40" aria-label="Focused field" />
          </div>
        </div>
      </Group>

      <Group title="Icons" note="Hugeicons stroke rounded, 1.5 on a 24 grid. 16 in controls, 18 in the activity bar. Agents are a wand, never a robot.">
        <div className="flex flex-wrap items-center gap-5 text-foreground">
          {[Files01Icon, Folder01Icon, BubbleChatIcon, Search01Icon, InboxIcon, AlarmClockIcon, Plug01Icon, MagicWand01Icon, ArrowTurnBackwardIcon, HistoryIcon, UserAdd01Icon, SquareLock02Icon].map(
            (icon, index) => (
              <HugeiconsIcon key={index} icon={icon} strokeWidth={1.5} className="size-4" />
            ),
          )}
        </div>
        <div className="flex items-center gap-3">
          <AgentTile size="lg" />
          <AgentTile />
          <AgentTile size="sm" />
          <AgentTile size="xs" />
          <AgentTile size="sm" variant="muted" />
        </div>
      </Group>

      <Group title="Team squares" note="A 135° gradient per team folder with a white icon. Saffron takes an ink icon.">
        <div className="flex flex-wrap gap-5">
          {TEAM_COLORS.map((color) => (
            <div key={color} className="flex w-[92px] flex-col gap-2">
              <TeamSquare color={color} icon={TEAM_ICONS[color]} size={32} />
              <div className="flex items-center gap-1.5">
                <TeamSquare color={color} icon={TEAM_ICONS[color]} size={16} />
                <TeamSquare color={color} icon={TEAM_ICONS[color]} size={12} />
              </div>
              <span className="text-xs font-medium">{teamGradients[color].label}</span>
            </div>
          ))}
        </div>
      </Group>

      <Group title="Brand blend" note="Brand moments only: the app icon, posters, sign-in art. Never inside product screens.">
        <div className="flex h-24 items-end rounded-xl p-4 text-white" style={{ backgroundImage: "var(--brand-blend)" }}>
          <OtterLockup capHeight={24} className="text-white" />
        </div>
      </Group>
    </BoardBody>
  );
}
