import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { initials } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";

/** A person's initials in a gray circle: 16 in pills and headers, 20 in activity. */
export function PersonMark({ name, size = 16, className }: { name: string; size?: 16 | 20 | 22; className?: string }) {
  return (
    <Avatar size={size === 16 ? "2xs" : "xs"} className={cn(size === 22 && "size-[22px]", className)} aria-label={name}>
      <AvatarFallback>{initials(name, 1)}</AvatarFallback>
    </Avatar>
  );
}
