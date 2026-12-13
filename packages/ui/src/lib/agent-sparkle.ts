import type { IconSvgElement } from "@hugeicons/react"

/** A small face with clear eyes, nose and mouth. Every agent mark shares these cutouts. */
export const OTTER_AGENT_PATH = "M7.7 4.5H16.3Q18.6 4.5 20 6.15C21.7 4.75 23.8 6.55 22.7 8.25Q22.4 8.75 21.7 9Q21.9 9.8 21.9 10.7V13.7C21.9 17.05 19.65 19.5 16.2 19.5H7.8C4.35 19.5 2.1 17.05 2.1 13.7V10.7Q2.1 9.8 2.3 9Q1.6 8.75 1.3 8.25C0.2 6.55 2.3 4.75 4 6.15Q5.4 4.5 7.7 4.5ZM6.2 9.3C6.2 7.6 8.75 7.6 8.75 9.3C8.75 11 6.2 11 6.2 9.3ZM15.25 9.3C15.25 7.6 17.8 7.6 17.8 9.3C17.8 11 15.25 11 15.25 9.3ZM10.2 11.5H13.8C15.5 11.5 15.25 13.35 13.9 13.95L12.75 14.55Q12 14.9 11.25 14.55L10.1 13.95C8.75 13.35 8.5 11.5 10.2 11.5ZM10.6 16H13.4C14.5 16 14.5 17.55 13.4 17.55H10.6C9.5 17.55 9.5 16 10.6 16Z"

/** Keep the original icon name for existing consumers of the Hugeicons registry. */
export const AgentSparkleIcon: IconSvgElement = [
  // Hugeicons applies the parent stroke to each path. A transparent stroke keeps the cutouts open.
  ["path", { d: OTTER_AGENT_PATH, fill: "currentColor", fillRule: "evenodd", strokeOpacity: 0, key: "0" }],
]
