import * as React from "react"

type PortalContainer = HTMLElement | ShadowRoot | null

const PortalContainerContext = React.createContext<PortalContainer>(null)

/**
 * Where dialogs, sheets, menus, selects and tooltips render. The default (null) is the
 * document body. A themed region (such as the dev gallery's light and dark panels) can pass
 * its own element so overlays keep that region's theme.
 */
export function PortalContainerProvider({
  container,
  children,
}: {
  container: PortalContainer
  children?: React.ReactNode
}) {
  return React.createElement(PortalContainerContext.Provider, { value: container }, children)
}

/** The container for portalled overlays, or undefined for the document body. */
export function usePortalContainer(): HTMLElement | ShadowRoot | undefined {
  return React.useContext(PortalContainerContext) ?? undefined
}
