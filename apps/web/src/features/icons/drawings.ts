import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import type { DesignKindId } from "@/features/design/kinds/registry";
import type { NodeRole } from "@/features/files/display-name";
import type { FileKind } from "@/features/files/file-icon-kind";

/*
 * Which colorful icon a kind of file, a role and a section of the left menu gets. Each list is
 * complete by its type: a kind or a role the app adds fails the type check until it has an icon.
 */

/** By the kind of file. Kinds that people tell apart by name, not by picture, share one. */
export const FILE_DRAWINGS: Readonly<Record<FileKind, ColorIconName>> = {
  md: "doc",
  text: "doc",
  document: "doc",
  note: "doc",
  ebook: "doc",
  form: "forms",
  pdf: "pdf",
  slides: "slides",
  csv: "sheets",
  spreadsheet: "sheets",
  database: "database",
  data: "data",
  json: "data",
  chart: "dashboards",
  image: "image",
  vector: "image",
  photo: "image",
  video: "video",
  animation: "video",
  subtitles: "video",
  audio: "audio",
  code: "code",
  javascript: "code",
  typescript: "code",
  python: "code",
  html: "code",
  css: "code",
  xml: "code",
  notebook: "code",
  terminal: "code",
  config: "code",
  archive: "zip",
  package: "zip",
  disk: "zip",
  font: "font",
  model: "cad",
  cad: "cad",
  email: "mail",
  calendar: "calendar",
  contact: "crm",
  link: "link",
  lock: "secret",
  design: "designs",
  task: "tasks",
  project: "project",
  app: "file",
  binary: "file",
  file: "file",
};

/** What something is in Otterflo, where that decides its icon and not the type of its file. */
export type IconRole = Exclude<NodeRole, "page" | "file"> | DesignKindId | "repo" | "database" | "fromChats" | "plugins";

/** By what something is in Otterflo. */
export const ROLE_DRAWINGS: Readonly<Record<IconRole, ColorIconName>> = {
  folder: "folder",
  tasks: "tasks",
  task: "tasks",
  projects: "project",
  projectFolder: "project",
  project: "project",
  design: "designs",
  cad: "cad",
  pcb: "pcb",
  skill: "skill",
  memory: "memory",
  repo: "repo",
  database: "database",
  fromChats: "fromchats",
  plugins: "plugins",
};

/** The left menu's sections, by the id of their activity (shell/registry.ts). */
export type MenuSection = "files" | "inbox" | "chats" | "tasks" | "design" | "code" | "apps" | "routines" | "history" | "plugins";

const MENU_DRAWINGS: Readonly<Record<MenuSection, ColorIconName>> = {
  files: "home",
  inbox: "inbox",
  chats: "chats",
  tasks: "tasks",
  design: "designs",
  code: "code",
  apps: "apps",
  routines: "routines",
  history: "history",
  plugins: "plugins",
};

export function menuIcon(section: MenuSection): ColorIconName {
  return MENU_DRAWINGS[section];
}
