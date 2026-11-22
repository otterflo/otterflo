import { cn } from "cn"

/**
 * Loading placeholder (Paper board 02): soft grey bars and circles in the shape of what's
 * coming. Bars are fully rounded; size them with `h-2.5 w-36` or `size-6`.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-full bg-accent motion-reduce:animate-none", className)}
      {...props}
    />
  )
}

export { Skeleton }
