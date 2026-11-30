import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { Kbd } from "@otterflo/ui/components/kbd";
import {
  ArrowDataTransferVerticalIcon,
  Copy01Icon,
  Delete02Icon,
  FileEditIcon,
  HugeiconsIcon,
  InsertColumnLeftIcon,
  InsertColumnRightIcon,
  InsertRowDownIcon,
  InsertRowUpIcon,
  SortingAZ01Icon,
  SortingZA01Icon,
} from "@otterflo/ui/lib/icons";
import type { SortDirection } from "./document";
import type { ViewSort } from "./table-state";

/*
 * The table's menus (W68a). A header cell's menu inserts and deletes columns and sorts: "Sort
 * A→Z" and "Sort Z→A" sort only the view, "Sort the file…" asks, then rewrites the file. A row
 * number's menu inserts, duplicates and deletes rows.
 */

export function ColumnMenuItems({
  column,
  sort,
  onInsert,
  onSort,
  onSortFile,
  onDelete,
}: {
  column: number;
  sort: ViewSort | null;
  onInsert: (at: number) => void;
  onSort: (sort: ViewSort | null) => void;
  onSortFile: () => void;
  onDelete: () => void;
}) {
  const sortedHere = sort?.column === column;
  const sortBy = (direction: SortDirection) => onSort({ column, direction });
  return (
    <>
      <DropdownMenuItem onClick={() => onInsert(column)}>
        <HugeiconsIcon icon={InsertColumnLeftIcon} strokeWidth={1.5} />
        Insert left
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onInsert(column + 1)}>
        <HugeiconsIcon icon={InsertColumnRightIcon} strokeWidth={1.5} />
        Insert right
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => sortBy("asc")}>
        <HugeiconsIcon icon={SortingAZ01Icon} strokeWidth={1.5} />
        Sort A→Z
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => sortBy("desc")}>
        <HugeiconsIcon icon={SortingZA01Icon} strokeWidth={1.5} />
        Sort Z→A
      </DropdownMenuItem>
      {sort ? (
        <DropdownMenuItem onClick={() => onSort(null)}>
          <HugeiconsIcon icon={ArrowDataTransferVerticalIcon} strokeWidth={1.5} />
          {sortedHere ? "Unsort" : "File order"}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={onSortFile}>
        <HugeiconsIcon icon={FileEditIcon} strokeWidth={1.5} />
        Sort the file…
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onClick={onDelete}>
        <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
        Delete column
      </DropdownMenuItem>
    </>
  );
}

export function RowMenuItems({
  onInsert,
  onDuplicate,
  onDelete,
}: {
  onInsert: (where: "above" | "below") => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <DropdownMenuItem onClick={() => onInsert("above")}>
        <HugeiconsIcon icon={InsertRowUpIcon} strokeWidth={1.5} />
        Insert above
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => onInsert("below")}>
        <HugeiconsIcon icon={InsertRowDownIcon} strokeWidth={1.5} />
        Insert below
      </DropdownMenuItem>
      <DropdownMenuItem onClick={onDuplicate}>
        <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
        Duplicate
        <Kbd variant="quiet" size="sm" keys="mod+d" className="ml-auto" />
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onClick={onDelete}>
        <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
        Delete row
      </DropdownMenuItem>
    </>
  );
}
