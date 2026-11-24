import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isStringArray, useStoredState } from "@/lib/local-storage";
import { sourcesQuery } from "./api";
import { SourceRows } from "./side-panel";

/**
 * The databases mounted in a team folder, at the top of the folder in the Files explorer (W39):
 * each opens into its tables, and a table opens on the database's Tables tab, as the person's
 * audience sees it. Read-only, so they never take part in moves, renames or drops.
 */
export function TeamSourceRows({ rootId, depth }: { rootId: string; depth: number }) {
  const { workspace } = useActiveWorkspace();
  const sources = useQuery(sourcesQuery(workspace.id));
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { sourceId?: string };
  const search = useSearch({ strict: false }) as { table?: string };
  const [expanded, setExpanded] = useStoredState<string[]>(`otterflo.${workspace.id}.files.sources-open`, [], isStringArray);
  const here = (sources.data ?? []).filter((source) => source.folder.rootId === rootId);
  if (here.length === 0) return null;
  return (
    <>
      {here.map((source) => (
        <SourceRows
          key={source.id}
          source={source}
          depth={depth}
          manage={false}
          expanded={expanded.includes(source.id)}
          selected={false}
          selectedTable={params.sourceId === source.id ? (search.table ?? null) : null}
          focusable={false}
          onToggle={() =>
            setExpanded((previous) => (previous.includes(source.id) ? previous.filter((id) => id !== source.id) : [...previous, source.id]))
          }
          onOpenTable={(table) => void navigate({ to: "/connections/$sourceId", params: { sourceId: source.id }, search: { table } })}
        />
      ))}
    </>
  );
}
