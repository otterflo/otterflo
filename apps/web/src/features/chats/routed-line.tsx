/**
 * Where an Auto run's model calls went (`model.routed`, contracts/model-routing.md, "In the run view"):
 * "Auto → claude-opus-5-5 · high", small and muted, in the run's own flow.
 */
export function RoutedLine({ text, className }: { text: string; className?: string }) {
  return <p className={className ?? "truncate px-0.5 text-xs text-muted-foreground"}>{text}</p>;
}
