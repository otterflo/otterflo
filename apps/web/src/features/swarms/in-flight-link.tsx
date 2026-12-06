import { Link } from "@tanstack/react-router";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@otterflo/ui/components/sidebar";
import { AirplaneTakeOff01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { at } from "@/lib/links";

/** In flight's address, in the Inbox's activity: `/w/{ws}/in-flight`. */
export const IN_FLIGHT_PATH = "/in-flight";

/** Whether a path shows In flight. */
export function isInFlightPath(pathname: string): boolean {
  return pathname.endsWith(IN_FLIGHT_PATH);
}

/** The Inbox's side panel entry for In flight (./in-flight-page.tsx), beside the Inbox's own filters. */
export function InFlightMenu({ active }: { active: boolean }) {
  return (
    <SidebarMenu aria-label="In flight">
      <SidebarMenuItem>
        <SidebarMenuButton isActive={active} render={<Link {...at.activity(IN_FLIGHT_PATH)} />}>
          <HugeiconsIcon icon={AirplaneTakeOff01Icon} strokeWidth={1.5} />
          <span className="min-w-0 flex-1 truncate">In flight</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
