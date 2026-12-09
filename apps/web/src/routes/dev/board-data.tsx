import { AgentTile, AgentTileBadge } from "@otterflo/ui/components/agent-tile";
import { Avatar, AvatarBadge, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@otterflo/ui/components/avatar";
import { Badge } from "@otterflo/ui/components/badge";
import { Button } from "@otterflo/ui/components/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@otterflo/ui/components/card";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@otterflo/ui/components/field";
import { Kbd, KbdGroup } from "@otterflo/ui/components/kbd";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Add01Icon, AlarmClockIcon, HugeiconsIcon, MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { BoardBody, Caption, Group, Specimen } from "./gallery-kit";

function Badges() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Badge>New</Badge>
      <Badge variant="secondary">Read-only</Badge>
      <Badge variant="outline">Draft</Badge>
      <Badge variant="tint">customer data</Badge>
      <Badge variant="destructive">Sync failed</Badge>
      <Badge variant="success">Online</Badge>
      <Badge variant="warning">Waiting for Sam</Badge>
      <Badge variant="agent">Claude Code is working</Badge>
      <Badge size="count">3</Badge>
      <Badge size="count" variant="secondary">
        3
      </Badge>
    </div>
  );
}

function Avatars() {
  return (
    <div className="flex flex-wrap items-start gap-14">
      <Specimen label="40 · 32 · 24 · 20 · 16">
        <div className="flex items-center gap-3">
          <Avatar size="lg">
            <AvatarFallback>AM</AvatarFallback>
          </Avatar>
          <Avatar>
            <AvatarFallback>AM</AvatarFallback>
          </Avatar>
          <Avatar size="sm">
            <AvatarFallback>AM</AvatarFallback>
          </Avatar>
          <Avatar size="xs">
            <AvatarFallback>A</AvatarFallback>
          </Avatar>
          <Avatar size="2xs">
            <AvatarFallback>A</AvatarFallback>
          </Avatar>
        </div>
      </Specimen>
      <Specimen label="Online · agent">
        <div className="flex items-center gap-4">
          <Avatar>
            <AvatarFallback>ST</AvatarFallback>
            <AvatarBadge />
          </Avatar>
          <AgentTile size="lg">
            <AgentTileBadge />
          </AgentTile>
        </div>
      </Specimen>
      <Specimen label="Presence stack">
        <div className="flex items-center gap-6">
          <AvatarGroup>
            <Avatar size="sm">
              <AvatarFallback>A</AvatarFallback>
            </Avatar>
            <Avatar size="sm">
              <AvatarFallback>S</AvatarFallback>
            </Avatar>
            <Avatar size="sm">
              <AvatarFallback>D</AvatarFallback>
            </Avatar>
            <AvatarGroupCount>+2</AvatarGroupCount>
          </AvatarGroup>
          <div className="flex items-center gap-1.5">
            <AvatarGroup>
              <Avatar size="sm">
                <AvatarFallback>A</AvatarFallback>
              </Avatar>
              <Avatar size="sm">
                <AvatarFallback>S</AvatarFallback>
              </Avatar>
            </AvatarGroup>
            <AgentTile />
            <span className="text-sm text-muted-foreground">2 people · 1 agent</span>
          </div>
        </div>
      </Specimen>
    </div>
  );
}

function UsageBar({ name, value }: { name: string; value: number }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-28 shrink-0 text-sm">{name}</span>
      <div className="h-1.5 flex-1 rounded-[3px] bg-border">
        <div className="h-1.5 rounded-[3px] bg-primary" style={{ width: `${value}%` }} />
      </div>
      <span className="w-8 shrink-0 text-right text-sm text-muted-foreground tabular-nums">{value}%</span>
    </div>
  );
}

function Cards() {
  return (
    <div className="flex flex-wrap items-start gap-8">
      <Card className="w-[360px]">
        <CardHeader>
          <CardTitle>Accounts under 30%</CardTitle>
          <CardDescription>Usage monitor · every morning</CardDescription>
          <CardAction>
            <Button variant="ghost" size="icon" aria-label="More">
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-2.5">
          <UsageBar name="Ferro & Sons" value={19} />
          <UsageBar name="Kestrel AI" value={22} />
          <UsageBar name="Morrow & Co" value={27} />
        </CardContent>
        <CardFooter>
          <span className="text-xs text-muted-foreground">Last run 9:00</span>
          <Button variant="outline">Open sheet</Button>
        </CardFooter>
      </Card>
      <div className="flex w-[360px] flex-col gap-2">
        <Caption className="pb-1">Option card · selected and not</Caption>
        <RadioGroup defaultValue="hidden" aria-label="Sharing" className="gap-2">
          <FieldLabel>
            <Field orientation="horizontal">
              <RadioGroupItem value="hidden" />
              <FieldContent>
                <FieldTitle>Share with those parts hidden</FieldTitle>
                <FieldDescription>Robin sees the answer, not the rows.</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
          <FieldLabel>
            <Field orientation="horizontal">
              <RadioGroupItem value="ask" />
              <FieldContent>
                <FieldTitle>Ask Dana to give Robin access</FieldTitle>
                <FieldDescription>Dana owns prod database.</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        </RadioGroup>
      </div>
    </div>
  );
}

const ACCOUNTS = [
  { account: "Kestrel AI", owner: "Sam", usage: "22%", renews: "Feb 14", health: "At risk", tone: "text-destructive" },
  { account: "Halcyon Labs", owner: "Dana", usage: "71%", renews: "May 1", health: "Healthy", tone: "text-success", hover: true },
  { account: "Pinecrest Co", owner: "Alex", usage: "48%", renews: "Dec 9", health: "Watch", tone: "text-warning", selected: true },
  { account: "Ferro & Sons", owner: "Sam", usage: "19%", renews: "Jan 22", health: "At risk", tone: "text-destructive" },
];

function AccountsTable() {
  return (
    <div className="w-[680px]">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Account</TableHead>
            <TableHead className="w-[120px]">Owner</TableHead>
            <TableHead className="w-[88px] text-right">Usage</TableHead>
            <TableHead className="w-[104px]">Renews</TableHead>
            <TableHead className="w-[104px]">Health</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {ACCOUNTS.map((row) => (
            <TableRow
              key={row.account}
              data-state={row.selected ? "selected" : undefined}
              className={row.hover ? "bg-accent" : undefined}
            >
              <TableCell className="font-medium">{row.account}</TableCell>
              <TableCell>{row.owner}</TableCell>
              <TableCell className="text-right tabular-nums">{row.usage}</TableCell>
              <TableCell>{row.renews}</TableCell>
              <TableCell className={`font-medium ${row.tone}`}>{row.health}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Caption className="pt-2 font-normal">Rows: default, hover (Halcyon), selected (Pinecrest), default.</Caption>
    </div>
  );
}

function EmptyAndSkeleton() {
  return (
    <div className="flex flex-wrap items-start gap-10">
      <div className="flex h-[168px] w-[440px] flex-col items-center justify-center gap-3.5 rounded-xl border border-dashed border-border-focus/60">
        <HugeiconsIcon icon={AlarmClockIcon} strokeWidth={1.5} className="size-5 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">No monitors watch this folder yet.</span>
        <Button>
          <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
          New monitor
        </Button>
      </div>
      <div className="flex w-[300px] flex-col gap-3.5 pt-2">
        {[150, 190, 120].map((width, index) => (
          <div key={width} className="flex items-center gap-2.5">
            <Skeleton className="size-6" />
            <Skeleton className="h-2.5" style={{ width }} />
            <span className="flex-1" />
            <Skeleton className="h-2.5" style={{ width: [36, 28, 32][index] }} />
          </div>
        ))}
        <div className="h-2" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-2.5 w-full" />
          <Skeleton className="h-2.5 w-[92%]" />
          <Skeleton className="h-2.5 w-[58%]" />
        </div>
      </div>
    </div>
  );
}

function TooltipsAndKbd() {
  return (
    <div className="flex flex-wrap items-start gap-14">
      <div className="flex h-12 items-end gap-40 px-16">
        <Tooltip open>
          <TooltipTrigger render={<span className="size-1" />} />
          <TooltipContent side="top" sideOffset={2}>
            Version history
          </TooltipContent>
        </Tooltip>
        <Tooltip open>
          <TooltipTrigger render={<span className="size-1" />} />
          <TooltipContent side="top" sideOffset={2}>
            Search
            <Kbd keys="mod+k" />
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="flex items-center gap-1.5 pt-1">
        <KbdGroup>
          <Kbd keys="mod" />
          <Kbd>K</Kbd>
        </KbdGroup>
        <span className="w-2.5" />
        <Kbd keys="escape" />
        <Kbd keys="enter" />
      </div>
    </div>
  );
}

export function DataBoard() {
  return (
    <BoardBody>
      <Group title="Badges" note="18 high, radius 6, 11px text. Status badges are for exceptions, not every row. Warnings carry a triangle.">
        <Badges />
      </Group>
      <Group title="Avatars and presence" note="People are circles. Agents are sparkle tiles, so the two never get confused.">
        <Avatars />
      </Group>
      <Group title="Cards" note="Radius 12, a 10% ink line, no shadow. Prefer plain surfaces; use a card only to group a thing you act on.">
        <Cards />
      </Group>
      <Group title="Table" note="36 rows, 32 header, hairlines between. Hover fills, selection tints blue. Numbers right-aligned.">
        <AccountsTable />
      </Group>
      <Group title="Empty state and skeleton" note="Empty: a dashed box, one line, one button. Loading: skeletons in the shape of what's coming.">
        <EmptyAndSkeleton />
      </Group>
      <Group title="Tooltip and kbd" note="Tooltips name the action and its shortcut, nothing more.">
        <TooltipsAndKbd />
      </Group>
    </BoardBody>
  );
}
