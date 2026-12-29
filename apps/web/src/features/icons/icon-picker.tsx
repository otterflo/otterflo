import { useContext, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { HugeiconsIcon, Image01Icon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { isStringArray, useStoredState } from "@/lib/local-storage";
import { errorMessage } from "@/features/tasks/api";
import { EMOJI_GROUPS, searchEmoji, type EmojiEntry } from "./emoji-data";
import { FolderChoices } from "./folder-choices";
import { ICON_COLOR_KEYS, ICON_COLORS, ICON_NAMES, ICONS, iconColorCss, type IconColorKey } from "./icon-set";
import { folderIconName, formatFolderIcon, formatIcon, parseIcon } from "./icon-value";
import { UploadGlyph } from "./item-icon";
import { useIconUploads, useUploadIcon } from "./queries";

/*
 * The icon picker (Paper board "Icons for anything"): tabs Emoji, Icons and Upload, and Remove.
 * 320 wide with 12 inside; 34 px cells with 20 px glyphs, 3 px apart. Picking sets the icon and
 * closes the picker; Remove clears it. Icons are set by people only, so the picker is never shown
 * in a view that can't change the item.
 */

const RECENT_KEY = "otterflo.icons.recentEmoji";
const MAX_RECENT = 16;

type Tab = "emoji" | "icons" | "upload";

type PickerProps = {
  value: string | null;
  onPick: (icon: string | null) => void;
  folder?: boolean;
};

function initialTab(value: string | null): Tab {
  const parsed = parseIcon(value);
  if (parsed?.kind === "icon") return "icons";
  if (parsed?.kind === "upload") return "upload";
  return "emoji";
}

/** The picker in a popover on `trigger`. `onPick(null)` is Remove. */
export function IconPicker({
  value,
  onPick,
  folder,
  trigger,
  open,
  onOpenChange,
  align = "start",
}: PickerProps & {
  trigger: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: "start" | "center" | "end";
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align={align} className="w-80 gap-0 p-3">
        {isOpen ? (
          <IconPickerPanel
            value={value}
            folder={folder}
            onPick={(icon) => {
              onPick(icon);
              setOpen(false);
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** The picker's panel, for a popover or a menu of its own. */
export function IconPickerPanel({ value, onPick, folder = false }: PickerProps) {
  const [tab, setTab] = useState<Tab>(() => (folder && !value ? "icons" : initialTab(value)));
  return (
    <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)} className="gap-3">
      <div className="flex items-center justify-between border-b border-border">
        <TabsList variant="line" className="h-8 w-auto gap-4 border-b-0 group-data-horizontal/tabs:h-8 group-data-horizontal/tabs:border-b-0">
          <TabsTrigger value="emoji" className="text-[13px]">Emoji</TabsTrigger>
          <TabsTrigger value="icons" className="text-[13px]">Icons</TabsTrigger>
          <TabsTrigger value="upload" className="text-[13px]">Upload</TabsTrigger>
        </TabsList>
        <button
          type="button"
          disabled={!value}
          onClick={() => onPick(null)}
          className="h-8 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50"
        >
          Remove
        </button>
      </div>
      <TabsContent value="emoji">
        <EmojiTab value={value} onPick={onPick} />
      </TabsContent>
      <TabsContent value="icons">
        <IconsTab value={value} onPick={onPick} folder={folder} />
      </TabsContent>
      <TabsContent value="upload">
        <UploadTab value={value} onPick={onPick} />
      </TabsContent>
    </Tabs>
  );
}

function Cell({ selected, label, onClick, children }: { selected: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      title={label}
      onClick={onClick}
      className={cn(
        "flex size-[34px] shrink-0 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:bg-accent",
        selected && "bg-selected hover:bg-selected-hover focus-visible:bg-selected-hover",
      )}
    >
      {children}
    </button>
  );
}

function EmojiGrid({ entries, value, onPick }: { entries: EmojiEntry[]; value: string | null; onPick: (emoji: string) => void }) {
  return (
    <div className="flex flex-wrap gap-[3px]">
      {entries.map((entry) => (
        <Cell key={entry.emoji} label={entry.words[0] ?? entry.emoji} selected={value === entry.emoji} onClick={() => onPick(entry.emoji)}>
          <span aria-hidden className="text-[20px] leading-6">
            {entry.emoji}
          </span>
        </Cell>
      ))}
    </div>
  );
}

const SECTION = "text-[11px] leading-[14px] text-muted-foreground";

function EmojiTab({ value, onPick }: { value: string | null; onPick: (icon: string) => void }) {
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useStoredState<string[]>(RECENT_KEY, [], isStringArray);
  const pick = (emoji: string) => {
    setRecent((previous) => [emoji, ...previous.filter((item) => item !== emoji)].slice(0, MAX_RECENT));
    onPick(emoji);
  };
  const found = query.trim() ? searchEmoji(query) : null;
  const recentEntries = recent.filter((emoji) => parseIcon(emoji)?.kind === "emoji").map((emoji) => ({ emoji, words: [emoji] }));
  return (
    <div className="flex flex-col gap-3">
      <label className="flex h-8 items-center gap-2 rounded-md bg-muted px-2.5 text-[13px]">
        <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search emoji"
          aria-label="Search emoji"
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
        />
      </label>
      <div className="flex max-h-64 flex-col gap-3 overflow-y-auto">
        {found ? (
          found.length ? (
            <EmojiGrid entries={found} value={value} onPick={pick} />
          ) : (
            <p className="py-4 text-center text-xs text-muted-foreground">No emoji match “{query.trim()}”.</p>
          )
        ) : (
          <>
            {recentEntries.length ? (
              <section className="flex flex-col gap-1.5">
                <h3 className={SECTION}>Recent</h3>
                <EmojiGrid entries={recentEntries} value={value} onPick={pick} />
              </section>
            ) : null}
            {EMOJI_GROUPS.map((group) => (
              <section key={group.label} className="flex flex-col gap-1.5">
                <h3 className={SECTION}>{group.label}</h3>
                <EmojiGrid entries={group.emoji} value={value} onPick={pick} />
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function IconsTab({ value, onPick, folder }: PickerProps) {
  const current = parseIcon(value);
  const [color, setColor] = useState<IconColorKey>(current?.kind === "icon" ? current.color : "blue");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2" role="radiogroup" aria-label="Icon color">
        {ICON_COLOR_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={color === key}
            aria-label={ICON_COLORS[key].label}
            title={ICON_COLORS[key].label}
            onClick={() => {
              setColor(key);
              // Recoloring the icon in use saves the new color at once.
              if (current?.kind === "icon") onPick(formatIcon({ ...current, color: key }));
            }}
            className={cn(
              "size-5 shrink-0 rounded-full outline-none",
              color === key && "shadow-[0_0_0_2px_var(--popover),0_0_0_4px_var(--icon-ring)]",
            )}
            style={{ backgroundColor: iconColorCss(key), ["--icon-ring" as string]: iconColorCss(key) }}
          />
        ))}
      </div>
      {folder ? (
        <FolderChoices
          name={current?.kind === "icon" ? folderIconName(current.name) : undefined}
          color={color}
          onSelect={(name) => onPick(formatFolderIcon(name, color))}
        />
      ) : (
        <div className="flex max-h-64 flex-wrap gap-[3px] overflow-y-auto">
          {ICON_NAMES.map((name) => (
            <Cell
              key={name}
              label={name}
              selected={current?.kind === "icon" && current.name === name}
              onClick={() => onPick(formatIcon({ kind: "icon", name, color }))}
            >
              <HugeiconsIcon icon={ICONS[name]} strokeWidth={1.6} aria-hidden className="size-5" style={{ color: iconColorCss(color) }} />
            </Cell>
          ))}
        </div>
      )}
    </div>
  );
}

function UploadTab({ value, onPick }: { value: string | null; onPick: (icon: string) => void }) {
  const workspaceName = useContext(ActiveWorkspaceContext)?.workspace.name ?? "this workspace";
  const uploads = useIconUploads();
  const upload = useUploadIcon();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const current = parseIcon(value);

  const send = (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    upload.mutate(file, {
      onSuccess: (made) => onPick(formatIcon({ kind: "upload", id: made.id })),
      onError: (error) => setProblem(errorMessage(error, "The image wasn't uploaded. Try again.")),
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          send(event.dataTransfer.files[0]);
        }}
        className={cn(
          "flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-5 text-center",
          dragging && "border-link bg-tint",
        )}
      >
        <HugeiconsIcon icon={Image01Icon} strokeWidth={1.5} aria-hidden className="size-6 text-muted-foreground" />
        <p className="text-[13px] text-foreground">
          {upload.isPending ? (
            "Uploading…"
          ) : (
            <>
              Drop an image, or{" "}
              <button type="button" onClick={() => input.current?.click()} className="text-link outline-none hover:underline focus-visible:underline">
                choose a file
              </button>
            </>
          )}
        </p>
        <p className="text-xs text-muted-foreground">PNG, JPG or GIF, up to 5 MB. Cropped to a square.</p>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/gif"
          className="hidden"
          onChange={(event) => {
            send(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </div>
      {problem ? <p className="text-xs text-destructive">{problem}</p> : null}
      {uploads.data?.length ? (
        <section className="flex flex-col gap-1.5">
          <h3 className={SECTION}>Uploaded in {workspaceName}</h3>
          <div className="flex max-h-[136px] flex-wrap gap-2 overflow-y-auto">
            {uploads.data.map((item) => {
              const selected = current?.kind === "upload" && current.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.createdBy ? `Uploaded by ${item.createdBy.name}` : "Uploaded icon"}
                  aria-pressed={selected}
                  onClick={() => onPick(formatIcon({ kind: "upload", id: item.id }))}
                  className={cn("size-10 shrink-0 rounded-md outline-none", selected && "shadow-[0_0_0_2px_var(--popover),0_0_0_4px_var(--primary)]")}
                >
                  <UploadGlyph id={item.id} className="size-10 rounded-lg" />
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
