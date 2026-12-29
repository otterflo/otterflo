import { Segmented } from "@otterflo/ui/components/segmented";
import { FileIcon } from "@/features/files/file-icon";
import { KindMark } from "../kinds/kind-icon";
import { designKind, KIND_IDS, kindBasics, type DesignKindId } from "../kinds/registry";
import type { NewDesignKind } from "./store";

/* What the New design window makes (contracts/design.md, "Kinds"): a design of artboards, a CAD model or a PCB. */

const KINDS: readonly { value: NewDesignKind; label: string }[] = [{ value: "ui", label: "Design" }, ...KIND_IDS.map((id) => ({ value: id, label: kindBasics(id).label }))];

export function KindChoice({ kind, onPick }: { kind: NewDesignKind; onPick: (kind: NewDesignKind) => void }) {
  return <Segmented label="What to make" value={kind} onChange={onPick} items={KINDS} />;
}

/** A CAD model's or a PCB's files before its package says (the Code view's tabs, once registered). */
const KIND_FILES: Record<DesignKindId, string[]> = { cad: ["model.js", "params.json"], pcb: ["circuit.js", "layout.json"] };

/** What a new CAD model or PCB starts as: its mark, and the files it gets. */
export function KindStarter({ kind }: { kind: DesignKindId }) {
  const files = ["design.json", ...(designKind(kind)?.sourceFiles ?? KIND_FILES[kind])];
  return (
    <div className="flex items-center gap-4 rounded-xl border border-line-raised p-3">
      <span className="flex size-[104px] shrink-0 items-center justify-center rounded-[10px] bg-muted">
        <KindMark kind={{ id: kind }} className="size-10" />
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        <span className="text-sm font-medium text-foreground">{kindBasics(kind).label}</span>
        <ul aria-label="Its files" className="flex flex-wrap gap-1">
          {files.map((file) => (
            <li key={file} className="flex h-5 items-center gap-1 rounded-sm bg-chip px-1.5">
              <FileIcon name={file} className="size-3 shrink-0" />
              <span className="text-xs text-foreground">{file}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
