import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { HugeiconsIcon } from "@hugeicons/react"
import { ActivityIcon } from "../../components/activity-icon"
import { ACTIVITY_ICONS, type ActivityIconName } from "../activity-icons"
import { OTTER_AGENT_PATH, AgentSparkleIcon } from "../agent-sparkle"

const draw = (props: Parameters<typeof ActivityIcon>[0]) => renderToStaticMarkup(createElement(ActivityIcon, props))
const NAMES: ActivityIconName[] = ["home", "search", "inbox", "chats", "design", "tasks", "routines", "plugins", "apps"]

describe("our left-bar icons", () => {
  it("has the nine drawings, each with one outline that fills when open", () => {
    expect(Object.keys(ACTIVITY_ICONS).sort()).toEqual([...NAMES].sort())
    for (const name of NAMES) {
      const bodies = ACTIVITY_ICONS[name].filter(([, attrs]) => attrs["data-body"] === "true")
      expect(bodies.length, name).toBeGreaterThan(0)
    }
  })

  it("draws Regular at 1.5 and Bold at 2.1, on the 24 grid, in the text color", () => {
    const regular = draw({ icon: "tasks" })
    expect(regular).toContain('viewBox="0 0 24 24"')
    expect(regular).toContain('stroke="currentColor"')
    expect(regular.match(/stroke-width="1.5"/g)).toHaveLength(2)
    expect(draw({ icon: "tasks", weight: "bold", size: 16 })).toContain('width="16"')
    expect(draw({ icon: "tasks", weight: "bold" }).match(/stroke-width="2.1"/g)).toHaveLength(2)
  })

  it("fills only the outline while open, with a light tint of its own color", () => {
    expect(draw({ icon: "home" })).not.toContain("color-mix")
    const open = draw({ icon: "home", open: true })
    expect(open.match(/fill="color-mix\(in oklab, currentColor 10%, transparent\)"/g)).toHaveLength(1)
    expect(open).toContain('data-open=""')
  })

  it("draws dots as round caps at their own size, a little bigger at Bold", () => {
    const chats = draw({ icon: "chats" })
    expect(chats.match(/stroke-width="1.9"/g)).toHaveLength(3)
    expect(draw({ icon: "chats", weight: "bold" }).match(/stroke-width="2.28"/g)).toHaveLength(3)
    expect(chats).not.toContain("data-dot")
    expect(chats).not.toContain("data-body")
  })

  it("turns the plugin's parts together, 45° to the left", () => {
    const plugins = draw({ icon: "plugins" })
    expect(plugins.match(/transform="rotate\(-45 12 12\)"/g)).toHaveLength(ACTIVITY_ICONS.plugins.length)
  })

  it("works as a Hugeicons icon too (the command palette)", () => {
    const html = renderToStaticMarkup(createElement(HugeiconsIcon, { icon: ACTIVITY_ICONS.inbox, strokeWidth: 1.5 }))
    expect(html).toContain("M3.5 14.2q1.7 2 3.4 0")
  })
})

describe("the agent mark", () => {
  it("keeps the face cutouts when used as a Hugeicons icon", () => {
    const html = renderToStaticMarkup(createElement(HugeiconsIcon, { icon: AgentSparkleIcon, strokeWidth: 2 }))
    expect(html).toContain(OTTER_AGENT_PATH)
    expect(html).toContain('fill-rule="evenodd"')
    expect(html).toContain('stroke-opacity="0"')
    expect(OTTER_AGENT_PATH).toContain("M10.6 16H13.4")
  })
})
