/*
 * Item icons (contracts/icons-and-design-links.md, "Item icons"): an emoji, a curated icon in one
 * of eight colors, or an image uploaded in the workspace, on any file, folder, project, task,
 * design or teamspace. Import from here.
 *
 * - `ItemIcon`: an item's mark, its own icon or the type icon it's given (tree rows, tabs, search).
 * - `PageHeaderIcon`: the large icon of a page header, with "Change icon" on hover.
 * - `IconPicker`: the Emoji / Icons / Upload picker.
 * - `TeamspaceHeaderIcon`, `TeamIconPicker`: a teamspace's own icon (on the team, `customIcon`).
 * - `TeamFolderSquare` (features/files/file-icon) draws the team's custom mark or its default symbol.
 */
export { ItemIcon, IconGlyph, type ItemIconSize } from "./item-icon";
export { ChangeIconButton, PageHeaderIcon, PAGE_HEADER_GROUP } from "./page-header-icon";
export { IconPicker, IconPickerPanel } from "./icon-picker";
export { FolderIconDialog } from "./folder-icon-dialog";
export { iconNodeId } from "./icon-node";
export { parseIcon, formatIcon, type ItemIconValue } from "./icon-value";
export { TeamIconPicker, TeamspaceHeaderIcon } from "./team-icon";
export { useItemIcons, useNodeIcon, useSetIcon, useSetTeamIcon } from "./queries";
