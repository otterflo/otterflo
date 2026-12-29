import { useEffect, useId, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { Add01Icon, ArrowDown01Icon, HugeiconsIcon, PencilEdit01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { teamLook, teamVars, type IconTeam } from "@/features/icons/team-look";
import type { InvitationRole } from "@/lib/api/types";
import { composing } from "@/lib/composing";
import { DoneMark, SETUP_FIELD, SETUP_FIELD_WRONG, TextButton } from "./setup-parts";
import { startersLabel, type TeamRow } from "./teams";

/*
 * The rows of a new company's second step: its team folders at the left, its people at the right. A
 * row on the one side stands on the same line as one on the other.
 */

/** `--row` is one row with the space under it, `--gap`. With more than six folders they are a little lower in a window that would cut them otherwise. */
export const ROWS = "flex flex-col gap-(--gap) [--gap:6px] [--row:54px]";
export const MANY_ROWS = "[@media(min-width:860px)_and_(max-height:911px)]:[--gap:4px] [@media(min-width:860px)_and_(max-height:911px)]:[--row:44px]";
const ROW = "flex h-12 shrink-0 items-center gap-2.5";
const LOWER = "[@media(min-width:860px)_and_(max-height:911px)]:h-10";
const NAME = "min-w-0 text-[15px] leading-5";

/** A folder that everyone is in: it can't be switched off or renamed here. */
export function GeneralRow({ team, many }: { team: IconTeam & { name: string }; many: boolean }) {
  return (
    <li style={teamVars(teamLook(team))} className={cn(ROW, many && LOWER, "rounded-[14px] bg-(--team-box) px-3.5")}>
      <TeamFolderSquare team={team} size={20} />
      <span {...CUT} className={cn(NAME, "flex-1 truncate font-medium")}>
        {team.name}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">Everyone</span>
    </li>
  );
}

/** A suggested folder, or one the person added: switched, and renamed in place. Once it is made it only shows that it is there. */
export function FolderRow({
  row,
  many,
  editing,
  problem,
  full,
  onToggle,
  onRename,
  onEdit,
  onDone,
}: {
  row: TeamRow;
  many: boolean;
  editing: boolean;
  problem: string | undefined;
  /** As many folders as setup makes are on already. */
  full: boolean;
  onToggle: (on: boolean) => void;
  onRename: (name: string) => void;
  onEdit: () => void;
  /** `left`: by clicking or tabbing away. `back`: with Escape, to the name from before. */
  onDone: (how: "kept" | "left" | "back") => void;
}) {
  const problemId = useId();
  const hint = row.teamId ? null : row.on ? startersLabel(row.starters) : full ? "That's as many as setup makes. Add more later." : row.note;
  return (
    <li style={teamVars(teamLook(row))} className={cn(ROW, many && LOWER, "rounded-[14px] px-3.5 transition-colors", row.on ? "bg-(--team-box)" : "bg-muted")}>
      <TeamFolderSquare team={row} size={20} className={cn("transition-[opacity,filter]", !row.on && "opacity-50 grayscale")} />
      {editing ? (
        <input
          autoFocus
          aria-label="Folder name"
          placeholder="Folder name"
          maxLength={64}
          value={row.name}
          dir="auto"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => onRename(event.target.value)}
          // Before the page's own keys hear it.
          onKeyDownCapture={(event) => {
            if (composing(event.nativeEvent)) return;
            if (event.key === "Escape" || (event.key === "Enter" && !event.metaKey && !event.ctrlKey)) {
              event.preventDefault();
              event.stopPropagation();
              onDone(event.key === "Escape" ? "back" : "kept");
            }
          }}
          onBlur={() => onDone("left")}
          className={cn(
            "-ml-1.5 h-8 min-w-0 flex-1 rounded-lg border bg-field px-[5px] text-[15px] leading-5 font-medium outline-none max-sm:h-10 max-sm:text-md",
            problem ? "border-destructive" : "border-line-raised focus-visible:border-primary",
          )}
        />
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-[3px]">
          <Hint text={hint}>
            <span {...CUT} onPointerEnter={hint ? undefined : showCutText} className={cn(NAME, "truncate font-medium", !row.on && "text-muted-foreground")}>
              {row.name}
            </span>
          </Hint>
          {row.on && !row.teamId ? (
            <Button variant="ghost" size="icon-sm" data-rename={row.key} aria-label={`Rename ${row.name}`} onClick={onEdit} className="hover:bg-foreground/6 focus-visible:bg-foreground/6 max-sm:size-11">
              <HugeiconsIcon icon={PencilEdit01Icon} strokeWidth={1.5} />
            </Button>
          ) : null}
        </span>
      )}
      {problem ? (
        <span id={problemId} className="max-w-1/2 shrink-0 text-right text-xs text-destructive">
          {problem}
        </span>
      ) : null}
      {row.teamId ? (
        <>
          <DoneMark size={18} />
          <span className="sr-only">This folder is made</span>
        </>
      ) : (
        <Switch
          checked={row.on}
          disabled={!row.on && full}
          onCheckedChange={onToggle}
          aria-label={row.name || "This folder"}
          aria-description={hint ?? undefined}
          // Leaving the name by its own switch would first end the renaming, and move the switch away.
          onPointerDown={(event) => editing && event.preventDefault()}
        />
      )}
    </li>
  );
}

export function AddFolderRow({ many, onClick }: { many: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      data-add-folder
      onClick={onClick}
      className={cn(
        "flex h-11 w-full shrink-0 items-center gap-2.5 rounded-[14px] border-[1.5px] border-dashed border-line-raised px-[12.5px] text-[15px] leading-5 text-link outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
        many && LOWER,
      )}
    >
      <span className="flex size-5 items-center justify-center">
        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      </span>
      Add a folder
    </button>
  );
}

/** Where the rows will be, until the suggestions are there. */
export function FoldersWaiting() {
  return (
    <ul aria-hidden className={ROWS}>
      {Array.from({ length: 6 }, (_, index) => (
        <li key={index} className="h-12 animate-pulse rounded-[14px] bg-muted motion-reduce:animate-none" />
      ))}
    </ul>
  );
}

// People --------------------------------------------------------------------------------------------

/** A folder people can be put in: General, or one that is on, by its row's key. */
export interface PersonFolder extends IconTeam {
  key: string | null;
  name: string;
}

const ROLES: Record<InvitationRole, string> = { member: "Member", admin: "Admin" };

/** The folder somebody comes into, with a menu for it, for what they may do, and to take them off the list. */
export function FolderMenu({
  folders,
  folder,
  role,
  who,
  disabled,
  onFolder,
  onRole,
  onRemove,
  className,
}: {
  folders: readonly PersonFolder[];
  folder: string | null;
  role: InvitationRole;
  /** Whose it is, for a screen reader: "avery@acme.example". */
  who: string;
  disabled?: boolean;
  onFolder: (folder: string | null) => void;
  onRole: (role: InvitationRole) => void;
  onRemove?: () => void;
  className?: string;
}) {
  const picked = folders.find((item) => item.key === folder) ?? folders[0];
  if (!picked) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`${who}: ${picked.name}, ${ROLES[role]}`}
        className={cn(
          "flex h-8 shrink-0 items-center gap-[7px] rounded-lg px-1.5 text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground disabled:opacity-50 aria-expanded:bg-accent aria-expanded:text-foreground max-sm:h-11 max-sm:px-3",
          className,
        )}
      >
        {role === "admin" ? <span>Admin</span> : null}
        <TeamFolderSquare team={picked} size={16} />
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.5} aria-hidden className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Team folder</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={picked.key ?? ""} onValueChange={(value) => onFolder((value as string) || null)}>
            {folders.map((item) => (
              <DropdownMenuRadioItem key={item.key ?? ""} value={item.key ?? ""} closeOnClick>
                <TeamFolderSquare team={item} size={16} />
                <span className="truncate" dir="auto">
                  {item.name}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Joins as</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={role} onValueChange={(value) => onRole(value as InvitationRole)}>
            <DropdownMenuRadioItem value="member" closeOnClick>
              Member
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="admin" closeOnClick>
              Admin
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {onRemove ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onRemove}>Remove</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The people somebody is about to invite: as high as its rows, and with more than four it scrolls rather than make the sheet higher than the folders do. The last one it shows is cut, so that nobody misses the rest. */
export function People({
  typed,
  newest,
  colleagues,
  everyone,
  many,
}: {
  typed: readonly ReactElement[];
  /** Who was added or found last. The list goes to them, the page stays. */
  newest: { email: string } | null;
  colleagues: readonly ReactElement[];
  /** Ticks all colleagues, or none of them. */
  everyone?: { label: string; onClick: () => void };
  many: boolean;
}) {
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = scroller.current;
    const row = newest && list?.querySelector(`[data-person="${CSS.escape(newest.email)}"]`);
    if (!list || !row) return;
    const [frame, box] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
    if (box.top < frame.top) list.scrollTop += box.top - frame.top;
    else if (box.bottom > frame.bottom) list.scrollTop += box.bottom - frame.bottom;
  }, [newest]);
  const count = typed.length + colleagues.length;
  if (count === 0) return null;
  const list = cn(ROWS, many && MANY_ROWS);
  return (
    <div
      ref={scroller}
      // As high as its rows: the last one of a list has no space under it.
      style={{ "--rows": count, "--lists": Math.min(typed.length, 1) + Math.min(colleagues.length, 1), "--label": colleagues.length ? "28px" : "0px" } as CSSProperties}
      className="flex flex-col min-[860px]:max-h-[calc(var(--rows)*var(--row)-var(--lists)*var(--gap)+var(--label))] min-[860px]:min-h-0 min-[860px]:flex-[1_1_calc(min(var(--rows),4.3)*var(--row)+var(--label))] min-[860px]:overflow-y-auto"
    >
      {typed.length ? (
        <ul aria-label="People you added" className={list}>
          {typed}
        </ul>
      ) : null}
      {colleagues.length ? (
        <>
          <div className="flex h-7 shrink-0 items-center justify-between gap-3 px-2 text-xs text-muted-foreground">
            <h3 id={id}>Already on Otterflo</h3>
            {everyone ? (
              <TextButton aria-describedby={id} onClick={everyone.onClick} className="font-normal text-muted-foreground hover:text-foreground focus-visible:text-foreground">
                {everyone.label}
              </TextButton>
            ) : null}
          </div>
          <ul aria-labelledby={id} className={list}>
            {colleagues}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** Somebody who gets an invitation, or has one. A colleague who is on Otterflo already has a tick to leave them out. */
export function PersonRow({
  name,
  email,
  picture,
  pick,
  problem,
  out,
  many,
  children,
}: {
  name?: string;
  email: string;
  picture?: string | null;
  pick?: { checked: boolean; onChange: (checked: boolean) => void };
  /** Why their invitation didn't go out. */
  problem?: string;
  /** Their invitation is out. */
  out?: boolean;
  many: boolean;
  /** Their folder. */
  children?: ReactNode;
}) {
  const label = name || email;
  const second = problem ?? (name ? email : undefined);
  return (
    <li data-person={email.toLowerCase()} className={cn(ROW, many && LOWER, "pr-2 pl-2")}>
      {pick ? <Checkbox checked={pick.checked} onCheckedChange={(checked) => pick.onChange(checked === true)} aria-label={`Invite ${label}`} /> : null}
      <Face name={label} picture={picture} size={24} aria-hidden className={cn("size-[26px] text-[10px]", pick && !pick.checked && "opacity-50")} />
      <span onPointerEnter={showCutText} className="flex min-w-0 flex-1 flex-col text-left">
        <span {...CUT} className={cn(NAME, "truncate", second && "text-sm leading-[18px]", pick && !pick.checked && "text-muted-foreground")}>
          {label}
        </span>
        {second ? (
          <span {...CUT} className={cn("truncate text-2xs leading-[15px]", problem ? "text-destructive" : "text-muted-foreground")}>
            {second}
          </span>
        ) : null}
      </span>
      {out ? (
        <span className="flex shrink-0 items-center pr-1.5">
          <DoneMark size={18} />
          <span className="sr-only">Invited</span>
        </span>
      ) : (
        children
      )}
    </li>
  );
}

/**
 * Where people are added by their address: at Enter, a comma, or a paste. With a domain of the
 * company's own a name is enough, and the rest of the address stands behind it in gray.
 */
export function PersonField({
  ref,
  id,
  text,
  domain,
  problem,
  onText,
  onAdd,
  onRemoveLast,
  many,
  children,
}: {
  ref: Ref<HTMLInputElement>;
  id: string;
  text: string;
  domain: string | null;
  problem: string | null;
  onText: (text: string) => void;
  /** `whole`: only addresses that are complete, because the person is leaving the field. */
  onAdd: (text: string, whole?: boolean) => void;
  onRemoveLast: () => void;
  many: boolean;
  /** The folder for the next one. */
  children: ReactNode;
}) {
  const ghost = domain && !text.includes("@") && !/[\s,;]/.test(text.trim()) ? `@${domain}` : null;
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composing(event.nativeEvent)) return;
    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && text.trim()) {
      event.preventDefault();
      onAdd(text);
    } else if (event.key === "Backspace" && !text) onRemoveLast();
  };
  return (
    <div
      onBlur={(event) => {
        // Going to the folder beside it isn't leaving.
        if (!event.currentTarget.contains(event.relatedTarget) && text.trim()) onAdd(text, true);
      }}
      className={cn(ROW, many && LOWER, SETUP_FIELD, "gap-1 rounded-[14px] pr-[7px] pl-[13px]", problem && SETUP_FIELD_WRONG)}
    >
      <span className="relative flex h-full min-w-0 flex-1 items-center overflow-hidden text-[15px] leading-5 max-sm:text-md">
        {ghost ? (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 flex items-center whitespace-pre text-muted-foreground">
            {text ? <span className="invisible">{text}</span> : "name"}
            {ghost}
          </span>
        ) : null}
        <input
          ref={ref}
          id={id}
          type="text"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="done"
          aria-describedby={`${id}-problem`}
          aria-invalid={problem ? true : undefined}
          placeholder={domain ? undefined : "Add emails"}
          value={text}
          onChange={(event) => {
            const value = event.target.value;
            // A comma ends an address, and so does a space after a whole one. In a name a space is only a space.
            if (value.trim() && (/[,;]\s*$/.test(value) || (/\s$/.test(value) && value.includes("@")))) onAdd(value);
            else onText(value);
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text");
            if (!/[\s,;]/.test(pasted.trim())) return;
            event.preventDefault();
            onAdd(text.trim() ? `${text}, ${pasted}` : pasted);
          }}
          onKeyDown={onKeyDown}
          className="relative h-full w-full min-w-0 bg-transparent outline-none placeholder:text-muted-foreground"
        />
      </span>
      {children}
    </div>
  );
}

/** One short line when the pointer rests on something. `aria-description` says it aloud where it matters. */
export function Hint({ text, children, ...props }: { text: string | null; children: ReactNode } & Omit<ComponentProps<"span">, "children">) {
  const [open, setOpen] = useState(false);
  if (!text) return <>{children}</>;
  return (
    <Tooltip open={open} onOpenChange={(next, { reason }) => setOpen(next && reason !== "trigger-focus")}>
      <TooltipTrigger
        delay={400}
        render={
          <span className="flex min-w-0" {...props}>
            {children}
          </span>
        }
      />
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}
