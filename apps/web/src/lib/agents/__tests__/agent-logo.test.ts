import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
import { AgentFace, AgentLogo, type AgentLogoProps } from "../agent-logo";
import { BUILT_IN_AGENT_ID } from "../agents";

const logo = (agent: AgentLogoProps["agent"], size?: number) => renderToStaticMarkup(createElement(AgentLogo, { agent, size }));
const PLAIN = 'data-slot="color-icon" data-name="agent"';

describe("an agent's logo", () => {
  it("is the otter's face for Otterflo's own agent, however the list names it", () => {
    for (const agent of [{ id: "otterflo" }, { id: "otterflo", logo: "otterflo" }, { kind: "builtin" }, { builtIn: true }] as const) {
      expect(logo(agent)).toContain('data-slot="otter-face"');
    }
    expect(logo({ id: "otterflo" })).toContain("width:18px;height:18px");
    expect(logo({ id: "otterflo" }, 28)).toContain("width:28px;height:28px");
  });

  it("is another agent's own logo", () => {
    const html = logo({ id: "cursor", kind: "coding", logo: "cursor" });
    expect(html).toContain("<img");
    expect(html).not.toMatch(/otter-face|color-icon/);
  });

  it("is the plain face where there is no logo, never the otter's", () => {
    for (const agent of [{ id: "from-a-newer-server", logo: "unheard-of" }, { id: "cursor" }, null, undefined]) {
      expect(logo(agent)).toContain(PLAIN);
      expect(logo(agent)).not.toContain("otter-face");
    }
  });

  it("goes by the agent's id where a run or a change names it", () => {
    const face = (agent: { id: string } | null) => renderToStaticMarkup(createElement(AgentFace, { agent }));
    expect(face({ id: "otterflo" })).toContain('data-slot="otter-face"');
    expect(face({ id: "cursor" })).toContain("<img");
    expect(face(null)).toContain(PLAIN);
  });

  it("agrees with the shared kit on which agent is Otterflo's own", () => {
    expect(renderToStaticMarkup(createElement(AgentAvatar, { agent: { id: BUILT_IN_AGENT_ID } }))).toContain('data-slot="otter-face"');
  });
});
