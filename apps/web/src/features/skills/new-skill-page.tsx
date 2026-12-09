/*
 * New skill (contracts/skills.md, "By hand"; Paper "Skills · New skill", 3YIR-0): a title, "Use
 * this when…", the instructions and files to attach, and where it lives; at the right the SKILL.md
 * it becomes, as it will be saved. Saved, it opens on its page. Or start from a chat that went
 * well: its agent is asked to save what was done there as a skill. Upload or import from GitHub
 * opens the same dialog as the Guide's.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Attachment01Icon, Message01Icon, Cancel01Icon, HugeiconsIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { api } from "@/lib/api";
import { BUILT_IN_AGENT_ID } from "@/lib/agents/agents";
import type { Chat } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { chatsListQuery } from "@/features/chats/api";
import { WindowDragRow } from "@/shell/window-chrome";
import { skillsClient, useSkillsSettle } from "./api";
import { ImportDialog } from "./import-dialog";
import { lastUsed, skillFile, skillFolderPath } from "./model";
import { defaultPlace, type SkillPlace } from "./places";
import { PlacePicker, useSkillPlaces } from "./skill-bits";
import { SkillIcon } from "./skill-icon";
import type { NewSkillSearch } from "./search";

/** What a chat's agent is asked when a chat is saved as a skill (contracts/skills.md, "Save as a skill"). */
export const SAVE_AS_SKILL_MESSAGE = "Save what we did here as a skill";

/** A file to attach: text, at most 256 KiB, as save_skill takes them. */
const MAX_FILE = 256 * 1024;

export function NewSkillPage() {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as NewSkillSearch;
  const settle = useSkillsSettle(workspace.id);
  const places = useSkillPlaces();
  const [picked, setPicked] = useState<SkillPlace | null>(null);
  const place = picked ?? defaultPlace(places, search);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [instructions, setInstructions] = useState("");
  const [files, setFiles] = useState<{ path: string; content: string }[]>([]);
  const [importing, setImporting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const ids = { title: useId(), when: useId(), instructions: useId(), place: useId() };
  const suggesting = search.scope === "personal" && !places.some((each) => each.key === "workspace") && picked === null;

  const create = useMutation({
    mutationFn: () =>
      skillsClient().create(workspace.id, {
        ...place!.target,
        title: title.trim(),
        description: when.trim(),
        instructions: instructions.trim() ? `${instructions.trim()}\n` : `# ${title.trim()}\n`,
        files,
      }),
    onSuccess: (skill) => {
      toast.success(`Saved ${skill.title}`, { description: `In ${skill.path.replace(/^\//, "")}. Agents can use it from their next start.` });
      settle();
      void navigate(at.skill(skill));
    },
    onError: (error) => setProblem(isApiError(error, "conflict") ? `There's already a skill called ${title.trim()} there. Pick another title.` : error.message),
  });

  const attach = async (list: FileList | null) => {
    const added: { path: string; content: string }[] = [];
    for (const file of [...(list ?? [])]) {
      if (file.size > MAX_FILE) {
        toast.error(`${file.name} is over 256 KB`, { description: "Attach templates and checklists as text. Larger files can go in the skill's folder in Files." });
        continue;
      }
      if (/^skill\.md$/i.test(file.name)) {
        toast.error("The instructions are the SKILL.md", { description: "Paste them into Instructions instead." });
        continue;
      }
      added.push({ path: file.name, content: await file.text() });
    }
    setFiles((current) => [...current.filter((file) => !added.some((each) => each.path === file.path)), ...added]);
    if (fileInput.current) fileInput.current.value = "";
  };

  const ready = Boolean(place) && title.trim().length > 0 && when.trim().length > 0;
  const save = () => {
    setProblem(null);
    if (ready && !create.isPending) create.mutate();
  };
  const preview = skillFile({ title: title.trim() || "Untitled skill", description: when.trim() || "Use this when …", instructions });
  const where = place ? skillFolderPath({ scope: place.target.scope, teamName: place.team?.name }, title) : "";

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <WindowDragRow />
      <div className="@container flex min-h-0 flex-1 overflow-y-auto">
        <div className="flex w-full flex-col @[960px]:flex-row">
          <main className="flex w-full shrink-0 flex-col gap-5 px-10 pt-12 pb-14 @[960px]:w-[488px] @[960px]:border-r @[960px]:border-border">
            <header className="flex flex-col gap-2">
              <h1 className="text-[28px] leading-9 font-bold tracking-[-0.02em] text-foreground">New skill</h1>
              <p className="text-[15px] leading-[22px] text-muted-foreground">
                A job your team does the same way every time, step by step. Agents see its title and “use this when” line, and load the rest when the job comes up.
              </p>
            </header>
            {suggesting ? (
              <p className="rounded-lg bg-tint px-3.5 py-2.5 text-[13px] text-tint-foreground">
                Only owners and admins add skills for everyone. Make it yours first; an owner can move it to How we work.
              </p>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.title} className="text-[13px] font-semibold text-foreground">
                Title
              </label>
              <Input id={ids.title} autoFocus value={title} maxLength={120} placeholder="Launch email" onChange={(event) => setTitle(event.target.value)} />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.when} className="text-[13px] font-semibold text-foreground">
                Use this when…
              </label>
              <Textarea
                id={ids.when}
                value={when}
                maxLength={1024}
                placeholder="Use this when writing a launch email for Fernway: the announcement, the countdown, or the day-of email."
                onChange={(event) => setWhen(event.target.value)}
                className="min-h-[64px] text-sm"
              />
              <span className="text-xs text-muted-foreground">Agents pick skills by this line: say the job and when it comes up.</span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.instructions} className="text-[13px] font-semibold text-foreground">
                Instructions
              </label>
              <Textarea
                id={ids.instructions}
                value={instructions}
                placeholder={"## Steps\n1. Start from template.md and keep its three parts.\n2. Subject line under 45 characters.\n\n## Before it goes out\n- Go through checklist.md."}
                onChange={(event) => setInstructions(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    save();
                  }
                }}
                className="min-h-[200px] font-mono text-[13px] leading-5"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {files.map((file) => (
                  <span key={file.path} className="inline-flex h-6 items-center gap-1 rounded-sm bg-muted pr-1 pl-2 text-xs text-foreground">
                    {file.path}
                    <button
                      type="button"
                      aria-label={`Take ${file.path} off`}
                      onClick={() => setFiles((current) => current.filter((each) => each.path !== file.path))}
                      className="flex size-4 items-center justify-center rounded-[3px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
                    >
                      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-3" />
                    </button>
                  </span>
                ))}
                <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => fileInput.current?.click()}>
                  <HugeiconsIcon icon={Attachment01Icon} strokeWidth={1.75} data-icon="inline-start" />
                  Attach files
                </Button>
                <input ref={fileInput} type="file" multiple hidden accept=".md,.txt,.csv,.json,.yaml,.yml,.html,.sh,.py,.js,.ts" onChange={(event) => void attach(event.target.files)} />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span id={ids.place} className="text-[13px] font-semibold text-foreground">
                Lives in
              </span>
              <PlacePicker places={places} value={place} onChange={setPicked} labelId={ids.place} className="max-w-[280px]" />
              {place ? <span className="text-xs text-muted-foreground">{place.hint}</span> : null}
            </div>

            {problem ? (
              <p role="alert" className="text-xs text-destructive">
                {problem}
              </p>
            ) : null}

            <div className="flex items-center gap-2">
              <Button shortcut="mod+enter" loading={create.isPending} disabled={!ready} onClick={save}>
                Save skill
              </Button>
              <Button variant="ghost" onClick={() => setImporting(true)}>
                <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.75} data-icon="inline-start" />
                Upload or import
              </Button>
            </div>

            <FromChats workspaceId={workspace.id} meId={me.user.id} />
          </main>

          <aside aria-label="The SKILL.md it becomes" className="flex min-w-0 flex-1 flex-col gap-4 bg-sidebar px-8 pt-12 pb-14">
            <div className="flex items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-file-skill/12">
                <SkillIcon className="size-4" />
              </span>
              <span className="min-w-0 truncate text-base font-semibold text-foreground">{title.trim() || "Untitled skill"}</span>
              <span className="flex-1" />
              {where ? <span className="truncate text-xs text-muted-foreground">Saves to {where}</span> : null}
            </div>
            <section className="flex min-w-0 flex-col overflow-clip rounded-xl border border-border bg-background">
              <header className="flex h-10 items-center justify-between border-b border-border px-3.5">
                <span className="text-sm font-semibold text-foreground">SKILL.md</span>
                <span className="text-xs text-muted-foreground">As it will be saved</span>
              </header>
              <pre className="max-h-[560px] overflow-auto px-3.5 py-3 font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-foreground">{preview}</pre>
            </section>
            {files.length ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                Files beside it:
                {files.map((file) => (
                  <span key={file.path} className="inline-flex h-6 items-center rounded-sm border border-border bg-background px-2 text-foreground">
                    {file.path}
                  </span>
                ))}
              </div>
            ) : null}
          </aside>
        </div>
      </div>
      <ImportDialog open={importing} onOpenChange={setImporting} target={place?.target ?? null} />
    </ShortcutScope>
  );
}

/** "Or start from a chat that went well": its agent saves what was done there as a skill. */
function FromChats({ workspaceId, meId }: { workspaceId: string; meId: string }) {
  const navigate = useNavigate();
  const chats = useQuery(chatsListQuery(workspaceId));
  const [sending, setSending] = useState<string | null>(null);
  const recent = recentChats(chats.data ?? [], meId);
  if (chats.isPending || recent.length === 0) return null;
  const use = async (chat: Chat) => {
    setSending(chat.id);
    try {
      await api.postMessage(chat.id, { content: SAVE_AS_SKILL_MESSAGE, agent: { id: chat.agentId ?? BUILT_IN_AGENT_ID } });
      void navigate(at.chat(chat));
    } catch (error) {
      toast.error("Couldn't ask the chat's agent", { description: error instanceof Error ? error.message : undefined });
      setSending(null);
    }
  };
  return (
    <section aria-label="Or start from a chat that went well" className="flex flex-col gap-1 border-t border-border pt-5">
      <h2 className="pb-1 text-[13px] font-semibold text-foreground">Or start from a chat that went well</h2>
      {recent.map((chat) => (
        <div key={chat.id} className="group/row flex h-8 items-center gap-2.5 rounded-md px-2 hover:bg-sidebar">
          <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm text-foreground">{chat.title || "Untitled chat"}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{lastUsed(chat.updatedAt)}</span>
          <Button
            size="sm"
            variant="ghost"
            className={cn("shrink-0 text-link", sending !== chat.id && "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")}
            loading={sending === chat.id}
            disabled={sending !== null || chat.access === "view"}
            onClick={() => void use(chat)}
          >
            Use
          </Button>
        </div>
      ))}
      <p className="px-2 pt-1 text-xs text-muted-foreground">Its agent drafts the skill from the chat and saves it, with Undo.</p>
    </section>
  );
}

/** The person's latest chats they can reply in, at most 4. */
export function recentChats(chats: readonly Chat[], _meId: string, limit = 4): Chat[] {
  return chats
    .filter((chat) => !chat.archived && chat.access !== "view")
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, limit);
}
