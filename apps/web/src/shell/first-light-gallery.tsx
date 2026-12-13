import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIcon } from "@otterflo/ui/components/activity-icon";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { AgentReply, ChatThread, DesignToolButton, DesignToolbar, OtterAgentIcon, PluginItem, TaskGroup, TaskRow, UserMessage } from "@otterflo/ui/components/first-light";
import { FirstLightFileIcon } from "@otterflo/ui/components/first-light-file-icon";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Input } from "@otterflo/ui/components/input";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Switch } from "@otterflo/ui/components/switch";
import { TaskPriorityIcon, TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { Textarea } from "@otterflo/ui/components/textarea";
import { TooltipProvider } from "@otterflo/ui/components/tooltip";
import {
  Add01Icon,
  ArrowUp02Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  DashboardSquare01Icon,
  File02Icon,
  HugeiconsIcon,
  Layers01Icon,
  MinusSignIcon,
  RefreshIcon,
  Search01Icon,
  SlidersHorizontalIcon,
  TextBoldIcon,
  TextItalicIcon,
  UserGroupIcon,
  ViewIcon,
} from "@otterflo/ui/lib/icons";
import { PortalContainerProvider } from "@otterflo/ui/lib/portal-container";
import { initials, taskStatusLabels, type TaskPriority, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { LIST_STATUSES } from "@/features/tasks/board";
import { BOARDS } from "@/routes/dev/components";
import { GalleryThemeContext, PinnedExamplesContext } from "@/routes/dev/gallery-kit";
import { FirstLightFiles } from "./first-light-files";
import { FirstLightTeamspaces } from "./first-light-teamspaces";
import { FirstLightWorkspace } from "./first-light-workspace";

// /dev/first-light. Color labels for the shared .light and .dark tokens in globals.css.
const palette = [
  ["Ink", "--foreground", "#0E0F12", "#F5F5F5"],
  ["Secondary", "--muted-foreground", "#555E6E", "#B4B4B4"],
  ["Line", "--border", "#E5E6EB", "#383838"],
  ["Sidebar", "--sidebar", "#F8F8FA", "#232323"],
  ["Canvas", "--background", "#FFFFFF", "#181818"],
  ["Selection", "--tint", "#EAF1FE", "#223558"],
  ["Action", "--primary", "#1559E8", "#2462E2"],
];

const heading = "text-[32px] leading-[38px] font-semibold tracking-[-0.035em]";
const subheading = "text-md font-semibold tracking-[-0.015em]";
const copy = "text-md leading-[26px]";

const sections = [
  { id: "foundations", title: "Foundations", icon: <HugeiconsIcon icon={Layers01Icon} size={18} />, Example: Foundations },
  { id: "controls", title: "Controls", icon: <HugeiconsIcon icon={SlidersHorizontalIcon} size={18} />, Example: Controls },
  { id: "catalog", title: "Component index", icon: <ActivityIcon icon="apps" size={20} />, Example: ComponentIndex },
  { id: "chat", title: "Chat", icon: <ActivityIcon icon="chats" size={20} />, Example: Chat },
  { id: "tasks", title: "Tasks", icon: <ActivityIcon icon="tasks" size={20} />, Example: Tasks },
  { id: "plugins", title: "Plugins", icon: <ActivityIcon icon="plugins" size={20} />, Example: Plugins },
  { id: "design", title: "Designs", icon: <ActivityIcon icon="design" size={20} />, Example: Design },
  { id: "team-folders", title: "Team Folders", icon: <HugeiconsIcon icon={UserGroupIcon} size={18} />, Example: Teamspaces },
  { id: "file-icons", title: "File icons", icon: <HugeiconsIcon icon={File02Icon} size={18} />, Example: FileIcons },
  { id: "workspace-icons", title: "Workspace icons", icon: <HugeiconsIcon icon={DashboardSquare01Icon} size={18} />, Example: WorkspaceIcons },
];

function currentView() {
  return sections.find(({ id }) => id === globalThis.location?.hash.slice(1)) ?? sections[0];
}

export function FirstLightGallery() {
  const [view, setView] = useState(currentView);
  const [revision, setRevision] = useState(0);
  const [dark, setDark] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const navigate = () => {
      setView(currentView());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  return (
    <div
      ref={setContainer}
      className={cn(dark ? "dark" : "light", "flex min-h-dvh flex-col bg-background text-sm text-foreground md:flex-row")}
    >
      <aside className="flex shrink-0 flex-col gap-4 border-b bg-sidebar px-4 py-5 md:sticky md:top-0 md:h-dvh md:w-56 md:gap-8 md:overflow-y-auto md:border-r md:border-b-0 md:py-9">
        <header className="flex items-center gap-4 px-2 md:flex-col md:items-start md:gap-3">
          <OtterLockup capHeight={17} />
          <span className="text-xs text-muted-foreground">First Light</span>
        </header>
        <nav aria-label="Component library" className="flex flex-wrap gap-1 md:flex-col md:flex-nowrap">
          {sections.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              aria-current={view === item ? "page" : undefined}
              className="flex h-9 items-center gap-2.5 rounded-md px-2 text-muted-foreground hover:bg-accent focus-visible:bg-accent aria-[current=page]:bg-tint aria-[current=page]:text-tint-foreground md:px-3 md:[&:nth-child(4)]:mt-6"
            >
              <span aria-hidden className="hidden w-5 justify-center md:flex">
                {item.icon}
              </span>
              {item.title}
            </a>
          ))}
        </nav>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 md:flex-col md:items-start">
          <label className="flex h-8 items-center gap-3 px-2 md:mb-4 md:w-full md:justify-between">
            Dark mode <Switch checked={dark} onCheckedChange={setDark} aria-label="Dark mode" />
          </label>
          <span className="hidden px-2 text-xs text-muted-foreground md:inline">Local demo · Sample data</span>
          <Button variant="ghost" onClick={() => setRevision((n) => n + 1)}>
            <HugeiconsIcon aria-hidden icon={RefreshIcon} data-icon="inline-start" />
            Reset demo
          </Button>
        </div>
      </aside>
      <PortalContainerProvider container={container}>
        <main key={revision} className="mx-auto w-full min-w-0 max-w-[1088px] px-5 py-8 md:px-12 md:py-16 xl:px-16">
          {sections.map(({ id, Example }) => (
            <div key={id} hidden={view.id !== id}>
              {(id !== "catalog" || view.id === id) && <Example dark={dark} />}
            </div>
          ))}
        </main>
      </PortalContainerProvider>
    </div>
  );
}

function PageTitle({ children, actions, campaign = true }: { children: ReactNode; actions?: ReactNode; campaign?: boolean }) {
  return (
    <header className="mb-10 flex flex-wrap items-end justify-between gap-4">
      <div>
        {campaign && (
          <p className="mb-1.5 text-xs text-muted-foreground">
            Hearth &amp; Co. <span className="mx-1.5">/</span> Holiday drop
          </p>
        )}
        <h1 className={heading}>{children}</h1>
      </div>
      {actions}
    </header>
  );
}

function Teamspaces() {
  return (
    <>
      <PageTitle campaign={false}>Team folder icons</PageTitle>
      <FirstLightTeamspaces />
    </>
  );
}

function FileIcons() {
  return (
    <>
      <PageTitle campaign={false} actions={<p className="pb-1 text-muted-foreground">Type a file name or choose an icon below.</p>}>
        File icons
      </PageTitle>
      <FirstLightFiles />
    </>
  );
}

function WorkspaceIcons() {
  return (
    <>
      <PageTitle campaign={false} actions={<p className="pb-1 text-muted-foreground">Select an item to see its type and location.</p>}>
        Workspace icons
      </PageTitle>
      <FirstLightWorkspace />
    </>
  );
}

// Reuse the real specimens. Mount only the active board since some include open dialogs.
const catalogBoards = BOARDS.filter(({ id }) => id !== "foundations");

function ComponentIndex({ dark }: { dark: boolean }) {
  const [active, setActive] = useState(catalogBoards[0]!);
  const Board = active.board;
  useEffect(() => {
    // The command palette scrolls its first result into view on mount. Keep the
    // category buttons in view without interfering with later keyboard navigation.
    const frame = requestAnimationFrame(() => window.scrollTo(0, 0));
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return (
    <>
      <PageTitle campaign={false}>Component index</PageTitle>
      <nav aria-label="Component categories" className="mb-9 flex flex-wrap gap-1 border-b border-border pb-4">
        {catalogBoards.map((item) => (
          <Button
            key={item.id}
            variant={item === active ? "secondary" : "ghost"}
            aria-pressed={item === active}
            onClick={() => setActive(item)}
          >
            {item.title}
          </Button>
        ))}
      </nav>
      <GalleryThemeContext.Provider value={dark ? "dark" : "light"}>
        <TooltipProvider>
          <div className="overflow-x-auto pb-6" data-gallery-theme={dark ? "dark" : "light"}>
            <PinnedExamplesContext.Provider value={false}>
              <Board />
            </PinnedExamplesContext.Provider>
          </div>
        </TooltipProvider>
      </GalleryThemeContext.Provider>
    </>
  );
}

function Foundations({ dark }: { dark: boolean }) {
  return (
    <>
      <PageTitle campaign={false}>Foundations</PageTitle>
      <div className="mb-12 flex flex-wrap items-center justify-center gap-8 rounded-xl bg-sidebar px-6 py-12 sm:gap-16">
        <OtterLockup capHeight={40} className="h-auto max-w-full" />
        <OtterMark variant="tile" size={68} title="App icon" />
      </div>
      <h2 className={subheading}>File icons</h2>
      <ul className="mt-4 mb-12 flex flex-wrap gap-x-10 gap-y-3">
        {([
          ["md", "Markdown"],
          ["csv", "CSV"],
          ["design", "Design"],
          ["task", "Task"],
          ["project", "Project"],
        ] as const).map(([kind, label]) => (
          <li key={kind} className="flex items-center gap-2">
            <FirstLightFileIcon kind={kind} />
            {label}
          </li>
        ))}
      </ul>
      <h2 className={subheading}>Color</h2>
      <dl className="mt-5 mb-12 grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-7">
        {palette.map(([name, token, light, night]) => (
          <div key={token}>
            <dt className="font-medium">
              <span className="mb-3 block h-16 rounded-lg border border-foreground/10" style={{ backgroundColor: `var(${token})` }} />
              {name}
            </dt>
            <dd className="mt-1 text-xs text-muted-foreground">{dark ? night : light}</dd>
          </div>
        ))}
      </dl>
      <h2 className={subheading}>Typography</h2>
      <dl className="mt-3 divide-y">
        {[
          ["Heading", "32 / 38", heading, "Holiday drop"],
          ["Conversation", "16 / 26", copy, "All three colors are ready for the collection page."],
          ["Interface", "14 / 20", "text-sm font-medium", "Review product photos"],
          ["Metadata", "13 / 18", "text-xs text-muted-foreground", "Edited 10 minutes ago"],
        ].map(([label, size, style, sample]) => (
          <div key={label} className="grid items-center gap-3 py-4 sm:grid-cols-[220px_1fr]">
            <dt className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="w-24">{label}</span>
              {size}
            </dt>
            <dd className={style}>{sample}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function Controls() {
  const [name, setName] = useState("Holiday drop");
  const [enabled, setEnabled] = useState(true);
  const [notify, setNotify] = useState(true);
  const [saved, setSaved] = useState(false);
  const invalid = !name.trim();
  return (
    <>
      <PageTitle campaign={false}>Controls</PageTitle>
      <div className="grid gap-12 lg:grid-cols-2 lg:gap-20">
        <form
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(true);
          }}
        >
          <h2 className={subheading}>Project settings</h2>
          <Field>
            <FieldLabel htmlFor="campaign">Project name</FieldLabel>
            <Input
              id="campaign"
              value={name}
              aria-invalid={invalid}
              aria-describedby="campaign-hint"
              onChange={(e) => {
                setName(e.target.value);
                setSaved(false);
              }}
            />
            {invalid ? (
              <FieldError id="campaign-hint">Enter a project name.</FieldError>
            ) : (
              <FieldDescription id="campaign-hint">Shown in the team folder and in search.</FieldDescription>
            )}
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor="review">Require review before publishing</FieldLabel>
            <Switch
              id="review"
              checked={enabled}
              onCheckedChange={(next) => {
                setEnabled(next);
                setSaved(false);
              }}
            />
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id="notify"
              disabled={!enabled}
              checked={enabled && notify}
              onCheckedChange={(next) => {
                setNotify(next);
                setSaved(false);
              }}
            />
            <FieldLabel htmlFor="notify">Notify me when a draft is ready</FieldLabel>
          </Field>
          <div className="flex items-center gap-3">
            <Button size="lg" type="submit" disabled={invalid || saved}>
              Save changes
            </Button>
            <Button
              variant="ghost"
              type="button"
              onClick={() => {
                setName("Holiday drop");
                setEnabled(true);
                setNotify(true);
                setSaved(false);
              }}
            >
              Reset
            </Button>
            {saved && (
              <span className="text-xs text-success" role="status">
                Saved locally
              </span>
            )}
          </div>
        </form>
        <section className="flex flex-col gap-6">
          <h2 className={subheading}>Button states</h2>
          <div className="flex flex-wrap items-center gap-3">
            <Button loading>Saving</Button>
            <Button disabled variant="outline">
              Publish
            </Button>
          </div>
          <h2 className={cn(subheading, "mt-4")}>Validation</h2>
          <Field>
            <FieldLabel htmlFor="email">Reviewer email</FieldLabel>
            <ReviewerEmail />
          </Field>
        </section>
      </div>
    </>
  );
}

function ReviewerEmail() {
  const [email, setEmail] = useState("maya@");
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  return (
    <>
      <Input type="email" id="email" value={email} aria-invalid={!valid} aria-describedby="email-hint" onChange={(e) => setEmail(e.target.value)} />
      {valid ? (
        <span id="email-hint" role="status" className="text-xs text-success">
          Ready to invite
        </span>
      ) : (
        <FieldError id="email-hint">Enter a full email address.</FieldError>
      )}
    </>
  );
}

function Chat() {
  const [decision, setDecision] = useState("");
  const [draft, setDraft] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const composer = useRef<HTMLFormElement>(null);
  // Simulate one work step locally. The preview never starts an agent or sends a request.
  useEffect(() => {
    if (!notes.length) return;
    composer.current?.scrollIntoView({ block: "nearest" });
    const timer = window.setTimeout(() => setWorking(false), 1800);
    return () => window.clearTimeout(timer);
  }, [notes]);
  function send() {
    if (!draft.trim()) return;
    setNotes([...notes, draft.trim()]);
    setWorking(true);
    setDraft("");
  }
  return (
    <div className="mx-auto max-w-[720px]">
      <PageTitle>Launch check-in</PageTitle>
      <ChatThread>
        <UserMessage>What’s left before we open the holiday shop? Update the launch brief, too.</UserMessage>
        <AgentReply
          summary="Worked for 42 seconds"
          steps={
            <ol className="space-y-1 border-l pl-4">
              <li>Checked 3 products in Shopify</li>
              <li>Compared the launch brief with the shipping schedule</li>
              <li>Updated the order cutoff in Launch brief.md</li>
            </ol>
          }
          review={
            <div className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
              <FirstLightFileIcon kind="md" size={20} />
              <span className="mr-auto font-medium">Launch brief.md</span>
              {decision ? (
                <span role="status" className="text-muted-foreground">
                  {decision}
                </span>
              ) : (
                <>
                  <Button variant="ghost" onClick={() => setDecision("Change rewound")}>
                    Rewind
                  </Button>
                  <Button onClick={() => setDecision("Change kept")}>Keep</Button>
                </>
              )}
            </div>
          }
        >
          <p>
            The shop is ready. <strong className="font-semibold">One thing needs your review</strong> before the email goes out.
          </p>
          <p>
            All three colors are in stock. The email still promises delivery by December 24 for orders placed through December 19. The warehouse needs those
            orders by December 17.
          </p>
          <p>I moved the cutoff up two days in the launch brief. Once you approve the date, we can update the email to match.</p>
        </AgentReply>
        {notes.map((note, i) => (
          <UserMessage key={i}>{note}</UserMessage>
        ))}
        {notes.length > 0 && (
          <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <HalftoneSea state={working ? "working" : "done"} />
            {working ? "Adding your follow-up…" : "Follow-up added to the demo"}
          </div>
        )}
      </ChatThread>
      <div className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-1 px-1 pb-2 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          Working in
          <FirstLightFileIcon kind="project" size={18} />
          Holiday drop
        </span>
        <span className="inline-flex items-center gap-1.5">
          <OtterAgentIcon />
          Automatic
        </span>
      </div>
      <form
        ref={composer}
        className="flex flex-col gap-2 rounded-2xl border p-3 focus-within:border-border-focus"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <Textarea
          className="max-h-40 min-h-12 border-0 p-1 text-md leading-[26px]"
          value={draft}
          aria-label="Reply"
          placeholder="Write a follow-up…"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        <div className="flex items-center gap-2 pl-1">
          <AgentTile size="sm" label="Otterflo" />
          <span className="font-medium">Auto</span>
          <span className="mr-auto text-xs text-muted-foreground">Medium</span>
          <Button type="submit" size="icon-lg" aria-label="Send reply" disabled={!draft.trim()}>
            <HugeiconsIcon icon={ArrowUp02Icon} />
          </Button>
        </div>
      </form>
    </div>
  );
}

type SampleTask = { id: string; title: string; status: TaskStatus; owner: string; due: string; priority: TaskPriority };

const initialTasks: SampleTask[] = [
  { id: "HC-32", title: "Confirm the order cutoff for holiday delivery", status: "in_review", owner: "You", due: "Today", priority: "urgent" },
  { id: "HC-31", title: "Review the gift guide cover", status: "in_review", owner: "Maya Lee", due: "Today", priority: "medium" },
  { id: "HC-29", title: "Update the shipping FAQ", status: "in_progress", owner: "Otterflo", due: "Dec 13", priority: "high" },
  { id: "HC-28", title: "Crop product photos for mobile", status: "in_progress", owner: "Alex Bell", due: "Dec 14", priority: "medium" },
  { id: "HC-27", title: "Send the early access email", status: "todo", owner: "You", due: "Dec 15", priority: "high" },
  { id: "HC-24", title: "Match product names to Shopify", status: "done", owner: "Otterflo", due: "Dec 11", priority: "low" },
];

function Tasks() {
  const [tasks, setTasks] = useState(initialTasks);
  const [mine, setMine] = useState(false);
  const [edit, setEdit] = useState<SampleTask | null>(null);
  function save(updated: SampleTask) {
    const index = tasks.findIndex((task) => task.id === updated.id);
    setTasks(index === -1 ? [...tasks, updated] : tasks.with(index, updated));
    setEdit(null);
  }
  const create = () =>
    setEdit({ id: `HC-${33 + tasks.length - initialTasks.length}`, title: "", status: "todo", owner: "You", due: "Today", priority: "medium" });
  return (
    <>
      <PageTitle
        actions={
          <div className="flex items-center gap-3">
            <label className="mr-2 flex items-center gap-2 text-xs">
              Only mine <Switch checked={mine} onCheckedChange={setMine} />
            </label>
            <Button size="lg" onClick={create}>
              <HugeiconsIcon icon={Add01Icon} data-icon="inline-start" />
              New task
            </Button>
          </div>
        }
      >
        Tasks
      </PageTitle>
      <div className="flex flex-col gap-5">
        {LIST_STATUSES.map((status) => {
          const rows = tasks.filter((t) => t.status === status && (!mine || t.owner === "You"));
          return rows.length ? (
            <TaskGroup key={status} label={taskStatusLabels[status]} count={rows.length} defaultOpen={status !== "done" && status !== "canceled"}>
              {rows.map((task) => (
                <TaskRow
                  key={task.id}
                  identifier={task.id}
                  title={task.title}
                  onOpen={() => setEdit(task)}
                  status={
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`${status === "done" ? "Reopen" : "Complete"} ${task.id}`}
                      onClick={() => save({ ...task, status: status === "done" ? "todo" : "done" })}
                    >
                      <TaskStatusIcon status={status} />
                    </Button>
                  }
                  priority={<TaskPriorityIcon priority={task.priority} label />}
                  due={task.due}
                  owner={
                    task.owner === "Otterflo" ? (
                      <AgentTile label="Otterflo" />
                    ) : (
                      <span title={task.owner} className="flex size-6 items-center justify-center rounded-full bg-muted text-2xs font-medium">
                        {initials(task.owner)}
                      </span>
                    )
                  }
                />
              ))}
            </TaskGroup>
          ) : null;
        })}
      </div>
      <Dialog
        open={Boolean(edit)}
        onOpenChange={(open) => {
          if (!open) setEdit(null);
        }}
      >
        {edit && (
          <DialogContent>
            <DialogTitle>{edit.id} · Holiday drop</DialogTitle>
            <form
              className="grid gap-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (edit.title.trim()) save({ ...edit, title: edit.title.trim() });
              }}
            >
              <Field>
                <FieldLabel htmlFor="task-name">Task name</FieldLabel>
                <Input id="task-name" required value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="task-status">Status</FieldLabel>
                <Select
                  value={edit.status}
                  onValueChange={(status) => {
                    if (status) setEdit({ ...edit, status });
                  }}
                >
                  <SelectTrigger id="task-status">
                    <SelectValue>{taskStatusLabels[edit.status]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {LIST_STATUSES.map((status) => (
                      <SelectItem key={status} value={status}>
                        <TaskStatusIcon status={status} />
                        {taskStatusLabels[status]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Button className="justify-self-end" type="submit" disabled={!edit.title.trim()}>
                Save task
              </Button>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

// Sample accounts only. ProviderTile draws the local marks, including artwork from
// https://github.com/gilbarbara/logos/tree/main/logos, owned by the respective brands.
const catalog = [
  { name: "Gmail", provider: "gmail", description: "Find messages and draft replies." },
  { name: "Shopify", provider: "shopify", description: "Check stock and follow orders." },
  { name: "Postgres", provider: "postgres", description: "Browse tables and views in a database." },
  { name: "Slack", provider: "slack", description: "Search channels and send updates." },
  { name: "Google Drive", provider: "google-drive", description: "Find briefs and shared files." },
  { name: "Linear", provider: "linear", description: "Create issues and track projects." },
  { name: "Dropbox", provider: "dropbox", description: "Find and share campaign assets." },
];

function Plugins() {
  const [query, setQuery] = useState("");
  const [connected, setConnected] = useState(["Gmail", "Shopify"]);
  const [selected, setSelected] = useState<(typeof catalog)[number] | null>(null);
  const matches = catalog.filter(({ name, description }) => (name + " " + description).toLowerCase().includes(query.trim().toLowerCase()));
  const active = selected && connected.includes(selected.name);
  return (
    <>
      <PageTitle actions={<p className="pb-1 text-muted-foreground">Sample connections only</p>}>Plugins</PageTitle>
      <div className="relative mb-10">
        <HugeiconsIcon icon={Search01Icon} size={17} aria-hidden className="absolute top-3 left-3 text-muted-foreground" />
        <Input
          type="search"
          value={query}
          aria-label="Search plugins"
          placeholder="Search plugins and actions"
          className="h-10 rounded-lg pl-10"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {!matches.length && (
        <p role="status">
          No matching plugins.{" "}
          <Button variant="link" onClick={() => setQuery("")}>
            Clear search
          </Button>
        </p>
      )}
      {[true, false].map((installed) => {
        const items = matches.filter((p) => connected.includes(p.name) === installed);
        return items.length ? (
          <section key={String(installed)} className="mb-10">
            <h2 className={cn(subheading, "mb-3")}>{installed ? "Connected" : "Browse"}</h2>
            <div className="grid gap-x-14 lg:grid-cols-2">
              {items.map((p) => (
                <PluginItem
                  key={p.name}
                  name={p.name}
                  logo={<ProviderTile provider={p.provider} size={28} />}
                  description={p.description}
                  onOpen={() => setSelected(p)}
                  action={
                    <Button variant="ghost" size="icon-lg" aria-label={`${installed ? "Manage" : "Connect"} ${p.name}`} onClick={() => setSelected(p)}>
                      <HugeiconsIcon aria-hidden icon={installed ? CheckmarkCircle02Icon : Add01Icon} className={installed ? "text-success" : ""} />
                    </Button>
                  }
                />
              ))}
            </div>
          </section>
        ) : null;
      })}
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        {selected && (
          <DialogContent>
            <ProviderTile provider={selected.provider} size={36} />
            <DialogTitle>{selected.name}</DialogTitle>
            <DialogDescription>{selected.description} This preview only changes the sample workspace.</DialogDescription>
            <Button
              variant={active ? "destructive" : "default"}
              className="justify-self-end"
              onClick={() => {
                setConnected(active ? connected.filter((name) => name !== selected.name) : [...connected, selected.name]);
                setSelected(null);
              }}
            >
              {active ? "Disconnect" : "Connect"}
            </Button>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

const layers = [
  { name: "Heading", text: "Home for the holidays", size: 58, bold: false, italic: false },
  { name: "Caption", text: "The winter collection · December 15", size: 17, bold: false, italic: false },
];

function Design() {
  const [preview, setPreview] = useState(false);
  const [selection, setSelection] = useState(0);
  const [artwork, setArtwork] = useState(layers);
  const layer = artwork[selection];
  const adjust = (change: Partial<typeof layer>) => setArtwork(artwork.map((item, i) => (i === selection ? { ...item, ...change } : item)));
  return (
    <>
      <PageTitle
        actions={
          <div className="flex gap-2">
            {!preview && (
              <Button
                variant="ghost"
                onClick={() => {
                  setArtwork(layers);
                  setSelection(0);
                }}
              >
                Reset
              </Button>
            )}
            <Button size="lg" variant="outline" onClick={() => setPreview(!preview)}>
              <HugeiconsIcon icon={preview ? Cancel01Icon : ViewIcon} data-icon="inline-start" />
              {preview ? "Exit preview" : "Preview"}
            </Button>
          </div>
        }
      >
        Gift guide cover
      </PageTitle>
      <div className="flex flex-col items-center gap-7 rounded-xl bg-sidebar px-3 py-6 sm:px-8 sm:py-10">
        <div className="@container relative flex aspect-[8/5] w-full max-w-[min(720px,85dvh)] flex-col justify-between overflow-hidden bg-[#133C31] py-[4%] text-[#FFF6E2] shadow-popover">
          <div className="ml-[7%] text-[2.45cqw] font-medium tracking-tight">Hearth &amp; Co.</div>
          <svg className="absolute top-[10%] -right-[13%] w-1/2" viewBox="0 0 300 300" aria-hidden>
            {Array.from({ length: 16 }, (_, i) => (
              <g key={i} transform={`rotate(${i * 22.5} 150 150)`}>
                <path d="M150 150 L128 60 L150 2 Z" fill="#FFB181" />
                <path d="M150 150 L172 60 L150 2 Z" fill="#E66745" />
              </g>
            ))}
          </svg>
          {artwork.map((item, i) => {
            const textStyle = { fontSize: `${item.size / 7.2}cqw`, fontWeight: item.bold ? 700 : 400, fontStyle: item.italic ? "italic" : "normal" };
            const base = cn("relative ml-[7%] w-fit max-w-[53%] text-left text-balance", i === 0 && "font-serif leading-[1.02] tracking-[-0.035em]");
            return preview ? (
              <div key={item.name} className={base} style={textStyle}>
                {item.text}
              </div>
            ) : (
              <button
                key={item.name}
                className={cn(
                  base,
                  "outline-offset-4 hover:outline hover:outline-white/60 focus-visible:outline-2 focus-visible:outline-white",
                  i === selection && "outline-2 outline-[#76ABFF]",
                )}
                style={textStyle}
                aria-pressed={i === selection}
                onClick={() => setSelection(i)}
              >
                {item.text}
              </button>
            );
          })}
        </div>
        {!preview && (
          <DesignToolbar label={layer.name}>
            <DesignToolButton
              size="icon"
              aria-label="Decrease size"
              disabled={layer.size <= layers[selection].size - 6}
              onClick={() => adjust({ size: layer.size - 1 })}
            >
              <HugeiconsIcon icon={MinusSignIcon} />
            </DesignToolButton>
            <span aria-live="polite" className="min-w-10 text-center text-xs tabular-nums">
              {layer.size} px
            </span>
            <DesignToolButton
              size="icon"
              aria-label="Increase size"
              disabled={layer.size >= layers[selection].size + 6}
              onClick={() => adjust({ size: layer.size + 1 })}
            >
              <HugeiconsIcon icon={Add01Icon} />
            </DesignToolButton>
            <DesignToolButton size="icon" aria-label="Bold" aria-pressed={layer.bold} onClick={() => adjust({ bold: !layer.bold })}>
              <HugeiconsIcon icon={TextBoldIcon} />
            </DesignToolButton>
            <DesignToolButton size="icon" aria-label="Italic" aria-pressed={layer.italic} onClick={() => adjust({ italic: !layer.italic })}>
              <HugeiconsIcon icon={TextItalicIcon} />
            </DesignToolButton>
          </DesignToolbar>
        )}
      </div>
    </>
  );
}
