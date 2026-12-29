import { Link } from "@tanstack/react-router";
import { ConnectCard } from "@otterflo/ui/components/connect-card";
import { Tag } from "@otterflo/ui/components/tag";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useView } from "@/lib/theme/view";
import { serverTag } from "../connected";
import { CustomServerTile } from "./server-tile";
import { sharingWords, toolCount } from "./tools";
import type { McpServerListItem } from "./types";

/** A plugin the workspace added itself, among the apps: its tools, what it waits for, and with More detail who signs in. */
export function CustomServerCard({ server }: { server: McpServerListItem }) {
  const { workspace } = useActiveWorkspace();
  const detailed = useView() === "detailed";
  const facts = [server.toolCount === undefined ? null : toolCount(server.toolCount), detailed || server.toolCount === undefined ? sharingWords(server.sharing) : null];
  const tag = serverTag(server, workspace.role !== "member") ?? { tone: "green" as const, label: "Connected" };
  return (
    <ConnectCard
      data-custom-server={server.id}
      picture={<CustomServerTile size={34} />}
      name={server.name}
      line={facts.filter(Boolean).join(" · ")}
      state={<Tag tone={tag.tone}>{tag.label}</Tag>}
      render={<Link {...at.customPlugin(server)} />}
    />
  );
}
