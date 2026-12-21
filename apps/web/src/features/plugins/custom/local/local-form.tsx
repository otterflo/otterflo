import { Button } from "@otterflo/ui/components/button";
import { isDesktop } from "@/features/desktop/bridge";

/*
 * "On this computer" (P21; governance contract, "4. Local MCP servers"): a command the desktop app
 * starts, which only agents on that computer use. A placeholder until the desktop side lands: the
 * page offers the option only inside the desktop app; here it says where to add one.
 */
export function LocalServerForm({ onCancel }: { onCancel: () => void }) {
  return (
    <div data-local-form="" className="flex flex-col gap-3 rounded-[10px] border border-dashed border-border px-4 py-3.5">
      <p className="text-sm text-foreground">{isDesktop() ? "Servers on this computer arrive in the next desktop app." : "Open the desktop app to add one."}</p>
      <p className="text-xs text-muted-foreground">A server on this computer runs a command the desktop app starts. Only agents running on this computer see it.</p>
      <span>
        <Button variant="outline" onClick={onCancel}>
          Back
        </Button>
      </span>
    </div>
  );
}
