import { useMemo, useState } from "react";
import type { StorageClient } from "@/lib/storage/client";
import type { Author } from "@/lib/storage/types";
import { emptyTree, loadTree, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { useNow } from "@/features/chats/use-now";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { useDesignKinds, type DesignKindRef } from "../kinds/design-kind";
import type { PictureSource } from "../kinds/preview-picture";
import { kitLook } from "./kit-look";
import { KitDrawing } from "./kit-tile";
import { listDesigns, type DesignEntry } from "./list";
import { useShapes } from "./shapes";
import { DesignTile } from "./tile";
import { Wall } from "./wall";

/*
 * Development only (`/dev/design-kinds?part=wall`): the wall of designs on made-up storage.
 * `?count=200` is how many designs there are, `?slow=1500` how long each file takes to come. The
 * buttons are what happens on it while somebody looks: an agent saves one, a design comes, one goes.
 */

const ALEX: Author = { userId: "u-alex", name: "Alex Morgan", agent: null, runId: null };
const TEAMS = [
  { name: "Development", icon: <TeamFolderSquare team={{ color: "indigo", icon: "code" }} size={14} /> },
  { name: "Marketing", icon: <TeamFolderSquare team={{ color: "magenta", icon: "megaphone" }} size={14} /> },
  { name: "Customer Success", icon: <TeamFolderSquare team={{ color: "saffron", icon: "handshake" }} size={14} /> },
];

/** Width, height and how many artboards: posts, screens, email headers, a very tall page, a very wide banner, none at all. */
const SIZES: Array<[number, number, number]> = [
  [360, 720, 4],
  [1080, 1080, 1],
  [800, 640, 1],
  [600, 300, 1],
  [1080, 1400, 3],
  [1080, 1080, 1],
  [390, 5200, 1],
  [2400, 260, 1],
  [0, 0, 0],
  [1080, 1920, 5],
];
const GROUNDS = ["#6D48D6", "#F6C453", "#0C7489", "#FFF4E6", "#1D1633", "#E8F2EC", "#C2185B", "#FFFFFF"];
const NAMES = ["Invite screen", "Faster list post", "Customer list", "Exports email header", "Holiday post", "App icon", "Release notes page", "Banner for the event at the harbor in January", "Notes", "Story"];

const artboard = (width: number, height: number, index: number) => {
  const ground = GROUNDS[index % GROUNDS.length]!;
  const ink = ["#6D48D6", "#0C7489", "#1D1633", "#C2185B"].includes(ground) ? "#FFFFFF" : "#1D1633";
  const size = Math.round(Math.min(width, height) / 7);
  return `<div data-artboard data-oid="brd${String(index % 100000).padStart(5, "0")}" data-name="Screen" data-x="0" data-y="0" style="width: ${width}px; height: ${height}px; background: ${ground}; padding: ${size / 2}px; font-family: Inter, sans-serif;"><h1 data-oid="ttl001" style="margin: 0; font-size: ${size}px; line-height: 1.05; color: ${ink};">${NAMES[index % NAMES.length]}</h1><div data-oid="box001" style="margin-top: ${size / 2}px; width: 40%; height: ${size}px; border-radius: ${size / 4}px; background: ${ink}; opacity: 0.35;"></div></div>`;
};

interface MadeUp {
  tree: TreeState;
  texts: ReadonlyMap<string, string>;
}

const agoMs = (index: number) => index * 7 * 60 * 60_000;

function makeUp(ids: readonly number[], touched: number | null): MadeUp {
  const texts = new Map<string, string>();
  const start = Date.now();
  const nodes = ids.flatMap((index, at) => {
    const [width, height, boards] = SIZES[index % SIZES.length]!;
    const root = `team-${index % TEAMS.length}`;
    const updatedAt = new Date(touched === index ? start : start - agoMs(at + 1)).toISOString();
    const made = (id: string, name: string, parentId: string, kind: "file" | "folder"): TreeNode => ({ id, name, parentId, rootId: root, kind, path: "", version: 1, size: 900, updatedAt, updatedBy: ALEX });
    const design = `design-${index}`;
    texts.set(`${design}-json`, "{}");
    const files = Array.from({ length: boards }, (_, board) => {
      const id = `${design}-${board}`;
      texts.set(id, artboard(width, height, index + board));
      return made(id, `screen-${board}.html`, `${design}-boards`, "file");
    });
    return [
      made(design, `${NAMES[index % NAMES.length]}${index < NAMES.length ? "" : ` ${index}`}`, root, "folder"),
      made(`${design}-json`, "design.json", design, "file"),
      made(`${design}-boards`, "artboards", design, "folder"),
      ...files,
    ];
  });
  const roots = TEAMS.map(({ name }, index): TreeNode => ({ id: `team-${index}`, name, parentId: null, rootId: `team-${index}`, kind: "folder", path: "", updatedAt: "2026-12-01T09:00:00Z", updatedBy: ALEX }));
  return { tree: loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes: [...roots, ...nodes] }), texts };
}

const NOBODY: ReadonlyMap<string, ReadonlySet<string>> = new Map();
const nothing = () => {};

export function WallGallery() {
  const params = new URLSearchParams(globalThis.location?.search);
  const count = Number(params.get("count") ?? 12);
  const slow = Number(params.get("slow") ?? 0);
  const [ids, setIds] = useState<readonly number[]>(() => Array.from({ length: count }, (_, index) => index));
  const [touched, setTouched] = useState<number | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const { tree, texts } = useMemo(() => makeUp(ids, touched), [ids, touched]);
  const storage = useMemo(
    () =>
      ({
        getText: async (id: string) => {
          if (slow) await new Promise((resolve) => setTimeout(resolve, slow));
          const text = texts.get(id);
          if (text === undefined) throw new Error("No such file");
          return { text, mediaType: "text/html", version: 1, contentHash: null };
        },
      }) as unknown as StorageClient,
    [texts, slow],
  );
  const designs = useMemo(() => listDesigns(tree), [tree]);
  const kinds = useDesignKinds(useMemo(() => designs.map(({ node }) => node.id), [designs]));
  // Each number of designs has its own memory, so the first visit can be tried again.
  const shapes = useShapes(`gallery-${count}${slow ? "-slow" : ""}`);
  const now = useNow(60_000);
  const writing = touched === null ? NOBODY : new Map([[`design-${touched}`, new Set([`design-${touched}-0`])]]);
  return (
    <div className="flex h-svh flex-col bg-background text-foreground">
      <div className="flex gap-4 px-6 pt-3 text-sm text-link">
        <button type="button" onClick={() => setTouched(ids[ids.length >> 1] ?? null)}>
          An agent saves one
        </button>
        <button type="button" onClick={() => setIds((before) => [1000 + before.length, ...before])}>
          One comes
        </button>
        <button type="button" onClick={() => setIds((before) => before.filter((_, index) => index !== 1))}>
          One goes
        </button>
      </div>
      <Wall
        designs={designs}
        place="all"
        wideFirst
        kinds={kinds}
        shapes={shapes}
        source={{ storage, workspaceId: "ws-gallery", state: tree }}
        teamOf={(rootId) => TEAMS[Number(rootId.slice(5))]!}
        fresh={new Set(["design-0", "design-7"])}
        writing={writing}
        pointedId={pointed}
        now={new Date(now)}
        onAsk={({ node }) => setPointed((before) => (before === node.id ? null : node.id))}
        openDialog={nothing}
      />
    </div>
  );
}

/** One tile by itself, for the galleries of what a design can show. */
export function TileSample({ design, kind, source }: { design: DesignEntry; kind: DesignKindRef | null; source: PictureSource }) {
  return (
    <ul className="relative h-[196px]">
      <DesignTile
        design={design}
        kind={kind}
        source={source}
        team={{ name: "Hardware" }}
        when="9:04 AM"
        isNew={false}
        writing={null}
        isPointed={false}
        hasMenu={false}
        waits={false}
        onAsk={nothing}
        onShape={nothing}
        x={0}
        y={0}
        width={240}
        height={150}
        wide={false}
      />
    </ul>
  );
}

const color = (id: string, name: string, value: string, role?: "primary" | "text") => ({ id, name, value, ...(role ? { role } : {}) });

/** Brand kits as the wall draws them: a full one, one with two families and a pale main color, and one with next to nothing. */
export function KitSamples() {
  const base = { format: 1 as const, radii: [], logos: [] };
  const kits = [
    {
      ...base,
      name: "Acme",
      colors: [color("purple", "Purple", "#6D48D6", "primary"), color("ink", "Ink", "#1D1633", "text"), color("sun", "Sun", "#F6C453"), color("lavender", "Lavender", "#F1EDFB"), color("white", "White", "#FFFFFF")],
      fonts: [
        { id: "display", name: "Display", family: "Inter", weight: 700 },
        { id: "body", name: "Body", family: "Inter", weight: 400 },
      ],
    },
    {
      ...base,
      name: "Harbor and Sons of the Long Name",
      colors: [color("cream", "Cream", "#FFF1D6", "primary"), color("sea", "Sea", "#0C7489")],
      fonts: [
        { id: "display", name: "Display", family: "Georgia" },
        { id: "body", name: "Body", family: "Inter" },
      ],
    },
    { ...base, name: "Pebble", colors: [], fonts: [] },
  ];
  return (
    <div className="flex flex-wrap gap-5">
      {kits.map((kit) => (
        <div key={kit.name} className="h-[220px] w-[204px] overflow-hidden rounded-xl border border-foreground/9">
          <KitDrawing look={kitLook(kit)} logo={null} width={204} />
        </div>
      ))}
    </div>
  );
}
