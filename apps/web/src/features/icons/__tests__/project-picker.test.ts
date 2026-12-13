import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { IconPicker } from "../icon-picker";
import { ChangeIconButton, PageHeaderIcon } from "../page-header-icon";

const picks = vi.hoisted(() => ({ mutate: vi.fn(), triggers: [] as ComponentProps<typeof IconPicker>[] }));
vi.mock("../queries", () => ({
  useNodeIcon: () => null,
  useSetIcon: () => ({ mutate: picks.mutate }),
}));
vi.mock("../icon-picker", () => ({
  IconPicker: (props: ComponentProps<typeof IconPicker>) => {
    picks.triggers.push(props);
    return props.trigger;
  },
}));

describe("project icon controls", () => {
  it("opens the folder catalog and saves to the same folder from either header trigger or the editor", () => {
    picks.triggers.length = 0;
    const props = { nodeId: "spring", folder: true, fallback: "Project mark" };
    for (const header of [createElement(PageHeaderIcon, props), createElement(ChangeIconButton, props)]) {
      expect(renderToStaticMarkup(header)).toContain("Project mark");
    }
    expect(picks.triggers).toHaveLength(3);
    for (const trigger of picks.triggers) {
      expect(trigger.folder).toBe(true);
      trigger.onPick("icon:of-frontend:pink");
      expect(picks.mutate).toHaveBeenLastCalledWith({ nodeId: "spring", icon: "icon:of-frontend:pink" });
    }
    expect(picks.mutate).toHaveBeenCalledTimes(3);
  });

  it("leaves the project mark visible with no controls for a reader", () => {
    picks.triggers.length = 0;
    const header = createElement(PageHeaderIcon, { nodeId: "spring", folder: true, canEdit: false, fallback: "Project mark" });
    expect(renderToStaticMarkup(header)).toBe("Project mark");
    expect(picks.triggers).toHaveLength(0);
  });
});
