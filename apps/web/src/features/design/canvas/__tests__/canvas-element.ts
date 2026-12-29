import { Children, isValidElement, type HTMLAttributes, type ReactElement, type ReactNode } from "react";

/** The canvas's own element with its handlers, in what the Canvas component gives: its right-click menu is around it. */
export function canvasIn(drawn: ReactNode): ReactElement<HTMLAttributes<HTMLDivElement>> {
  const look = (node: ReactNode): ReactElement<HTMLAttributes<HTMLDivElement>> | null => {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<HTMLAttributes<HTMLDivElement>>(child)) continue;
      const found = child.props["aria-label"] === "Canvas" ? child : look(child.props.children);
      if (found) return found;
    }
    return null;
  };
  const found = look(drawn);
  if (!found) throw new Error("There is no canvas in this.");
  return found;
}
