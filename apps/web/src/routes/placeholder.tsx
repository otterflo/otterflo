/** Stands in for a screen until its Paper design is approved. */
export function Placeholder({ title }: { title: string }) {
  return <h1 className="p-6 text-xl font-semibold">{title}</h1>;
}
