import { useCallback, useEffect, useState } from "react";
import { FirstLightTeamIcon, type TeamIconName } from "@otterflo/ui/components/first-light-team-icon";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { ArrowRight01Icon, HugeiconsIcon, Image01Icon, Search01Icon } from "@otterflo/ui/lib/icons";
import { FolderChoices } from "@/features/icons/folder-choices";
import { prepareIcon, UPLOAD_TYPES } from "@/features/icons/crop";
import { ALL_EMOJI, searchEmoji } from "@/features/icons/emoji-data";
import { ICON_COLOR_KEYS, ICON_COLORS, teamIconColor, type IconColorKey } from "@/features/icons/icon-set";

// Keep uploads in memory. The gallery has no workspace and must never send an image to the API.
type Mark =
  | { kind: "icon"; name: TeamIconName; color: IconColorKey }
  | { kind: "emoji"; emoji: string }
  | { kind: "upload"; src: string }
  | null;
type PickMark = (mark: Mark) => void;

const samples: { name: string; mark: Mark; parent?: string }[] = [
  { name: "Sales", mark: { kind: "icon", name: "chart", color: "teal" } },
  { name: "Marketing", mark: { kind: "icon", name: "megaphone", color: "pink" } },
  { parent: "Marketing", name: "SEO", mark: { kind: "icon", name: "seo", color: "blue" } },
  { parent: "Marketing", name: "AEO", mark: { kind: "icon", name: "aeo", color: "teal" } },
  { parent: "Marketing", name: "GTM", mark: { kind: "icon", name: "gtm", color: "pink" } },
  { name: "Product", mark: { kind: "icon", name: "cube", color: "blue" } },
  { name: "Development", mark: { kind: "icon", name: "code", color: "navy" } },
  { parent: "Development", name: "Frontend", mark: { kind: "icon", name: "frontend", color: "blue" } },
  { parent: "Development", name: "Backend", mark: { kind: "icon", name: "backend", color: "teal" } },
  { name: "Design", mark: { kind: "icon", name: "palette", color: "orange" } },
  { name: "Support", mark: { kind: "icon", name: "headset", color: "blue" } },
  { name: "Legal", mark: { kind: "icon", name: "scales", color: "teal" } },
];

function TeamMark({ mark, size, nested }: { mark: Mark; size: 16 | 48; nested?: boolean }) {
  if (mark?.kind === "upload") {
    return <img src={mark.src} alt="" width={size} height={size} className="rounded-[20%] object-cover" />;
  }
  if (mark?.kind === "emoji") {
    return (
      <span aria-hidden className="text-center leading-none" style={{ width: size, fontSize: size === 16 ? 14 : 40 }}>
        {mark.emoji}
      </span>
    );
  }
  return <FirstLightTeamIcon name={mark?.name ?? (nested ? "folder" : "people")} size={size} style={{ color: teamIconColor(mark?.color ?? "gray") }} />;
}

const grid = "grid grid-cols-8 gap-[3px]";
const cell = "flex h-[34px] items-center justify-center rounded-md hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary aria-pressed:bg-accent";

function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (query: string) => void }) {
  return (
    <label className="mb-2 flex h-8 items-center gap-2 rounded-md bg-muted px-2.5 text-muted-foreground focus-within:ring-1 focus-within:ring-primary">
      <HugeiconsIcon icon={Search01Icon} size={14} aria-hidden />
      <input
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none"
      />
    </label>
  );
}

function EmojiChoices({ mark, onPick }: { mark: Mark; onPick: PickMark }) {
  const [query, setQuery] = useState("");
  const results = query.trim() ? searchEmoji(query) : ALL_EMOJI;
  return (
    <>
      <SearchField label="Search emoji" value={query} onChange={setQuery} />
      <div className={grid + " max-h-[182px] overflow-y-auto"}>
        {results.map(({ emoji, words }) => (
          <button
            key={emoji}
            type="button"
            aria-label={words[0]}
            aria-pressed={mark?.kind === "emoji" && mark.emoji === emoji}
            title={words[0]}
            className={cell + " text-[20px]"}
            onClick={() => onPick({ kind: "emoji", emoji })}
          >
            {emoji}
          </button>
        ))}
      </div>
      {!results.length && <p className="py-4 text-center text-xs text-muted-foreground">No matching emoji.</p>}
    </>
  );
}

function ImageChoice({ onPick }: { onPick: PickMark }) {
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!file) return;
    let active = true;
    prepareIcon(file).then(
      ({ mediaType, data }) => {
        if (active) onPick({ kind: "upload", src: `data:${mediaType};base64,${data}` });
      },
      (error: unknown) => {
        if (active) setProblem(error instanceof Error ? error.message : "Couldn’t open that image.");
      },
    );
    return () => {
      active = false;
    };
  }, [file, onPick]);

  return (
    <>
      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-3 py-7 text-center hover:bg-accent focus-within:ring-2 focus-within:ring-primary">
        <HugeiconsIcon icon={Image01Icon} aria-hidden size={24} className="text-muted-foreground" />
        <span className="text-link">Choose an image</span>
        <span className="text-xs text-muted-foreground">PNG, JPG or GIF, up to 5 MB</span>
        <input
          type="file"
          className="sr-only"
          accept={UPLOAD_TYPES.join(",")}
          onChange={(event) => {
            setProblem("");
            setFile(event.target.files?.[0] ?? null);
            event.target.value = "";
          }}
        />
      </label>
      {problem && <p role="alert" className="mt-3 text-xs text-destructive">{problem}</p>}
      <p className="mt-3 text-center text-xs text-muted-foreground">Images stay on this device.</p>
    </>
  );
}

function TeamPicker({ mark, onPick }: { mark: Mark; onPick: PickMark }) {
  const [color, setColor] = useState<IconColorKey>(mark?.kind === "icon" ? mark.color : "blue");
  const tab = mark?.kind === "icon" || !mark ? "icons" : mark.kind;
  return (
    <Tabs defaultValue={tab} className="w-full max-w-80 gap-3 rounded-xl border bg-popover p-3 shadow-sm">
      <div className="flex items-center justify-between border-b">
        <TabsList variant="line" className="w-auto gap-4 group-data-horizontal/tabs:border-b-0" aria-label="Team folder icon type">
          <TabsTrigger value="emoji" className="text-[13px]">Emoji</TabsTrigger>
          <TabsTrigger value="icons" className="text-[13px]">Icons</TabsTrigger>
          <TabsTrigger value="upload" className="text-[13px]">Upload</TabsTrigger>
        </TabsList>
        <button
          type="button"
          className="h-8 text-[13px] text-muted-foreground hover:text-foreground disabled:opacity-50"
          disabled={!mark}
          onClick={() => onPick(null)}
        >
          Remove
        </button>
      </div>
      <TabsContent value="emoji"><EmojiChoices mark={mark} onPick={onPick} /></TabsContent>
      <TabsContent value="icons">
        <div role="group" aria-label="Icon color" className={grid + " mb-2"}>
          {ICON_COLOR_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              aria-label={ICON_COLORS[key].label}
              title={ICON_COLORS[key].label}
              aria-pressed={color === key}
              className="group flex h-7 items-center justify-center rounded-md focus-visible:outline-primary"
              onClick={() => {
                setColor(key);
                if (mark?.kind === "icon") onPick({ ...mark, color: key });
              }}
            >
              <span
                className="size-4 rounded-full bg-current group-hover:ring-1 group-aria-pressed:ring-2 ring-current ring-offset-2 ring-offset-popover"
                style={{ color: teamIconColor(key) }}
              />
            </button>
          ))}
        </div>
        <FolderChoices
          name={mark?.kind === "icon" ? mark.name : undefined}
          color={color}
          onSelect={(name) => onPick({ kind: "icon", name, color })}
        />
      </TabsContent>
      <TabsContent value="upload"><ImageChoice key={mark?.kind} onPick={onPick} /></TabsContent>
    </Tabs>
  );
}

export function FirstLightTeamspaces() {
  const [teams, setTeams] = useState(samples);
  const [selected, setSelected] = useState(() => samples.findIndex((team) => team.name === "Product"));
  const current = teams[selected];
  const pick = useCallback((mark: Mark) => {
    setTeams((previous) => previous.map((team, index) => index === selected ? { ...team, mark } : team));
  }, [selected]);

  return (
    <>
      <p className="mb-7 text-muted-foreground">Choose a folder or subfolder to try an icon, emoji or image.</p>
      <div className="flex flex-wrap items-start gap-7 lg:gap-12">
        <div className="flex w-full max-w-[280px] flex-col gap-7">
          <div className="flex h-16 items-center gap-3.5">
            <TeamMark mark={current.mark} nested={!!current.parent} size={48} />
            <div>
              <p className="text-xs text-muted-foreground">{current.parent ? "Otterflo / " + current.parent : "Otterflo"}</p>
              <h2 aria-live="polite" className="text-[24px] leading-8 font-semibold tracking-[-0.03em]">{current.name}</h2>
            </div>
          </div>
          <div role="group" aria-label="Team Folders" className="rounded-xl bg-sidebar px-2 py-5">
            <p className="mb-2 px-2.5 text-xs font-medium text-muted-foreground">Team Folders</p>
            {teams.map(({ name, mark, parent }, index) => (
              <button
                type="button"
                key={name}
                style={parent ? { paddingLeft: 20 } : undefined}
                aria-pressed={selected === index}
                onClick={() => setSelected(index)}
                className="flex h-[26px] w-full items-center gap-1.5 rounded-md px-1 text-[13px] leading-[18px] hover:bg-accent focus-visible:outline-primary aria-pressed:bg-accent"
              >
                <span className="flex size-4 items-center justify-center text-muted-foreground">
                  {!parent && (
                    <HugeiconsIcon
                      icon={ArrowRight01Icon}
                      aria-hidden
                      size={14}
                      strokeWidth={1.5}
                      className={teams[index + 1]?.parent === name ? "rotate-90" : undefined}
                    />
                  )}
                </span>
                <TeamMark mark={mark} nested={!!parent} size={16} />
                {name}
              </button>
            ))}
          </div>
        </div>
        <TeamPicker key={current.name} mark={current.mark} onPick={pick} />
      </div>
    </>
  );
}
