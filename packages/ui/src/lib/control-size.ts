import * as React from "react"

/**
 * The height of fields and selects: `default` is 28px (in the app), `lg` is 32px (forms in
 * settings, sign-in and dialogs). `Field` sets `lg` for the controls inside it.
 */
export type ControlSize = "default" | "lg"

export const ControlSizeContext = React.createContext<ControlSize | undefined>(undefined)

/** The size a field or select should use: its own prop, else its `Field`, else 28px. */
export function useControlSize(size?: ControlSize): ControlSize {
  const inherited = React.useContext(ControlSizeContext)
  return size ?? inherited ?? "default"
}

/** The size of the buttons in a place that don't say one: 36px (`page`) at the end of a window. */
export const ButtonSizeContext = React.createContext<"page" | undefined>(undefined)
