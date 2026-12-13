import * as React from "react";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Kbd, ShortcutScope } from "@otterflo/ui/components/kbd";
import { Label } from "@otterflo/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Switch } from "@otterflo/ui/components/switch";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  ArrowDataTransferHorizontalIcon,
  ArrowExpand01Icon,
  ArrowTurnBackwardIcon,
  ArrowUp02Icon,
  Cancel01Icon,
  Delete02Icon,
  HistoryIcon,
  HugeiconsIcon,
  Link01Icon,
  ArrowRight01Icon,
  MoreHorizontalIcon,
  Search01Icon,
  Tick02Icon,
  UserAdd01Icon,
} from "@otterflo/ui/lib/icons";
import { BoardBody, Caption, Group, PinnedExamplesContext, Specimen } from "./gallery-kit";

const VARIANTS = [
  { variant: "default", name: "Default", label: "Share", icon: UserAdd01Icon, iconLabel: "Share" },
  { variant: "secondary", name: "Secondary", label: "Rewind", icon: ArrowTurnBackwardIcon, iconLabel: "Rewind" },
  { variant: "outline", name: "Outline", label: "Copy link", icon: Link01Icon, iconLabel: "Copy link" },
  { variant: "ghost", name: "Ghost", label: "New chat", icon: Add01Icon, iconLabel: "New chat" },
  { variant: "destructive", name: "Destructive", label: "Deny", icon: Delete02Icon, iconLabel: "Delete" },
  { variant: "link", name: "Link", label: "Read the drafts", icon: ArrowRight01Icon, iconLabel: "Open sheet" },
] as const;

function ButtonMatrix() {
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-[96px_repeat(6,minmax(0,1fr))] items-center gap-x-3">
        <span />
        {["24 · small", "28 · default", "32 · large", "28 · icon", "Hover", "Disabled"].map((head) => (
          <Caption key={head}>{head}</Caption>
        ))}
      </div>
      {VARIANTS.map((row) => (
        <div key={row.variant} className="grid h-12 grid-cols-[96px_repeat(6,minmax(0,1fr))] items-center gap-x-3">
          <span className="text-sm font-medium">{row.name}</span>
          <div>
            <Button variant={row.variant} size="sm">
              {row.label}
            </Button>
          </div>
          <div>
            <Button variant={row.variant}>{row.label}</Button>
          </div>
          <div>
            <Button variant={row.variant} size="lg">
              {row.label}
            </Button>
          </div>
          <div>
            {row.variant === "link" ? (
              <Button variant="link">
                {row.iconLabel}
                <HugeiconsIcon icon={row.icon} strokeWidth={1.5} data-icon="inline-end" />
              </Button>
            ) : (
              <Button variant={row.variant}>
                <HugeiconsIcon icon={row.icon} strokeWidth={1.5} data-icon="inline-start" />
                {row.iconLabel}
              </Button>
            )}
          </div>
          <div>
            {/* aria-expanded uses the same look as hover. */}
            <Button variant={row.variant} aria-expanded>
              {row.label}
            </Button>
          </div>
          <div>
            <Button variant={row.variant} disabled>
              {row.label}
            </Button>
          </div>
        </div>
      ))}
      <div className="flex h-14 items-center gap-6">
        <span className="w-[84px] shrink-0 text-sm font-medium">States</span>
        <Button data-preview="focus">Share</Button>
        <Button loading>
          <HugeiconsIcon icon={UserAdd01Icon} strokeWidth={1.5} data-icon="inline-start" />
          Sending
        </Button>
        <span className="text-xs text-muted-foreground">
          Focus darkens like hover, no ring · a spinner replaces the icon while busy · disabled at 50%
        </span>
      </div>
      <ShortcutScope className="flex h-12 items-center gap-4">
        <span className="w-[84px] shrink-0 text-sm font-medium">With key · 28</span>
        <Button shortcut="mod+enter">Share</Button>
        <Button variant="outline" shortcut="escape">
          Cancel
        </Button>
        <Button variant="ghost" shortcut="mod+backspace">
          Deny
        </Button>
        <Button variant="destructive" shortcut="mod+backspace">
          Delete
        </Button>
        <Button variant="secondary" shortcut="alt+mod+enter">
          Always allow
        </Button>
      </ShortcutScope>
      <ShortcutScope className="flex h-11 items-center gap-4">
        <span className="w-[84px] shrink-0 text-sm font-medium">With key · 24</span>
        <Button size="sm" shortcut="mod+enter">
          Share
        </Button>
        <Button size="sm" variant="outline" shortcut="escape">
          Cancel
        </Button>
        <Button size="sm" variant="ghost" shortcut="mod+backspace">
          Deny
        </Button>
        <Button size="sm" variant="destructive" shortcut="mod+backspace">
          Delete
        </Button>
      </ShortcutScope>
    </div>
  );
}

/** ⌘↵ in the approval card and ⌘↵ in the Keep / Rewind bar never collide: each works where focus is. */
function ShortcutDemo() {
  const [last, setLast] = React.useState("Click into a surface, then press its keys.");
  return (
    <div className="flex flex-col gap-3">
      <Card className="w-[420px] gap-0 p-3">
        <div className="flex flex-col gap-0.5 pb-3">
          <span className="text-sm font-semibold">Send 3 check-in emails?</span>
          <span className="text-xs text-muted-foreground">From Alex's mailbox. Sending is set to Ask.</span>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" shortcut="mod+backspace" onClick={() => setLast("Deny · approval card")}>
            Deny
          </Button>
          <span className="flex-1" />
          <Button variant="outline" shortcut="alt+mod+enter" onClick={() => setLast("Always allow · approval card")}>
            Always allow
          </Button>
          <Button shortcut="mod+enter" onClick={() => setLast("Allow once · approval card")}>
            Allow once
          </Button>
        </div>
      </Card>
      <ShortcutScope className="flex h-11 w-[420px] items-center gap-2 rounded-xl border border-border bg-background pr-2 pl-3">
        <span className="flex-1 text-sm">12 changes</span>
        <Button variant="ghost" size="sm" shortcut="mod+backspace" onClick={() => setLast("Rewind · keep bar")}>
          <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={1.75} data-icon="inline-start" />
          Rewind
        </Button>
        <Button size="sm" shortcut="mod+enter" onClick={() => setLast("Keep · keep bar")}>
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" />
          Keep
        </Button>
      </ShortcutScope>
      <span className="text-xs text-muted-foreground" aria-live="polite">
        Last: {last}
      </span>
    </div>
  );
}

function IconButtons() {
  const rows = [
    { variant: "ghost", name: "Ghost", icon: MoreHorizontalIcon, label: "More" },
    { variant: "outline", name: "Outline", icon: Add01Icon, label: "Add" },
    { variant: "secondary", name: "Secondary", icon: HistoryIcon, label: "History" },
    { variant: "default", name: "Default", icon: ArrowUp02Icon, label: "Send" },
  ] as const;
  return (
    <div className="flex flex-wrap items-start gap-16">
      <div className="flex flex-col gap-1">
        <div className="grid grid-cols-[96px_80px_80px] items-center">
          <span />
          <Caption>24 · small</Caption>
          <Caption>28 · default</Caption>
        </div>
        {rows.map((row) => (
          <div key={row.variant} className="grid h-12 grid-cols-[96px_80px_80px] items-center">
            <span className="text-sm font-medium">{row.name}</span>
            <div>
              <Button variant={row.variant} size="icon-sm" aria-label={row.label}>
                <HugeiconsIcon icon={row.icon} strokeWidth={1.75} />
              </Button>
            </div>
            <div>
              <Button variant={row.variant} size="icon" aria-label={row.label}>
                <HugeiconsIcon icon={row.icon} strokeWidth={1.5} />
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3 pt-7">
        <Caption>Panel toolbar · ghost 28, muted icons, hover fills</Caption>
        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Version history" />}>
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>Version history</TooltipContent>
          </Tooltip>
          <Button variant="ghost" size="icon" aria-label="Swap panels" aria-expanded>
            <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} strokeWidth={1.5} />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Expand">
            <HugeiconsIcon icon={ArrowExpand01Icon} strokeWidth={1.5} />
          </Button>
          <span className="mx-1 h-4 w-px bg-border" />
          <Button variant="ghost" size="icon" aria-label="Close">
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
          </Button>
        </div>
      </div>
    </div>
  );
}

function Inputs() {
  const pinnedMenus = React.useContext(PinnedExamplesContext);
  return (
    <div className="flex flex-col gap-9">
      <div className="flex flex-wrap gap-4">
        <Specimen label="Empty" className="w-[188px]">
          <Input placeholder="Channel name" aria-label="Channel name" />
        </Specimen>
        <Specimen label="Filled" className="w-[188px]">
          <Input defaultValue="churn-watch" aria-label="Channel name" />
        </Specimen>
        <Specimen label="Focus" className="w-[188px]">
          <Input defaultValue="churn-watch" data-preview="focus" aria-label="Channel name" />
        </Specimen>
        <Specimen label="Disabled" className="w-[188px]">
          <Input defaultValue="churn-watch" disabled aria-label="Channel name" />
        </Specimen>
        <Specimen label="Invalid" className="w-[188px]">
          <Input defaultValue="churn watch" aria-invalid aria-label="Channel name" />
        </Specimen>
      </div>
      <div className="flex flex-wrap items-start gap-8">
        <Specimen label="Textarea" className="w-[280px]">
          <Textarea placeholder="Add a note for Sam" aria-label="Note" />
        </Specimen>
        <Specimen label="Search" className="w-[260px]">
          <InputGroup>
            <InputGroupAddon>
              <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search files" aria-label="Search files" />
            <InputGroupAddon align="end">
              <Kbd keys="mod+k" />
            </InputGroupAddon>
          </InputGroup>
        </Specimen>
        <Specimen label="Select" className="w-[200px]">
          <Select defaultValue="reply" items={{ view: "Can view", reply: "Can reply", edit: "Can edit" }}>
            <SelectTrigger className="w-full" aria-label="Access">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="view">Can view</SelectItem>
              <SelectItem value="reply">Can reply</SelectItem>
              <SelectItem value="edit">Can edit</SelectItem>
            </SelectContent>
          </Select>
          {pinnedMenus && <OpenSelect />}
        </Specimen>
      </div>
      <div className="flex flex-wrap items-start gap-14">
        <div className="flex flex-col gap-3">
          <Caption>Checkbox</Caption>
          <Label>
            <Checkbox /> Ferro &amp; Sons
          </Label>
          <Label>
            <Checkbox defaultChecked /> Acme
          </Label>
          <Label>
            <Checkbox indeterminate /> All accounts
          </Label>
          <Label>
            <Checkbox disabled /> Archived
          </Label>
          <Label>
            <Checkbox data-preview="focus" /> Focused
          </Label>
        </div>
        <div className="flex flex-col gap-3">
          <Caption>Radio</Caption>
          <RadioGroup defaultValue="hidden" aria-label="Sharing">
            <Label>
              <RadioGroupItem value="hidden" /> Share with those parts hidden
            </Label>
            <Label>
              <RadioGroupItem value="ask" /> Ask Dana for access
            </Label>
            <Label>
              <RadioGroupItem value="all" disabled /> Share everything
            </Label>
          </RadioGroup>
        </div>
        <div className="flex flex-col gap-3">
          <Caption>Switch</Caption>
          <Label className="gap-2.5">
            <Switch defaultChecked /> Turn it into a channel
          </Label>
          <Label className="gap-2.5">
            <Switch /> Also post in the team chat
          </Label>
          <Label className="gap-2.5">
            <Switch defaultChecked disabled /> Required by Dana
          </Label>
        </div>
      </div>
    </div>
  );
}

/** An open select list, as on the board. */
function OpenSelect() {
  const [open, setOpen] = React.useState(true);
  return (
    <div className="h-[104px]">
      <Select
        open={open}
        onOpenChange={setOpen}
        modal={false}
        defaultValue="reply"
        items={{ view: "Can view", reply: "Can reply", edit: "Can edit" }}
      >
        <SelectTrigger className="w-full" aria-label="Access, open">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="view">Can view</SelectItem>
          <SelectItem value="reply">Can reply</SelectItem>
          <SelectItem value="edit">Can edit</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

function Fields() {
  return (
    <div className="flex flex-wrap items-start gap-12">
      <Field className="w-[320px]">
        <FieldLabel>Channel name</FieldLabel>
        <InputGroup>
          <InputGroupAddon>#</InputGroupAddon>
          <InputGroupInput defaultValue="churn-watch" aria-label="Channel name" />
        </InputGroup>
        <FieldDescription>People, agents and monitors can post here.</FieldDescription>
      </Field>
      <Field className="w-[320px]">
        <FieldLabel>Channel name</FieldLabel>
        <InputGroup>
          <InputGroupAddon>#</InputGroupAddon>
          <InputGroupInput defaultValue="churn watch" aria-invalid aria-label="Channel name" />
        </InputGroup>
        <FieldDescription>People, agents and monitors can post here.</FieldDescription>
        <FieldError>Use lowercase letters and dashes.</FieldError>
      </Field>
      <Field className="w-[320px]">
        <FieldLabel>Project name</FieldLabel>
        <Input defaultValue="Partner webinars" aria-label="Project name" />
        <FieldDescription>Inputs inside a field are 32 high.</FieldDescription>
      </Field>
    </div>
  );
}

export function ActionsBoard() {
  return (
    <BoardBody>
      <Group title="Buttons" note="One blue button per surface. 28 is the default, 24 in dense rows, 32 only on sign-in and onboarding.">
        <ButtonMatrix />
      </Group>
      <Group title="Shortcut scopes" note="Shortcuts act on whatever has focus: an open dialog first, then the focused card, bar or form.">
        <ShortcutDemo />
      </Group>
      <Group title="Icon buttons" note="Square, same heights and radii as buttons: 28 with a 16 icon, 24 with 14. Always with a tooltip.">
        <IconButtons />
      </Group>
      <Group title="Inputs" note="28 in the app, 32 in forms (settings, sign-in). Focus darkens the border; no glow, no ring. Errors turn it red.">
        <Inputs />
      </Group>
      <Group title="Field" note="Form fields are 32. Label above, one short description below; the error replaces it.">
        <Fields />
      </Group>
    </BoardBody>
  );
}
