import { useEffect, useState, type ReactNode } from "react";
import { fontStack, type BrandKit } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { Segmented } from "@otterflo/ui/components/segmented";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import {
  Alert02Icon,
  Cancel01Icon,
  HugeiconsIcon,
  PencilEdit02Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useStoredState } from "@/lib/local-storage";
import { authorLabel } from "@/lib/storage/authors";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { useNow } from "@/features/chats/use-now";
import { Breadcrumb } from "@/features/files/editor/file-bar";
import { FileIcon, FolderIcon } from "@/features/files/file-icon";
import { filesStore } from "@/features/files/files-store";
import { NodeIcon } from "@/features/files/node-icon";
import { nodeDelta } from "@/features/files/tree-ops";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite } from "@/features/files/use-teams";
import { rowTime } from "@/lib/time";
import { parseColorsMd, tokensFromColors, tokensJson } from "./colors";
import {
  useDocumentStyle,
  useKitColorsText,
  useKitCss,
  useKitFileUrls,
  useKitFolder,
  useKitLogoPaths,
  useKitTokens,
  useKitVoice,
  type KitFolder,
} from "./kit-data";
import { COLORS_FILE, TOKENS_FILE, VOICE_FILE } from "./kit-folder";
import { KitMark } from "./kit-mark";
import { colorLabel, fontLabel, isDarkColor, isLightColor, radiusLabel, sampleRadius, sizesLabel } from "./labels";
import type { BrandVoice } from "./voice";

/*
 * A brand kit: its colors, type, logos, radii and voice, a sample of the canvas's brand checks, and
 * Edit. ⇧⌘M switches between that and the folder's files. A kit with only onboarding's colors.md
 * offers to make its tokens.json.
 */

export const KIT_VIEW_SHORTCUT = "shift+mod+m";

const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

type KitShows = "kit" | "files";
const VIEWS: { value: KitShows; label: string }[] = [
  { value: "kit", label: "Kit" },
  { value: "files", label: "Files" },
];

/** What a kit's page shows, kept on this device for each kit. ⇧⌘M switches while the page is open. */
export function useKitView(nodeId: string): [KitShows, (shows: KitShows) => void] {
  const [kitView, setKitView] = useStoredState<boolean>(`otterflo.design.kit-view.${nodeId}`, true, isBoolean);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesShortcut(event, KIT_VIEW_SHORTCUT)) return;
      event.preventDefault();
      setKitView((on) => !on);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setKitView]);
  return [kitView ? "kit" : "files", (shows) => setKitView(shows === "kit")];
}

/** Kit or Files, in the page's header. */
export function KitViewChoice({ value, onChange }: { value: KitShows; onChange: (shows: KitShows) => void }) {
  return (
    <KeyTooltip keys={KIT_VIEW_SHORTCUT}>
      <Segmented label="View" value={value} onChange={onChange} items={VIEWS} />
    </KeyTooltip>
  );
}

/** The kit, or the files it is made of. */
export function KitContent({ node, shows }: { node: TreeNode; shows: KitShows }) {
  const state = useTreeState();
  return shows === "kit" ? <KitView kitPath={pathOf(state, node.id) ?? node.path} /> : <FolderFiles folder={node} />;
}

/** A brand kit's folder among the files on Home. In Designs it has a page of its own (../designs/kit-page.tsx). */
export function KitFolderView({ node }: { node: TreeNode }) {
  const [shows, setShows] = useKitView(node.id);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Breadcrumb node={node} className="border-b border-border pr-2 pl-4" trailing={<KitViewChoice value={shows} onChange={setShows} />} />
      <KitContent node={node} shows={shows} />
    </div>
  );
}

/** The folder's files, when the Kit view is off. */
function FolderFiles({ folder }: { folder: TreeNode }) {
  const state = useTreeState();
  const { workspace } = useActiveWorkspace();
  const actions = useFileActions();
  const now = new Date(useNow(60_000));
  const children = childrenOf(state, folder.id);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2">
      <div className="flex h-8 items-center border-b border-border px-2 text-xs text-muted-foreground">
        <span className="flex-1">Name</span>
        <span className="w-56">Edited</span>
      </div>
      {children.length === 0 ? <p className="px-2 py-6 text-xs text-muted-foreground">This folder is empty.</p> : null}
      {children.map((child) => (
        <button
          key={child.id}
          type="button"
          onClick={() => {
            if (child.kind === "file") actions.open(child.id);
            else {
              const store = filesStore(workspace.id);
              store.setExpanded(folder.id, true);
              store.setExpanded(child.id, true);
              store.select(child.id);
            }
          }}
          className="flex h-[34px] w-full items-center gap-2 border-b border-border px-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
        >
          {child.kind === "folder" ? <FolderIcon className="size-4 text-muted-foreground" /> : <NodeIcon name={child.name} mediaType={child.mediaType} role="file" className="size-4 text-muted-foreground" />}
          <span className="min-w-0 flex-1 truncate text-foreground">{child.name}</span>
          <span className="w-56 truncate text-xs text-muted-foreground">
            {authorLabel(child.updatedBy)} · {rowTime(child.updatedAt, now)}
          </span>
        </button>
      ))}
    </div>
  );
}

/** The Kit view itself (W107). */
export function KitView({ kitPath }: { kitPath: string }) {
  const folder = useKitFolder(kitPath);
  const tokens = useKitTokens(folder);
  const { voice } = useKitVoice(folder);
  const colorsText = useKitColorsText(folder);
  const css = useKitCss(folder, tokens.kit);
  useDocumentStyle(css.fontFaces);
  const canWrite = useCanWrite();
  const { workspace } = useActiveWorkspace();
  const writable = folder.folder ? canWrite(folder.folder.rootId, folder.folder.id) : false;

  if (!folder.folder) {
    return <p className="px-8 py-6 text-sm text-muted-foreground">This brand kit's folder is gone.</p>;
  }
  const kit = tokens.kit;
  // The kit's name: tokens.json's, else colors.md's heading, else the workspace's.
  const name = kit?.name || (colorsText ? parseColorsMd(colorsText).name : null) || workspace.name;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto px-8 pt-[22px] pb-6">
      <KitHeader folder={folder} kit={kit} name={name} />
      {!folder.tokens || tokens.unreadable ? (
        <MakeTokens folder={folder} colorsText={colorsText} unreadable={tokens.unreadable} writable={writable} fallbackName={name} />
      ) : null}
      {kit ? (
        <>
          <Colors kit={kit} />
          <div className="flex flex-wrap gap-3.5">
            <TypeCard kit={kit} />
            <LogosCard folder={folder} kit={kit} name={name} />
            {kit.radii.length > 0 ? <RadiiCard kit={kit} /> : null}
          </div>
        </>
      ) : null}
      <div className="flex flex-wrap gap-3.5">
        <VoiceCard voice={voice} folder={folder} writable={writable} name={name} />
      </div>
    </div>
  );
}

function KitHeader({ folder, kit, name }: { folder: KitFolder; kit: BrandKit | null; name: string }) {
  const actions = useFileActions();
  const logos = useKitLogoPaths(folder, kit);
  const urls = useKitFileUrls(folder, logos.slice(0, 1));
  const logo = logos[0] ? urls.get(logos[0]) : undefined;
  const primary = kit?.colors.find((color) => color.role === "primary")?.value ?? "var(--design-mark)";
  const edit = folder.tokens ?? folder.voice;
  const sources: Array<{ label: string; icon: ReactNode; node: TreeNode | null; folderName?: string }> = [
    { label: VOICE_FILE, icon: <FileIcon name={VOICE_FILE} className="size-3" />, node: folder.voice },
    { label: TOKENS_FILE, icon: <FileIcon name={TOKENS_FILE} className="size-3" />, node: folder.tokens },
  ];
  const subfolders = ["logos", "fonts"].filter((sub) => folder.files.some((file) => file.path.toLowerCase().startsWith(`${sub}/`)));

  return (
    <div className="flex items-center gap-3.5">
      <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg" style={{ background: primary }}>
        {logo ? <img src={logo} alt="" className="size-7 object-contain" /> : <KitMark className="size-[22px] text-white" strokeWidth={1.75} />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h1 className="truncate text-[20px] leading-6 font-semibold tracking-[-0.01em] text-foreground">{name} brand kit</h1>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Built from</span>
          {sources
            .filter((source) => source.node)
            .map((source) => (
              <SourceChip key={source.label} icon={source.icon} label={source.label} onClick={() => source.node && actions.open(source.node.id)} />
            ))}
          {subfolders.map((sub) => (
            <SourceChip key={sub} icon={<FolderIcon className="size-3" />} label={sub} />
          ))}
        </div>
      </div>
      <Tooltip>
        <TooltipTrigger
          render={
            <span className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-full border border-success/30 bg-tag-green px-2.5 text-xs font-medium text-success" />
          }
        >
          <KitMark className="size-3.5" strokeWidth={1.75} />
          Every agent reads this
        </TooltipTrigger>
        <TooltipContent>Agents read tokens.json and brand.md before they design or write</TooltipContent>
      </Tooltip>
      {edit ? (
        <Button variant="outline" size="sm" shortcut="e" onClick={() => actions.open(edit.id)}>
          <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} data-icon="inline-start" />
          Edit
        </Button>
      ) : null}
    </div>
  );
}

function SourceChip({ icon, label, onClick }: { icon: ReactNode; label: string; onClick?: () => void }) {
  const className = "flex h-5 items-center gap-[5px] rounded-sm border border-border px-1.5 text-xs text-foreground";
  if (!onClick) return <span className={className}>{icon}{label}</span>;
  return (
    <button type="button" onClick={onClick} className={cn(className, "outline-none hover:bg-accent focus-visible:border-border-focus")}>
      {icon}
      {label}
    </button>
  );
}

/** A kit without tokens.json (made before onboarding wrote one): make it from colors.md. */
function MakeTokens({
  folder,
  colorsText,
  unreadable,
  writable,
  fallbackName,
}: {
  folder: KitFolder;
  colorsText: string | null;
  unreadable: boolean;
  writable: boolean;
  fallbackName: string;
}) {
  const session = useWorkspaceStorage();
  const [busy, setBusy] = useState(false);
  const logos = useKitLogoPaths(folder, null);

  async function make() {
    if (!session || !folder.folder || busy) return;
    setBusy(true);
    try {
      const kit = tokensFromColors(colorsText ?? "", { name: fallbackName, logos });
      const result = await session.storage.createFile({ parentId: folder.folder.id, name: TOKENS_FILE, body: tokensJson(kit), mediaType: "application/json" });
      const delta = nodeDelta(session.tree.getState(), result.node);
      if (delta) session.tree.load(delta);
      toast.success("Made tokens.json", { description: colorsText ? `From ${COLORS_FILE}: ${kit.colors.length} colors` : undefined });
    } catch (error) {
      toast.error("Couldn't make tokens.json", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  if (unreadable) {
    return (
      <Callout>
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-warning" />
        <span className="flex-1 text-sm text-foreground">tokens.json isn't valid JSON, so designs use no kit until it's fixed.</span>
      </Callout>
    );
  }
  return (
    <Callout>
      <KitMark className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <span className="flex-1 text-sm text-foreground">
        {colorsText ? `This kit has no ${TOKENS_FILE} yet. Make one from ${COLORS_FILE}, the first color as primary.` : `This kit has no ${TOKENS_FILE} yet.`}
      </span>
      {writable ? (
        <Button size="sm" loading={busy} onClick={() => void make()}>
          Make {TOKENS_FILE}
        </Button>
      ) : null}
    </Callout>
  );
}

function Callout({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2.5 rounded-lg border border-line-raised bg-card px-3.5 py-2.5">{children}</div>;
}

function SectionTitle({ title, source }: { title: string; source?: string }) {
  return (
    <div className="flex items-center gap-2">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {source ? <span className="text-xs text-muted-foreground">{source}</span> : null}
    </div>
  );
}

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("flex min-w-0 flex-col gap-2.5 rounded-lg border border-line-raised px-4 py-3.5", className)}>{children}</section>;
}

function Colors({ kit }: { kit: BrandKit }) {
  if (kit.colors.length === 0) return null;
  return (
    <section className="flex flex-col gap-2.5">
      <SectionTitle title="Colors" source={TOKENS_FILE} />
      <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${kit.colors.length > 7 ? 120 : 132}px, 1fr))` }}>
        {kit.colors.map((color) => (
          <div key={color.id} className="flex flex-col overflow-hidden rounded-lg border border-line-raised">
            <div
              className={cn("h-[52px] shrink-0", isLightColor(color.value) && "border-b border-border", isDarkColor(color.value) && "dark:border-b dark:border-border")}
              style={{ background: color.value }}
            />
            <div className="flex flex-col px-[9px] py-[7px]">
              <span className="truncate text-xs font-semibold text-foreground">{color.name}</span>
              <span className="truncate text-2xs text-muted-foreground">{colorLabel(color)}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

const DISPLAY_SAMPLE = "Clear words, warm colors.";
const BODY_SAMPLE = "The quick brown fox jumps over the lazy dog.";

function TypeCard({ kit }: { kit: BrandKit }) {
  return (
    <Card className="min-w-[320px] flex-[1.5_1_0%]">
      <SectionTitle title="Type" source={`${TOKENS_FILE}, fonts`} />
      {kit.fonts.length === 0 ? <p className="text-xs text-muted-foreground">No fonts in {TOKENS_FILE} yet.</p> : null}
      {kit.fonts.map((font, index) => {
        const display = font.id === "display" || (index === 0 && kit.fonts.length > 1);
        return (
          <div key={font.id} className={cn("flex flex-col gap-0.5", index > 0 && "border-t border-border pt-2.5")}>
            <span
              className={cn("truncate text-foreground", display ? "text-[30px] leading-[34px] tracking-[-0.02em]" : "text-[16px] leading-[22px]")}
              style={{ fontFamily: fontStack(font.family), fontWeight: font.weight ?? 400 }}
            >
              {display ? DISPLAY_SAMPLE : BODY_SAMPLE}
            </span>
            <span className="flex items-center gap-2 text-xs">
              <span className="font-medium text-foreground">{fontLabel(font)}</span>
              <span className="text-muted-foreground">{sizesLabel(font)}</span>
            </span>
          </div>
        );
      })}
    </Card>
  );
}

function LogosCard({ folder, kit, name }: { folder: KitFolder; kit: BrandKit; name: string }) {
  const paths = useKitLogoPaths(folder, kit);
  const urls = useKitFileUrls(folder, paths.slice(0, 2));
  const primary = kit.colors.find((color) => color.role === "primary")?.value ?? "#4338CA";
  const accent = kit.colors.find((color) => color.role === "accent")?.value ?? primary;
  const ink = kit.colors.find((color) => color.role === "text")?.value ?? "#14142B";
  const body = kit.fonts.find((font) => font.id === "body") ?? kit.fonts[kit.fonts.length - 1];
  const shown = paths.slice(0, 2);
  return (
    <Card className="min-w-[280px] flex-1">
      <SectionTitle title="Logos" source={paths.length > 0 ? `logos · ${paths.length}` : "none yet"} />
      {shown.length > 0 ? (
        <div className="flex min-h-[62px] flex-1 gap-2">
          {shown.map((path, index) => (
            <div
              key={path}
              className={cn("flex flex-1 items-center justify-center rounded-md p-2", index % 2 === 1 && "border border-border")}
              style={{ background: index % 2 === 0 ? primary : "#FFFFFF" }}
            >
              {urls.get(path) ? <img src={urls.get(path)} alt={path} className="max-h-10 max-w-full object-contain" /> : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex gap-2">
        <div className="flex h-10 flex-1 items-center justify-center gap-[5px] rounded-md" style={{ background: `color-mix(in oklab, ${primary} 10%, #FFFFFF)`, color: primary }}>
          <KitMark className="size-3.5" strokeWidth={2.5} />
          <span className="truncate text-[14px] leading-[18px] font-bold" style={{ color: ink, fontFamily: body ? fontStack(body.family) : undefined }}>
            <span className="sr-only">Wordmark: </span>
            {name}
          </span>
        </div>
        <div className="flex h-10 flex-1 items-center justify-center gap-[5px] rounded-md dark:shadow-[inset_0_0_0_1px_var(--border)]" style={{ background: ink }}>
          <span style={{ color: accent }}>
            <KitMark className="size-3.5" strokeWidth={2.5} />
          </span>
          <span className="truncate text-[14px] leading-[18px] font-bold text-white" style={{ fontFamily: body ? fontStack(body.family) : undefined }}>
            {name}
          </span>
        </div>
      </div>
    </Card>
  );
}

function RadiiCard({ kit }: { kit: BrandKit }) {
  const primary = kit.colors.find((color) => color.role === "primary")?.value ?? "#4338CA";
  return (
    <Card className="w-[168px] shrink-0">
      <SectionTitle title="Radii" source={TOKENS_FILE} />
      {kit.radii.map((radius) => (
        <div key={radius.id} className="flex items-center gap-2.5">
          <div
            className="h-7 w-9 shrink-0 border-[1.5px]"
            style={{ borderColor: primary, background: `color-mix(in oklab, ${primary} 10%, #FFFFFF)`, borderRadius: sampleRadius(radius.value), height: radius.value >= 999 ? 20 : 28 }}
          />
          <span className="truncate text-xs text-foreground">{radiusLabel(radius)}</span>
        </div>
      ))}
    </Card>
  );
}

const STARTER_VOICE = `# Brand voice

Agents read this file before they write or design for the brand.

## Do

- Plain, warm words

## Don't

- Exclamation marks

## Say

- team

## Avoid

- synergy
`;

function VoiceCard({ voice, folder, writable, name }: { voice: BrandVoice | null; folder: KitFolder; writable: boolean; name: string }) {
  const session = useWorkspaceStorage();
  const actions = useFileActions();
  const [busy, setBusy] = useState(false);

  async function makeVoice() {
    if (!session || !folder.folder || busy) return;
    setBusy(true);
    try {
      const result = await session.storage.createFile({
        parentId: folder.folder.id,
        name: VOICE_FILE,
        body: STARTER_VOICE.replace("# Brand voice", `# ${name} voice`),
        mediaType: "text/markdown",
      });
      const delta = nodeDelta(session.tree.getState(), result.node);
      if (delta) session.tree.load(delta);
      actions.open(result.node.id);
    } catch (error) {
      toast.error(`Couldn't make ${VOICE_FILE}`, { description: error instanceof Error ? error.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  const empty = !voice || voice.do.length + voice.dont.length + voice.say.length + voice.avoid.length === 0;
  return (
    <Card className="min-w-[320px] flex-1">
      <SectionTitle title="Voice" source={VOICE_FILE} />
      {empty ? (
        <div className="flex flex-col items-start gap-2 py-1">
          <p className="text-xs text-muted-foreground">
            {folder.voice ? `Add Do, Don't, Say and Avoid lists to ${VOICE_FILE}.` : `No ${VOICE_FILE} yet: agents write in their own voice.`}
          </p>
          {!folder.voice && writable ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void makeVoice()}>
              Make {VOICE_FILE}
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex gap-4">
            <VoiceList title="Do" tone="success" items={voice.do} />
            <VoiceList title="Don’t" tone="destructive" items={voice.dont} />
          </div>
          {voice.say.length + voice.avoid.length > 0 ? (
            <>
              <div className="h-px shrink-0 bg-border" />
              <div className="flex flex-col gap-2">
                {voice.say.length > 0 ? <Words label="Say" words={voice.say} tone="success" /> : null}
                {voice.avoid.length > 0 ? <Words label="Avoid" words={voice.avoid} tone="destructive" /> : null}
              </div>
            </>
          ) : null}
        </>
      )}
    </Card>
  );
}

function VoiceList({ title, tone, items }: { title: string; tone: "success" | "destructive"; items: string[] }) {
  if (items.length === 0) return <div className="flex-1" />;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className={cn("text-xs font-semibold", tone === "success" ? "text-success" : "text-destructive")}>{title}</span>
      <ul className="flex flex-col gap-1.5">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2 text-sm text-foreground">
            <HugeiconsIcon
              icon={tone === "success" ? Tick02Icon : Cancel01Icon}
              strokeWidth={2}
              aria-hidden
              className={cn("mt-0.5 size-3.5 shrink-0", tone === "success" ? "text-success" : "text-destructive")}
            />
            <span className="min-w-0">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Words({ label, words, tone }: { label: string; words: string[]; tone: "success" | "destructive" }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-11 shrink-0 text-xs font-medium text-muted-foreground">{label}</span>
      {words.map((word) => (
        <span
          key={word}
          className={cn(
            "flex h-[22px] items-center rounded-full border px-2 text-xs text-foreground",
            tone === "success" ? "border-success/30 bg-tag-green" : "border-destructive/25 bg-tag-red line-through decoration-1",
          )}
        >
          {word}
        </span>
      ))}
    </div>
  );
}
